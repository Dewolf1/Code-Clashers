"""Private social state, friend-only conversations and authenticated live updates."""
import asyncio
from copy import deepcopy
from datetime import datetime, timedelta, timezone
from hashlib import sha256
import json
from typing import Literal
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

from app.routers.clans import join_roster
from app.routers.shop import equipped
from app.utils.auth import get_current_user
from app.utils.firebase_admin import get_db, run_atomic
from app.utils.rate_limiter import RateLimiter

router = APIRouter()
listeners: dict[str, set[asyncio.Event]] = {}
limiter = RateLimiter(60, 60)


def signal(*uids):
    for uid in uids:
        for event in listeners.get(uid, ()):
            event.set()


def presence(uid):
    return bool(listeners.get(uid))


@router.get("/events")
async def events(user: dict = Depends(get_current_user)):
    """Stream invalidations only. Protected data is fetched with fresh credentials."""
    uid = user["uid"]

    async def stream():
        event = asyncio.Event()
        group = listeners.setdefault(uid, set())
        group.add(event)
        if len(group) == 1:
            signal(*listeners)
        try:
            for _ in range(180):
                event.clear()
                yield "data: refresh\n\n"
                try:
                    await asyncio.wait_for(event.wait(), timeout=25)
                except asyncio.TimeoutError:
                    pass
        finally:
            group.discard(event)
            if not group:
                listeners.pop(uid, None)
                signal(*listeners)

    return StreamingResponse(stream(), media_type="text/event-stream",
                             headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})


def player(db, uid, profile=None):
    profile = profile or db.collection("users").document(uid).get().to_dict()
    if not profile:
        return None
    gear = db.collection("progression").document(uid).get().to_dict() or {}
    return dict(uid=uid, name=profile.get("username") or "Player", online=presence(uid),
                elo=profile.get("elo_rating", 1200), clan_id=profile.get("clan_id"), outfit=equipped(gear))


def inbox(db, uid):
    return db.collection("social").document(uid)


def thread(db, uid, peer):
    key = sha256(json.dumps(sorted([uid, peer])).encode()).hexdigest()
    return db.collection("conversations").document(key)


def snapshot(doc):
    return {"friends": [], "incoming": [], "outgoing": [], "invites": [], "notifications": [],
            **deepcopy(doc.to_dict() or {})}


@router.get("")
async def social(user: dict = Depends(get_current_user)):
    db, uid = get_db(), user["uid"]
    data = snapshot(inbox(db, uid).get())
    now = datetime.now(timezone.utc).isoformat()
    data["invites"] = [i for i in data["invites"] if i["expires"] > now]
    return data


@router.get("/players")
async def players(q: str = Query("", max_length=80), user: dict = Depends(get_current_user)):
    db, uid = get_db(), user["uid"]
    term = q.casefold().strip()
    roster = snapshot(inbox(db, uid).get())
    contacts = set(roster["friends"] + roster["incoming"] + roster["outgoing"])
    contacts.update(i["sender"] for i in roster["invites"])
    matches = []
    for doc in db.collection("users").stream():
        profile = doc.to_dict()
        name = (profile.get("username") or "").casefold()
        if doc.id != uid and (doc.id in contacts or term in name or term in doc.id.casefold()):
            matches.append((doc.id, profile))
    matches.sort(key=lambda row: (row[0] not in contacts, not presence(row[0]), row[1].get("username", "").casefold()))
    return [player(db, key, profile) for key, profile in matches[:len(contacts)+30]]


@router.get("/messages/{peer}")
async def messages(peer: str, user: dict = Depends(get_current_user)):
    db, uid = get_db(), user["uid"]
    if peer not in snapshot(inbox(db, uid).get())["friends"]:
        raise HTTPException(403, "Only friends can read this conversation")
    return (thread(db, uid, peer).get().to_dict() or {}).get("messages", [])


class Action(BaseModel):
    kind: Literal["request", "accept", "decline", "cancel", "remove", "message", "invite", "join", "dismiss", "read"]
    peer: str = Field(default="", max_length=128)
    text: str = Field(default="", max_length=500)
    ids: list[str] = Field(default_factory=list, max_length=80)


