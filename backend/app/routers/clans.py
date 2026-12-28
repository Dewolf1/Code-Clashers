"""Clan Management Router."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
import secrets
import uuid
from fastapi import APIRouter, Depends, HTTPException, status

from app.config import settings
from app.models.schemas import ClanCreate, ClanResponse, ClanRole
from app.services.clan_hall import clan_hall, hall_records
from app.services.elo import ensure_user_profile
from app.utils.auth import get_current_user
from app.utils.firebase_admin import get_db, run_atomic

router = APIRouter()

def _write_membership(db, operation):
    if hasattr(db, "atomic"):
        return db.atomic(lambda: operation(lambda ref: ref.get(), lambda ref, data: ref.set(data),
                                           lambda ref, data: ref.update(data), lambda ref: ref.delete()))

    from firebase_admin import firestore

    @firestore.transactional
    def run(transaction):
        return operation(lambda ref: ref.get(transaction=transaction), transaction.set,
                         transaction.update, transaction.delete)

    return run(db.transaction())


@router.get("/join", response_model=dict)
async def join_via_invite(
    code: str,
    current_user: dict = Depends(get_current_user),
):
    """Join a clan using an 8-character secure invite code."""
    if len(code) != 8 or not all(char.isalnum() or char in "-_" for char in code):
        raise HTTPException(404, "Invalid or expired invite code")
    invite = get_db().collection("clan_invites").document(code).get().to_dict()
    if not invite or datetime.fromisoformat(invite["expires_at"]) <= datetime.now(timezone.utc):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Invalid or expired invite code")

    clan_id = invite["clan_id"]
    clan = await join_clan(clan_id, current_user)
    return {
        "status": "success",
        "joined_clan": clan_id,
        "clan_name": clan.name,
        "user_uid": current_user["uid"],
    }


@router.post("/{clan_id}/invite-link")
async def generate_clan_invite_link(
    clan_id: str,
    current_user: dict = Depends(get_current_user),
):
    """Generate a shareable 8-character invite code for the clan."""
    db = get_db()
    clan_doc = db.collection("clans").document(clan_id).get()
    if not clan_doc.exists:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Clan not found")

    clan = clan_doc.to_dict()
    if current_user["uid"] not in clan.get("member_uids", []):
        raise HTTPException(403, "Only clan members can generate invite codes")

    code = secrets.token_urlsafe(6)[:8]
    expires_at = datetime.now(timezone.utc) + timedelta(hours=24)
    db.collection("clan_invites").document(code).set({
        "clan_id": clan_id,
        "expires_at": expires_at.isoformat(),
    })

    return {
        "clan_id": clan_id,
        "invite_code": code,
        "invite_url": f"/clans/join?code={code}",
        "expires_in": "24h",
    }



@router.post("", response_model=ClanResponse, status_code=status.HTTP_201_CREATED)
async def create_clan(
    payload: ClanCreate,
    current_user: dict = Depends(get_current_user),
):
    """Create a new clan. The creator becomes the Clan Leader."""
    db = get_db()
    uid = current_user["uid"]

    user_ref, _ = ensure_user_profile(db, uid, current_user)

    name = payload.name.strip()
    if len(name) < 3:
        raise HTTPException(422, "Clan name must contain at least three characters")

    clan_id = f"clan_{uuid.uuid4().hex[:10]}"
    tag = f"#{uuid.uuid4().hex[:6].upper()}"

    clan_data = {
        "clan_id": clan_id,
        "name": name,
        "tag": tag,
        "description": payload.description,
        "badge_url": payload.badge_url,
        "leader_uid": uid,
        "member_uids": [uid],
        "member_count": 1,
        "max_members": 15,
        "clan_trophies": 0,
        "clan_elo": settings.DEFAULT_CLAN_ELO,
        "elo_history": [],
        "wars_won": 0,
        "wars_lost": 0,
        "wars_drawn": 0,
        "war_win_streak": 0,
        "is_war_searching": False,
        "current_war_id": None,
    }

    def create(read, set_doc, update, _delete):
        if (read(user_ref).to_dict() or {}).get("clan_id"):
            raise HTTPException(400, "You are already in a clan. Leave your current clan first.")
        set_doc(db.collection("clans").document(clan_id), clan_data)
        update(user_ref, {"clan_id": clan_id, "clan_role": ClanRole.LEADER.value})
        return ClanResponse(**clan_data)

    return _write_membership(db, create)


@router.get("/{clan_id}", response_model=ClanResponse)
async def get_clan(clan_id: str):
    """Get details of a specific clan."""
    db = get_db()
    doc = db.collection("clans").document(clan_id).get()
    if not doc.exists:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Clan not found")
    return ClanResponse(**doc.to_dict())


@router.get("", response_model=list[ClanResponse])
async def list_clans(limit: int = 20):
    """List or discover clans ordered by trophies."""
    db = get_db()
    clans_ref = db.collection("clans").order_by("clan_trophies", "DESCENDING").limit(limit)
    results = [ClanResponse(**doc.to_dict()) for doc in clans_ref.stream() if doc.exists]
    return results


def join_roster(read, update, user_ref, clan_ref, uid, clan_id):
    user = read(user_ref).to_dict() or {}
    if user.get("clan_id") and user["clan_id"] != clan_id:
        raise HTTPException(400, "You are already in a clan.")
    clan = read(clan_ref).to_dict()
    if not clan:
        raise HTTPException(404, "Clan not found")
    members = clan.get("member_uids", [])
    if uid in members:
        return ClanResponse(**clan)
    if len(members) >= clan.get("max_members", 15):
        raise HTTPException(400, "Clan is full")
    if clan.get("tournament_id"):
        raise HTTPException(409, "Tournament rosters are locked")
    if clan.get("current_war_id"):
        raise HTTPException(409, "This clan is already deployed in a war")
    members = [*members, uid]
    changes = {"member_uids": members, "member_count": len(members)}
    update(clan_ref, changes)
    update(user_ref, {"clan_id": clan_id, "clan_role": ClanRole.MEMBER.value})
    return ClanResponse(**{**clan, **changes})

@router.post("/{clan_id}/join", response_model=ClanResponse)
async def join_clan(
    clan_id: str,
    current_user: dict = Depends(get_current_user),
):
    """Join an open clan."""
    db = get_db()
    uid = current_user["uid"]

    user_ref, _ = ensure_user_profile(db, uid, current_user)
    clan_ref = db.collection("clans").document(clan_id)

    def join(read, _set, update, _delete):
        return join_roster(read, update, user_ref, clan_ref, uid, clan_id)

    return _write_membership(db, join)


@router.post("/{clan_id}/leave")
async def leave_clan(
    clan_id: str,
    current_user: dict = Depends(get_current_user),
):
    """Leave a clan."""
    db = get_db()
    uid = current_user["uid"]

    clan_ref = db.collection("clans").document(clan_id)
    user_ref = db.collection("users").document(uid)

    def leave(read, _set, update, delete):
        clan = read(clan_ref).to_dict()
        if not clan:
            raise HTTPException(404, "Clan not found")
        members = clan.get("member_uids", [])
        if uid not in members:
            raise HTTPException(400, "Not a member of this clan")
        if clan.get("leader_uid") == uid and len(members) > 1:
            raise HTTPException(400, "Leader must transfer leadership before leaving")
        if clan.get("tournament_id"):
            raise HTTPException(409, "Withdraw from the tournament or wait for the final before leaving")
        if clan.get("is_war_searching") or clan.get("current_war_id"):
            raise HTTPException(409, "Wait for matchmaking or the active war to finish before leaving")

        remaining = [member for member in members if member != uid]
        if remaining:
            update(clan_ref, {"member_uids": remaining, "member_count": len(remaining)})
        else:
            delete(clan_ref)
        update(user_ref, {"clan_id": None, "clan_role": None})
        return {"status": "left", "clan_id": clan_id}

    return _write_membership(db, leave)

@router.get("/{clan_id}/hall")
def get_clan_hall(clan_id: str):
    db = get_db()
    clan = db.collection("clans").document(clan_id).get().to_dict()
    if not clan:
        raise HTTPException(404, "Clan not found")
    return clan_hall(hall_records(db, clan_id), clan.get("hall_equipped"))


@router.put("/{clan_id}/hall/equip/{item_id}")
def equip_clan_honor(clan_id: str, item_id: str, user: dict = Depends(get_current_user)):
    db = get_db()
    ref = db.collection("clans").document(clan_id)
    records = hall_records(db, clan_id)

    def equip(read, save):
        clan = read(ref).to_dict()
        profile = read(db.collection("users").document(user["uid"])).to_dict() or {}
        if not clan:
            raise HTTPException(404, "Clan not found")
        if (user["uid"] not in clan.get("member_uids", []) or profile.get("clan_id") != clan_id
                or profile.get("clan_role") not in ("leader", "elder")):
            raise HTTPException(403, "Only clan leaders and elders can equip an honor")
        hall = clan_hall(records, clan.get("hall_equipped"))
        item = next((item for item in hall["items"] if item["id"] == item_id), None)
        if not item or not item["unlocked"]:
            raise HTTPException(409, "This honor is unavailable or still locked")
        hall["equipped"][item["slot"]] = item_id
        save(ref, {"hall_equipped": hall["equipped"]})
        return hall

    return run_atomic(db, equip)