@router.post("")
async def act(payload: Action, user: dict = Depends(get_current_user)):
    db, uid = get_db(), user["uid"]
    kind, peer = payload.kind, payload.peer
    if kind != "read" and (not peer or peer == uid or "/" in peer or peer in (".", "..")):
        raise HTTPException(400, "Choose another player")
    if kind != "read" and not limiter.is_allowed(uid)[0]:
        raise HTTPException(429, "Too many actions. Try again in a minute.")

    def update(read, save):
        mine = inbox(db, uid)
        me = snapshot(read(mine))
        if kind == "read":
            for item in me["notifications"]:
                if item["id"] in payload.ids:
                    item["read"] = True
            save(mine, {"notifications": me["notifications"]})
            return
        theirs = inbox(db, peer)
        other = snapshot(read(theirs))
        my_ref = db.collection("users").document(uid)
        profile = read(my_ref).to_dict()
        target = read(db.collection("users").document(peer)).to_dict()
        if not profile or not target:
            raise HTTPException(404, "Player not found")
        now = datetime.now(timezone.utc)

        def notify(label):
            notice = dict(id=uuid4().hex, sender=uid, name=profile.get("username") or "Player",
                          kind=kind, label=label, at=now.isoformat(), read=False)
            other["notifications"] = [notice, *other["notifications"]][:80]

        if kind == "request":
            if any(peer in me[key] for key in ("friends", "incoming", "outgoing")):
                raise HTTPException(409, "Already friends or a request is pending")
            me["outgoing"].append(peer)
            other["incoming"].append(uid)
            notify("sent a friend request")
        elif kind in ("accept", "decline", "cancel"):
            a, b = ("outgoing", "incoming") if kind == "cancel" else ("incoming", "outgoing")
            if peer not in me[a] or uid not in other[b]:
                raise HTTPException(409, "This request is no longer pending")
            me[a].remove(peer)
            other[b].remove(uid)
            if kind == "accept":
                me["friends"].append(peer)
                other["friends"].append(uid)
                notify("accepted your friend request")
        elif peer not in me["friends"] or uid not in other["friends"]:
            raise HTTPException(403, "Add this player as a friend first")
        elif kind == "remove":
            me["friends"].remove(peer)
            other["friends"].remove(uid)
            for state, sender in ((me, peer), (other, uid)):
                state["invites"] = [i for i in state["invites"] if i["sender"] != sender]
        elif kind == "message":
            text = payload.text.strip()
            if not text:
                raise HTTPException(422, "Enter a message")
            ref = thread(db, uid, peer)
            history = (read(ref).to_dict() or {}).get("messages", [])
            msg = dict(id=uuid4().hex, sender=uid, text=text, at=now.isoformat())
            save(ref, {"messages": [*history, msg][-100:]})
            notify("sent you a message")
        elif kind == "invite":
            cid = profile.get("clan_id")
            clan = read(db.collection("clans").document(cid)).to_dict() if cid else None
            if not clan or uid not in clan["member_uids"]:
                raise HTTPException(403, "Join a clan first")
            if target.get("clan_id") or clan.get("tournament_id") or clan.get("current_war_id") or len(clan["member_uids"]) >= clan.get("max_members", 15):
                raise HTTPException(409, "This player or clan is unavailable for invitations")
            invites = [i for i in other["invites"] if i["expires"] > now.isoformat()]
            if any(i["clan_id"] == cid or i["sender"] == uid for i in invites):
                raise HTTPException(409, "Invitation already pending")
            other["invites"] = [*invites, dict(sender=uid, clan_id=cid, name=clan["name"],
                                              expires=(now+timedelta(hours=24)).isoformat())]
            notify("invited you to " + clan["name"])
        elif kind in ("join", "dismiss"):
            invite = next((i for i in me["invites"] if i["sender"] == peer), None)
            if not invite or invite["expires"] <= now.isoformat():
                raise HTTPException(409, "This invitation has expired")
            me["invites"].remove(invite)
            if kind == "join":
                cid = invite["clan_id"]
                clan_ref = db.collection("clans").document(cid)
                clan = read(clan_ref).to_dict()
                if not clan or peer not in clan["member_uids"] or target.get("clan_id") != cid:
                    raise HTTPException(409, "The inviting player has left this clan")
                join_roster(read, save, my_ref, clan_ref, uid, cid)
                me["invites"] = []
                notify("joined " + clan["name"])
        handled = {"accept": "request", "decline": "request", "join": "invite", "dismiss": "invite"}
        for item in me["notifications"]:
            if item["sender"] == peer and item["kind"] == handled.get(kind):
                item["read"] = True
        save(mine, me)
        save(theirs, other)

    run_atomic(db, update)
    signal(uid, peer)
    return {"ok": True}
