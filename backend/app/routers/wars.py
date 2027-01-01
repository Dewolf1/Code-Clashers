"""Clan Wars State & Matchmaking Router."""

from __future__ import annotations

import asyncio
from collections import Counter
from datetime import datetime, timedelta, timezone
from itertools import islice
import json
import math
import random
import time
import uuid
from fastapi import APIRouter, Depends, HTTPException, Response, WebSocket, WebSocketDisconnect, status
from fastapi.responses import StreamingResponse
from fastapi.security import HTTPAuthorizationCredentials

from app.config import settings
from app.models.schemas import (
    ReviewAssignmentCreate,
    ReviewPin,
    AttackPresenceRequest,
    CastSpellRequest,
    SpecializationRequest,
    ClanResponse,
    ClanPresenceRequest,
    DefenseTrap,
    DefenseTrapCreate,
    DemoResetResponse,
    EndgameRequest,
    TargetTagRequest,
    TargetPlanRequest,
    HandoffRequest,
    StrategyUpdate,
    Tournament,
    TournamentBracketSlot,
    WarReadinessRequest,
    WarResponse,
    WarSearchRequest,
    WarSpell,
    WarStatus,
)
from app.services.clan_presence import heartbeat
from app.services.clan_hall import TROPHIES, war_honors
from app.services.endgame import Endgame, plan_revision
from app.services.elo import build_default_user_profile, build_elo_snapshot, ensure_user_profile
from app.services.fuzzer import PROBLEM_RECIPES, generate_adversarial_traps
from app.services.spells import (BALANCE, CURRENT_VERSION, SPECIALIZATIONS, arsenal, check_cast,
                                 describe, resolve_effects, supports_specializations)
from app.services.matchup import matchup_banner
from app.services.war_engine import war_engine
from app.utils.auth import get_current_user, get_explicit_user, security
from app.utils.firebase_admin import get_db, run_atomic

router = APIRouter()

# ── Real-Time SSE Broadcaster ──────────────────────────
_war_event_queues: dict[str, list[asyncio.Queue]] = {}


PUBLIC_EVENTS = {
    "attack_presence": (),
    "attack_result": ("slot", "stars", "timestamp"),
    "spell_cast": ("spell_type", "target_slot", "timestamp"),
    "phase_changed": ("phase",),
    "demo_reset": ("war_id", "timestamp"),
}


async def publish_war_event(war_id: str, event: dict):
    """Forward only public war events, never clan chat or private recon."""
    kind = event.get("type")
    if not isinstance(kind, str) or kind not in PUBLIC_EVENTS or event.get("spell_type") == "recon":
        return
    event = {key: event[key] for key in ("type", *PUBLIC_EVENTS[kind]) if isinstance(event.get(key), (str, int, float))}
    queues = _war_event_queues.get(war_id, [])
    payload = f"data: {json.dumps(event)}\n\n"
    for q in list(queues):
        try:
            q.put_nowait(payload)
        except Exception:
            pass


    await ws_manager.push_event(war_id, event)
    labels = {
        "attack_result": f"Base {event.get('slot')} · {event.get('stars')} stars",
        "spell_cast": f"{event.get('spell_type')} cast on base {event.get('target_slot')}",
        "demo_reset": "Demo war reset",
        "phase_changed": f"War phase · {event.get('phase')}",
    }
    if event["type"] in labels:
        card = {"type": "event", "sender": "War report", "text": labels[event["type"]],
                "id": str(uuid.uuid4()), "ts": time.time()}
        for room in list(clan_chat._rooms):
            if room.rpartition(":")[0] == war_id:
                await clan_chat.push_event(room, card)


# ── WebSocket Bidirectional War Chat Manager ──────────────────────────
class WarConnectionManager:
    """
    Manages active WebSocket connections grouped by war_id.
    Supports bidirectional clan chat + live event push.
    Ring buffer of last 50 messages per war for reconnecting clients.
    """

    def __init__(self):
        self._rooms: dict[str, list[WebSocket]] = {}
        self._history: dict[str, list[dict]] = {}

    async def connect(self, war_id: str, ws: WebSocket, *, accept: bool = True):
        if accept:
            await ws.accept()
        self._rooms.setdefault(war_id, []).append(ws)
        self._history.setdefault(war_id, [])
        # Replay last 50 messages on connect
        for msg in self._history[war_id][-50:]:
            try:
                await ws.send_json(_with_remaining_time(msg))
            except Exception:
                break

    def disconnect(self, war_id: str, ws: WebSocket):
        room = self._rooms.get(war_id, [])
        if ws in room:
            room.remove(ws)

    async def broadcast(self, war_id: str, message: dict, *, recipients=None):
        """Broadcast to all connected WebSocket clients in a war room."""
        # Invalidation signals have no transcript and reconnects fetch a fresh snapshot.
        if message.get("type") != "plan_changed":
            history = self._history.setdefault(war_id, [])
            history.append(message)
            if len(history) > 50:
                self._history[war_id] = history[-50:]

        dead = []
        for ws in list(self._rooms.get(war_id, [])):
            if recipients is not None and ws.state.uid not in recipients:
                continue
            try:
                await ws.send_json(_with_remaining_time(message))
            except Exception:
                dead.append(ws)
        for ws in dead:
            self.disconnect(war_id, ws)

    async def push_event(self, war_id: str, event: dict):
        """Also push SSE-originating events to WebSocket clients."""
        await self.broadcast(war_id, event)


ws_manager = WarConnectionManager()
clan_chat = WarConnectionManager()
TRAP_CAPACITY = 6


def _matchmaking_update(db, operation):
    """Serialize queue changes in Firestore and apply them atomically."""
    if hasattr(db, "atomic"):
        return db.atomic(lambda: operation(lambda ref: ref.get(), lambda query: query.stream(),
                                           lambda ref, data: ref.set(data), lambda ref, data: ref.update(data)))

    from firebase_admin import firestore

    @firestore.transactional
    def run(transaction):
        guard = db.collection("matchmaking").document("queue")
        guard.get(transaction=transaction)
        result = operation(
            lambda ref: ref.get(transaction=transaction),
            lambda query: query.stream(transaction=transaction),
            transaction.set,
            transaction.update,
        )
        transaction.set(guard, {"updated_at": datetime.now(timezone.utc)})
        return result

    return run(db.transaction())


def _queue_clan(db, user, read):
    clan_id = user.get("clan_id")
    if not clan_id:
        raise HTTPException(400, "Join a clan before searching for a war")
    if user.get("clan_role") not in ("leader", "elder"):
        raise HTTPException(403, "Only clan leaders and elders can manage matchmaking")
    ref = db.collection("clans").document(clan_id)
    clan = read(ref).to_dict()
    if not clan or user["uid"] not in clan.get("member_uids", []):
        raise HTTPException(404, "Clan membership not found")
    return ref, clan


@router.get("/lobby")
async def get_war_lobby(current_user: dict = Depends(get_current_user)):
    """Fetch the caller's roster, queue state, and active match in one request."""
    db = get_db()
    _, user = ensure_user_profile(db, current_user["uid"], current_user)
    clan_id = user.get("clan_id")
    clan = db.collection("clans").document(clan_id).get().to_dict() if clan_id else None
    profile = {field: user.get(field) for field in ("uid", "username", "clan_role")}
    if not clan or user["uid"] not in clan.get("member_uids", []):
        return {"player": profile, "clan": None, "roster": [], "queue": None, "war": None}

    if clan.get("tournament_id"):
        from app.routers.tournaments import refresh
        refresh(db, clan["tournament_id"], current_user["uid"])
        clan = db.collection("clans").document(clan_id).get().to_dict() or clan
    war = _read_war(clan["current_war_id"]) if clan.get("current_war_id") else None
    if war and war.status == WarStatus.ENDED:
        war = None
        clan = db.collection("clans").document(clan_id).get().to_dict() or clan

    users = db.collection("users")
    member_ids = clan.get("member_uids", [])
    refs = [users.document(uid) for uid in member_ids]
    docs = db.get_all(refs) if hasattr(db, "get_all") else (ref.get() for ref in refs)
    members = {doc.id: doc.to_dict() or {} for doc in docs}
    roster = [
        {
            "uid": uid,
            "name": members.get(uid, {}).get("username", uid),
            "role": members.get(uid, {}).get("clan_role") or "member",
            "elo": members.get(uid, {}).get("elo_rating", settings.DEFAULT_USER_ELO),
        }
        for uid in member_ids
    ]
    queue = None
    if clan.get("is_war_searching"):
        queue = {"war_size": clan.get("search_war_size") or 5, "started_at": clan.get("search_started_at")}

    return {"player": profile, "clan": ClanResponse(**clan), "roster": roster, "queue": queue,
            "war": war.model_dump(include={"war_id", "status", "war_size", "clan_a_id", "clan_b_id",
                                           "clan_a_name", "clan_b_name"}) if war else None}


@router.post("/search", response_model=dict)
async def start_war_search(payload: WarSearchRequest, current_user: dict = Depends(get_current_user)):
    """Queue a ready roster or pair it with the oldest compatible clan."""
    from app.routers.problems import ensure_seeded_problems

    db = get_db()
    ensure_seeded_problems()
    war_size = payload.war_size
    problems = list(islice(
        (problem for doc in db.collection("problems").stream()
         if not (problem := doc.to_dict()).get("practice_only")),
        war_size * 2,
    ))

    def search(read, stream, set_doc, update):
        user = read(db.collection("users").document(current_user["uid"])).to_dict() or {}
        clan_ref, clan = _queue_clan(db, user, read)
        if clan.get("tournament_id"):
            raise HTTPException(409, "Your clan is registered for a tournament")
        if clan.get("current_war_id"):
            return {"status": "matched", "war_id": clan["current_war_id"]}
        if clan.get("is_war_searching"):
            return {"status": "searching", "war_size": clan.get("search_war_size") or war_size}
        if len(clan.get("member_uids", [])) < war_size:
            raise HTTPException(400, f"Your roster needs at least {war_size} members for this bracket")

        rating = clan.get("clan_elo", settings.DEFAULT_CLAN_ELO)
        candidates = (
            doc.to_dict() for doc in stream(db.collection("clans").where("is_war_searching", "==", True))
        )
        compatible = [
            candidate for candidate in candidates
            if candidate["clan_id"] != clan["clan_id"] and candidate.get("search_war_size") == war_size
            and not candidate.get("current_war_id") and len(candidate.get("member_uids", [])) >= war_size
            and abs(candidate.get("clan_elo", settings.DEFAULT_CLAN_ELO) - rating) <= settings.ELO_MATCH_RANGE
        ]
        opponent = min(compatible, key=lambda candidate: candidate.get("search_started_at") or "", default=None)
        if opponent is None:
            update(clan_ref, {
                "is_war_searching": True,
                "search_war_size": war_size,
                "search_started_at": datetime.now(timezone.utc).isoformat(),
            })
            return {"status": "searching", "clan_id": clan["clan_id"], "war_size": war_size}

        war = war_engine.create_war_instance(clan, opponent, war_size, problems)
        war["matchup"] = {side: matchup_banner(db, read, team) for side, team in (("a", clan), ("b", opponent))}
        set_doc(db.collection("wars").document(war["war_id"]), war)
        deployed = {"is_war_searching": False, "current_war_id": war["war_id"],
                    "search_war_size": None, "search_started_at": None}
        update(clan_ref, deployed)
        update(db.collection("clans").document(opponent["clan_id"]), deployed)
        return {"status": "matched", "war_id": war["war_id"], "opponent": opponent["name"], "war": war}

    return _matchmaking_update(db, search)


@router.post("/cancel-search")
async def cancel_war_search(current_user: dict = Depends(get_current_user)):
    """Cancel the queue, or return the war if a match has already been assigned."""
    db = get_db()

    def cancel(read, _stream, _set, update):
        user = read(db.collection("users").document(current_user["uid"])).to_dict() or {}
        ref, clan = _queue_clan(db, user, read)
        if clan.get("current_war_id"):
            return {"status": "matched", "war_id": clan["current_war_id"]}
        update(ref, {"is_war_searching": False, "search_war_size": None, "search_started_at": None})
        return {"status": "search_cancelled"}

    return _matchmaking_update(db, cancel)


DEMO_WAR_BASELINE = {
    "war_id": "demo_war",
    "spell_version": CURRENT_VERSION,
    "clan_a_id": "clan_alpha",
    "clan_b_id": "clan_omega",
    "clan_a_name": "ByteKnights",
    "clan_b_name": "Algorithmic Titans",
    "status": WarStatus.BATTLE.value,
    "war_size": 5,
    "preparation_start": datetime.now(timezone.utc).isoformat(),
    "preparation_end": datetime.now(timezone.utc).isoformat(),
    "battle_start": datetime.now(timezone.utc).isoformat(),
    "battle_end": (datetime.now(timezone.utc) + timedelta(hours=3)).isoformat(),
    "clan_a_stars": 11,
    "clan_b_stars": 9,
    "clan_a_destruction": 88.5,
    "clan_b_destruction": 74.2,
    "problems": [
        {"problem_id": "prob_two_sum", "title": "Two Sum Arena", "difficulty": "easy", "max_stars": 3, "assigned_to_clan": "clan_alpha", "slot_position": 1, "stars_earned": 3, "tag": None, "defense_traps": []},
        {"problem_id": "prob_valid_palindrome", "title": "Palindrome Fortress", "difficulty": "easy", "max_stars": 3, "assigned_to_clan": "clan_alpha", "slot_position": 2, "stars_earned": 2, "tag": None, "defense_traps": []},
        {"problem_id": "prob_longest_substring", "title": "Unbroken Sequence Tower", "difficulty": "medium", "max_stars": 3, "assigned_to_clan": "clan_alpha", "slot_position": 3, "stars_earned": 2, "tag": None, "defense_traps": []},
        {"problem_id": "prob_max_subarray", "title": "Clan Siege: Max Power", "difficulty": "medium", "max_stars": 3, "assigned_to_clan": "clan_alpha", "slot_position": 4, "stars_earned": 1, "tag": None, "defense_traps": []},
        {"problem_id": "prob_two_sum", "title": "Hardened Vault", "difficulty": "hard", "max_stars": 3, "assigned_to_clan": "clan_alpha", "slot_position": 5, "stars_earned": 1, "tag": None, "defense_traps": []},
        {"problem_id": "prob_two_sum", "title": "Two Sum Outpost", "difficulty": "easy", "max_stars": 3, "assigned_to_clan": "clan_omega", "slot_position": 1, "stars_earned": 3, "tag": None, "defense_traps": []},
        {"problem_id": "prob_valid_palindrome", "title": "Citadel of Strings", "difficulty": "easy", "max_stars": 3, "assigned_to_clan": "clan_omega", "slot_position": 2, "stars_earned": 3, "tag": None, "defense_traps": []},
        {"problem_id": "prob_longest_substring", "title": "Dynamic Stronghold", "difficulty": "medium", "max_stars": 3, "assigned_to_clan": "clan_omega", "slot_position": 3, "stars_earned": 3, "tag": None, "defense_traps": []},
        {"problem_id": "prob_max_subarray", "title": "Subarray Redoubt", "difficulty": "medium", "max_stars": 3, "assigned_to_clan": "clan_omega", "slot_position": 4, "stars_earned": 2, "tag": None, "defense_traps": []},
        {"problem_id": "prob_two_sum", "title": "Apex Bastion", "difficulty": "hard", "max_stars": 3, "assigned_to_clan": "clan_omega", "slot_position": 5, "stars_earned": 0, "tag": None, "defense_traps": []},
    ],
    "attacks": [
        {
            "attacker_uid": "warrior_alex",
            "attacker_clan_id": "clan_alpha",
            "problem_id": "prob_two_sum",
            "target_position": 1,
            "stars_earned": 3,
            "destruction_pct": 100.0,
            "time_taken_ms": 420,
            "submission_id": "sub_demo_seed_1",
            "submitted_at": datetime.now(timezone.utc).isoformat(),
        },
        {
            "attacker_uid": "warrior_valkyrie",
            "attacker_clan_id": "clan_omega",
            "problem_id": "prob_valid_palindrome",
            "target_position": 2,
            "stars_earned": 2,
            "destruction_pct": 66.7,
            "time_taken_ms": 980,
            "submission_id": "sub_demo_seed_2",
            "submitted_at": datetime.now(timezone.utc).isoformat(),
        },
    ],
    "spells": [],
}


def ensure_seeded_wars():
    """Ensure baseline demo war exists in DB for instant evaluation."""
    db = get_db()
    w_ref = db.collection("wars").document("demo_war")
    if not w_ref.get().exists:
        baseline = dict(DEMO_WAR_BASELINE)
        baseline["battle_end"] = (datetime.now(timezone.utc) + timedelta(hours=3)).isoformat()
        baseline.update(war_engine.compute_war_stars_and_destruction(baseline))
        w_ref.set(baseline)


# ── War History & Tournaments (placed before /{war_id}) ──────


def _archived_contributions(war):
    """Fill gaps in legacy rows from recorded attacks, preserving official credit."""
    ledger = war.get("contributions") or []
    metrics = ("attacks", "scoring_bases", "stars")
    if ledger and all(row.get("name") and all(row.get(key) is not None for key in metrics) for row in ledger):
        return ledger
    valid = []
    seen = set()
    for hit in war.get("attacks", []):
        key = hit.get("submission_id")
        if not hit.get("attacker_uid") or not hit.get("attacker_clan_id") or (key and key in seen):
            continue
        seen.add(key)
        valid.append(hit)
    computed = war_engine.war_contributions({**war, "attacks": valid})
    if not ledger:
        return computed
    derived = {(row["clan_id"], row["uid"]): row for row in computed}
    rows = []
    for row in ledger:
        fallback = derived.get((row.get("clan_id"), row.get("uid")), {})
        rows.append({**fallback, **{key: value for key, value in row.items() if value is not None},
                     "name": row.get("name") or fallback.get("name") or row["uid"]})
    return rows


@router.get("/history")
async def get_war_history(
    personal: bool = False,
    credentials: HTTPAuthorizationCredentials | None = Depends(security),
):
    """Optionally include the caller's archived metrics, independent of current membership."""
    uid = (await get_current_user(credentials))["uid"] if personal else None
    ensure_seeded_wars()
    db = get_db()
    wars_stream = db.collection("wars").stream()
    history = []
    for doc in wars_stream:
        w = doc.to_dict()
        if personal:
            if w.get("status") != WarStatus.ENDED or not w.get("battle_end") or doc.id == "demo_war":
                continue
            row = next((item for item in _archived_contributions(w) if item["uid"] == uid), None)
            if not row:
                continue
            ended_at = w["battle_end"]
            history.append({
                "war_id": w.get("war_id") or doc.id,
                "ended_at": ended_at.isoformat() if isinstance(ended_at, datetime) else ended_at,
                **{key: row.get(key) for key in ("attacks", "scoring_bases", "stars")},
            })
            continue
        if w.get("clan_a_id") and w.get("clan_b_id"):
            preview, changed = war_engine.update_war_lifecycle(w.copy())
            if changed or (preview.get("status") == WarStatus.ENDED and not w.get("elo_settled")):
                w = _read_war(doc.id).model_dump(mode="json")
        attacks = w.get("attacks", [])
        spells = [spell for spell in w.get("spells", []) if spell.get("spell_type") != "recon"]
        attackers = sorted({a["attacker_uid"] for a in attacks if a.get("attacker_uid")})
        can_view = bool(w.get("clan_a_id") and w.get("clan_b_id"))
        created_at = w.get("battle_start") or w.get("preparation_start")
        ended_at = w.get("battle_end") if w.get("status") == WarStatus.ENDED else None
        history.append({
            "war_id": w.get("war_id") or doc.id,
            "can_view": can_view,
            "can_replay": can_view and (
                any(attack.get("submitted_at") for attack in attacks)
                or any(spell.get("created_at") for spell in spells)
            ),
            "clan_a_id": w.get("clan_a_id"),
            "clan_b_id": w.get("clan_b_id"),
            "clan_a_name": w.get("clan_a_name", "Clan Alpha"),
            "clan_b_name": w.get("clan_b_name", "Clan Beta"),
            "clan_a_stars": w.get("clan_a_stars", 0),
            "clan_b_stars": w.get("clan_b_stars", 0),
            "clan_a_destruction": w.get("clan_a_destruction", 0.0),
            "clan_b_destruction": w.get("clan_b_destruction", 0.0),
            "status": w.get("status", "battle"),
            "winner_clan_id": w.get("winner_clan_id"),
            "winner_name": (w.get("clan_a_name") if w.get("winner_clan_id") == w.get("clan_a_id")
                            else w.get("clan_b_name")) if w.get("winner_clan_id") else None,
            "war_size": w.get("war_size"),
            "slot_count": len(w.get("problems", [])),
            "attack_count": len(attacks),
            "spell_count": len(spells),
            "attackers": attackers,
            "created_at": created_at.isoformat() if isinstance(created_at, datetime) else created_at,
            "ended_at": ended_at.isoformat() if isinstance(ended_at, datetime) else ended_at,
        })
    return sorted(history, key=lambda item: item["ended_at"] or item["created_at"] or "", reverse=True)


@router.post("/tournaments/create", response_model=Tournament)
async def create_tournament(clans: list[str], name: str = "Grand Clan Championship"):
    """Generates a single-elimination tournament bracket for participating clans."""
    if len(clans) < 2:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="At least 2 clans required")

    n = 2 ** math.ceil(math.log2(len(clans)))
    padded = list(clans) + ["BYE"] * (n - len(clans))
    random.shuffle(padded)

    rounds: list[list[TournamentBracketSlot]] = []
    current = padded
    round_num = 1

    while len(current) > 1:
        pairs = [(current[i], current[i + 1]) for i in range(0, len(current), 2)]
        round_slots = [
            TournamentBracketSlot(
                round_number=round_num,
                clan_a=a,
                clan_b=b,
                war_id=f"war_r{round_num}_m{idx+1}",
                winner=a if b == "BYE" else (b if a == "BYE" else None),
            )
            for idx, (a, b) in enumerate(pairs)
        ]
        rounds.append(round_slots)
        current = [slot.winner or f"Winner R{round_num} M{i+1}" for i, slot in enumerate(round_slots)]
        round_num += 1

    tourney_id = f"tourney_{uuid.uuid4().hex[:8]}"
    return Tournament(
        tournament_id=tourney_id,
        name=name,
        rounds=rounds,
        status="pending",
    )


# ── Active War for Clan ─────────────────────────────────


@router.get("/active/{clan_id}", response_model=WarResponse | None)
async def get_active_war_for_clan(clan_id: str):
    """Retrieve the current active war for a clan."""
    db = get_db()
    clan_doc = db.collection("clans").document(clan_id).get()
    if not clan_doc.exists:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Clan not found")

    war_id = clan_doc.to_dict().get("current_war_id")
    if not war_id:
        return None

    war = _read_war(war_id)
    return None if war.status == WarStatus.ENDED else war


# ── War Details by ID ───────────────────────────────────


def _settle_war_elo(db, war, read, save):
    """Save the final contribution ledger and apply the rating outcome once."""
    contributions = {(row["clan_id"], row["uid"]): row for row in war_engine.war_contributions(war)}
    war["elo_settled"] = True
    war["contributions"] = list(contributions.values())
    if war["war_id"] == "demo_war":
        return

    winner = war.get("winner_clan_id")
    ended_at = war.get("battle_end") or datetime.now(timezone.utc).isoformat()
    clan_ids = (war["clan_a_id"], war["clan_b_id"])
    clan_refs = [db.collection("clans").document(cid) for cid in clan_ids]
    clans = [read(ref).to_dict() for ref in clan_refs]
    old_ratings = [(clan or {}).get("clan_elo", settings.DEFAULT_CLAN_ELO) for clan in clans]
    new_ratings = war_engine.calculate_elo_change(*old_ratings, winner, clan_ids[0])
    war["clan_ratings"] = {}

    for idx, (cid, ref, clan, old, new) in enumerate(zip(clan_ids, clan_refs, clans, old_ratings, new_ratings)):
        if clan:
            rating = {"before": old, "after": new, "delta": new - old}
            war["clan_ratings"][cid] = rating
            changes = {
                "clan_elo": new,
                "clan_trophies": clan.get("clan_trophies", 0) + TROPHIES["win" if winner == cid else "draw" if winner is None else "loss"],
                "elo_history": [*(clan.get("elo_history") or []), build_elo_snapshot(ended_at, new, new - old, war["war_id"])],
                "wars_won": clan.get("wars_won", 0) + int(winner == cid),
                "war_win_streak": clan.get("war_win_streak", 0) + 1 if winner == cid else 0,
                "wars_lost": clan.get("wars_lost", 0) + int(winner not in (None, cid)),
                "wars_drawn": clan.get("wars_drawn", 0) + int(winner is None),
            }
            if clan.get("current_war_id") == war["war_id"]:
                changes["current_war_id"] = None
            save(ref, changes)

        uids = set((clan or {}).get("member_uids", []))
        uids.update(uid for side, uid in contributions if side == cid)
        for uid in sorted(uids):
            other = clan_ids[1 - idx]
            # Historical data can contain a stale roster entry after a player switches sides.
            if (other, uid) in contributions:
                continue
            if idx == 1 and uid in (clans[0] or {}).get("member_uids", []) and (cid, uid) not in contributions:
                continue
            u_ref = db.collection("users").document(uid)
            profile = read(u_ref).to_dict() or build_default_user_profile(uid)
            before = profile.get("elo_rating", settings.DEFAULT_USER_ELO)
            after, _ = war_engine.calculate_elo_change(before, old_ratings[1 - idx], winner, cid)
            row = contributions.setdefault((cid, uid), {
                "clan_id": cid, "uid": uid, "name": uid, "attacks": 0, "stars": 0, "scoring_bases": 0,
            })
            row["name"] = profile.get("username") or row["name"]
            row["rating"] = {"before": before, "after": after, "delta": after - before}
            save(u_ref, {
                **profile,
                "elo_rating": after,
                "elo_history": [*(profile.get("elo_history") or []), build_elo_snapshot(ended_at, after, after - before, war["war_id"])],
                "wars_participated": profile.get("wars_participated", 0) + 1,
                "wars_won": profile.get("wars_won", 0) + int(winner == cid),
            })

    war["contributions"] = sorted(contributions.values(), key=lambda row: (-row["stars"], -row["scoring_bases"], row["name"]))

    war["hall_awards"] = {cid: war_honors(war, cid) for cid in clan_ids}


@router.get("/{war_id}", response_model=WarResponse)
async def get_war(
    war_id: str,
    response: Response,
    credentials: HTTPAuthorizationCredentials | None = Depends(security),
):
    response.headers["Cache-Control"] = "private, no-store"
    user = await get_current_user(credentials) if credentials else None
    return _read_war(war_id, user["uid"] if user else None)


@router.get("/{war_id}/replay-rematch")
def replay_rematch(war_id: str, event: str):
    """Read only the public comparison fields for a dated, archived attack."""
    db = get_db()
    war = db.collection("wars").document(war_id).get().to_dict()
    if not war or war.get("status") != WarStatus.ENDED:
        raise HTTPException(404, "This completed war is unavailable")
    hit = next((hit for index, hit in enumerate(war.get("attacks", []))
                if (hit.get("submission_id") or f"attack-{index}") == event and hit.get("submitted_at")), None)
    if not hit or not hit.get("problem_id"):
        raise HTTPException(404, "This replay attack has no practice challenge")
    problem_id = hit["problem_id"]
    ref = db.collection("problems").document(problem_id)
    problem = ref.get().to_dict()
    if problem is None:
        from app.routers.problems import ensure_seeded_problems
        ensure_seeded_problems()
        problem = ref.get().to_dict()
    if not problem or not problem.get("test_cases"):
        raise HTTPException(404, "This challenge is unavailable for practice")
    language = hit.get("language")
    if not language and hit.get("submission_id") and "/" not in hit["submission_id"]:
        submission = db.collection("submissions").document(hit["submission_id"]).get().to_dict() or {}
        if (submission.get("war_id") == war_id and submission.get("problem_id") == problem_id
                and submission.get("user_uid") == hit.get("attacker_uid")):
            language = submission.get("language")
    def metric(field):
        value = hit.get(field)
        return value if type(value) in (int, float) and math.isfinite(value) else None
    return {"problem_id": problem_id, "language": language if isinstance(language, str) else None,
            "stars": metric("stars_earned"), "destruction": metric("destruction_pct"), "runtime": metric("time_taken_ms")}


def _war_membership(war, uid, db, read=lambda ref: ref.get()):
    if war["war_id"] == "demo_war":
        return war["clan_a_id"], "leader", []
    if not uid:
        return None, None, []
    user = read(db.collection("users").document(uid)).to_dict() or {}
    clan_id = user.get("clan_id")
    if clan_id not in (war["clan_a_id"], war["clan_b_id"]):
        return None, None, []
    clan = read(db.collection("clans").document(clan_id)).to_dict() or {}
    members = clan.get("member_uids", [])
    return (clan_id, user.get("clan_role"), members) if uid in members else (None, None, [])


def _review_context(db, read, war_id, clan_id, uid):
    war = read(db.collection("wars").document(war_id)).to_dict()
    if not war or war.get("status") != WarStatus.ENDED or war_id == "demo_war":
        raise HTTPException(404, "This clan review is unavailable")
    clan, role, members = _war_membership(war, uid, db, read)
    if clan != clan_id or uid not in members:
        raise HTTPException(403, "This review belongs to a participating clan")
    ref = db.collection("war_reviews").document(f"{len(war_id)}-{war_id}-{clan}")
    pins = (read(ref).to_dict() or {}).get("pins", [])
    return war, role, members, ref, pins


def _clan_review(war_id, clan_id, uid, change=None):
    db = get_db()

    def transact(read, save):
        war, _, _, ref, pins = _review_context(db, read, war_id, clan_id, uid)
        if change is None:
            return pins
        # Slot legacy IDs against the same public spell sequence used by the replay.
        spells = [s for s in war.get("spells", []) if s.get("spell_type") != "recon"]
        events = [a.get("submission_id") or f"attack-{i}" for i, a in enumerate(war.get("attacks", []))
                  if a.get("submitted_at")]
        events.extend(s.get("spell_id") or f"spell-{i}" for i, s in enumerate(spells) if s.get("created_at"))
        if events.count(change.event) != 1:
            raise HTTPException(404, "This dated replay event is unavailable")
        own = next((p for p in pins if p["uid"] == uid and p["event"] == change.event), None)
        if change.note is None:
            if own:
                pins.remove(own)
        else:
            note = change.note.strip()
            if not note:
                raise HTTPException(422, "Write a note before pinning")
            if own:
                own["note"] = note
            else:
                profile = read(db.collection("users").document(uid)).to_dict() or {}
                pins.append({"event": change.event, "uid": uid, "author": profile.get("username") or uid,
                             "note": note})
        save(ref, {"pins": pins})
        return pins

    return run_atomic(db, transact)


@router.get("/{war_id}/review/{clan_id}")
def get_clan_review(war_id: str, clan_id: str, user: dict = Depends(get_explicit_user)):
    return _clan_review(war_id, clan_id, user["uid"])


@router.put("/{war_id}/review/{clan_id}")
def update_clan_review(war_id: str, clan_id: str, payload: ReviewPin, user: dict = Depends(get_explicit_user)):
    return _clan_review(war_id, clan_id, user["uid"], payload)


@router.post("/{war_id}/review/{clan_id}/assign")
def assign_review_rematch(war_id: str, clan_id: str, payload: ReviewAssignmentCreate, user: dict = Depends(get_explicit_user)):
    db = get_db()

    def assign(read, save):
        war, role, members, ref, pins = _review_context(db, read, war_id, clan_id, user["uid"])
        clan = read(db.collection("clans").document(clan_id)).to_dict()
        if role != "leader" or clan.get("leader_uid") != user["uid"]:
            raise HTTPException(403, "Only the clan leader can assign rematches")
        member = read(db.collection("users").document(payload.assignee)).to_dict() or {}
        if payload.assignee not in members or member.get("clan_id") != clan_id:
            raise HTTPException(409, "Choose a current clan member")
        pin = next((p for p in pins if p["uid"] == payload.author and p["event"] == payload.event), None)
        if not pin:
            raise HTTPException(404, "Review pin unavailable")
        hit = next((a for i, a in enumerate(war.get("attacks", []))
                    if (a.get("submission_id") or f"attack-{i}") == payload.event and a.get("submitted_at")), None)
        problem = hit and hit.get("problem_id")
        if not problem or not (read(db.collection("problems").document(problem)).to_dict() or {}).get("test_cases"):
            raise HTTPException(409, "This pin has no available practice challenge")
        goal = payload.goal.strip()
        if not goal:
            raise HTTPException(422, "Write a practice goal")
        old = pin.get("assignment", {})
        if old.get("uid") != payload.assignee or old.get("goal") != goal:
            pin["assignment"] = {"id": uuid.uuid4().hex, "uid": payload.assignee,
                                 "name": member.get("username") or payload.assignee,
                                 "goal": goal, "problem": problem, "result": None}
            save(ref, {"pins": pins})
        return pins

    return run_atomic(db, assign)


def assigned_rematch(db, read, war, clan, assignment_id, uid):
    archive, _, _, ref, pins = _review_context(db, read, war, clan, uid)
    for pin in pins:
        task = pin.get("assignment")
        if task and task["id"] == assignment_id and task["uid"] == uid:
            if not any((hit.get("submission_id") or f"attack-{i}") == pin["event"] and hit.get("submitted_at")
                       and hit.get("problem_id") == task["problem"] for i, hit in enumerate(archive.get("attacks", []))):
                raise HTTPException(404, "The assigned replay attack is unavailable")
            return ref, pins, pin, task
    raise HTTPException(404, "This assignment is unavailable for this warrior")


@router.get("/{war_id}/review/{clan_id}/assignment/{assignment_id}")
def open_review_assignment(war_id: str, clan_id: str, assignment_id: str, user: dict = Depends(get_explicit_user)):
    db = get_db()
    _, _, pin, task = run_atomic(db, lambda read, save: assigned_rematch(db, read, war_id, clan_id, assignment_id, user["uid"]))
    original = replay_rematch(war_id, pin["event"])
    return {**original, "goal": task["goal"], "event": pin["event"]}


def _archived_rating(db, collection, doc_id, war_id):
    profile = db.collection(collection).document(doc_id).get().to_dict() or {}
    snapshot = next((item for item in reversed(profile.get("elo_history") or [])
                     if item.get("war_id") == war_id), None)
    if snapshot is None:
        return None
    return {"before": snapshot["elo"] - snapshot["delta"], "after": snapshot["elo"], "delta": snapshot["delta"]}


def _read_war(war_id: str, uid: str | None = None):
    """Get war status and detail, automatically transitioning state if time expired."""
    ensure_seeded_wars()
    db = get_db()
    war_ref = db.collection("wars").document(war_id)
    war_doc = war_ref.get()

    if not war_doc.exists:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="War not found")

    original = war_doc.to_dict()
    preview, changed = war_engine.update_war_lifecycle(original.copy())
    updated_data = original

    if changed or (preview["status"] == WarStatus.ENDED and not preview.get("elo_settled")):
        def advance(read, save):
            current = read(war_ref).to_dict()
            if not current:
                raise HTTPException(404, "War not found")
            updated, transitioned = war_engine.update_war_lifecycle(current.copy())
            settled = updated["status"] == WarStatus.ENDED and not updated.get("elo_settled")
            if settled:
                _settle_war_elo(db, updated, read, save)
            if transitioned or settled:
                save(war_ref, {key: value for key, value in updated.items() if current.get(key) != value})
            return updated, transitioned

        updated_data, transitioned = run_atomic(db, advance)
        if transitioned:
            asyncio.get_running_loop().create_task(
                publish_war_event(war_id, {"type": "phase_changed", "phase": updated_data["status"]})
            )

    if updated_data["status"] == WarStatus.ENDED and "contributions" in updated_data:
        updated_data["contributions"] = _archived_contributions(updated_data)
    elif updated_data["status"] == WarStatus.ENDED:
        rows = _archived_contributions(updated_data)
        updated_data["contributions"] = rows
        updated_data["clan_ratings"] = {}
        if war_id != "demo_war":
            for side in ("a", "b"):
                clan = updated_data[f"clan_{side}_id"]
                rating = _archived_rating(db, "clans", clan, war_id)
                if rating:
                    updated_data["clan_ratings"][clan] = rating
            for row in rows:
                row["rating"] = _archived_rating(db, "users", row["uid"], war_id)
    _expire_reservations(updated_data)
    updated_data["active_attacks"] = _live_attacks(updated_data)
    # Private views are derived for this request, never restored from archived snapshots.
    derived = {"defense_review", "opening_briefing", "arsenal", "handoffs", "planning_members", "planning_revision"}
    fields = {key: value for key, value in updated_data.items() if key not in derived}
    view = WarResponse(**{**fields, "server_now": datetime.now(timezone.utc), "trap_capacity": TRAP_CAPACITY,
                          "attacks_per_member": settings.MAX_ATTACKS_PER_MEMBER})
    clan_id, _, members = _war_membership(updated_data, uid, db)
    if view.status == WarStatus.BATTLE and war_id != "demo_war":
        # A clan can have more members than the number of bases in its bracket.
        spent = Counter(attack.attacker_uid for attack in view.attacks)
        for team in (view.clan_a_id, view.clan_b_id):
            if team == clan_id:
                roster = members
            else:
                profile = db.collection("clans").document(team).get().to_dict()
                if not profile:
                    continue
                roster = profile.get("member_uids", [])
            view.unused_attacks[team] = sum(max(0, view.attacks_per_member - spent[member]) for member in set(roster))
    ready = updated_data.get("preparation_ready", {})
    view.ready_warriors = [member for member in members if member in ready.get(clan_id, [])]
    for base in view.problems:
        if view.status == WarStatus.ENDED or base.assigned_to_clan != clan_id:
            base.defense_traps = []
        if view.status == WarStatus.ENDED or base.assigned_to_clan == clan_id or not clan_id:
            base.plan_version = base.assignment_status = base.reservation = None
            base.battle_order = None
            base.assigned_warrior_uid = None
            base.tag = None
        elif view.status == WarStatus.BATTLE:
            if base.assigned_warrior_uid and not base.assignment_status:
                base.assignment_status = "pending"
    if uid and clan_id and view.status == WarStatus.ENDED:
        from app.services.defense import defense_review, spell_review
        view.defense_review = defense_review(updated_data, clan_id)
        view.defense_review["spells"] = spell_review(updated_data, clan_id)
    if uid and clan_id and view.status in (WarStatus.PREPARATION, WarStatus.BATTLE):
        view.arsenal = arsenal(updated_data, clan_id, time.time(), previews=True, uid=uid)
    if uid and clan_id and view.status == WarStatus.BATTLE and war_id != "demo_war":
        board = _strategy_ref(db, war_id, clan_id).get().to_dict() or {}
        plan = board.get("published") or {}
        view.opening_briefing = {"uid": uid, "plan_name": plan.get("name"), "plan_notes": plan.get("notes")}
    view.spells = [spell for spell in view.spells if spell.spell_type != "recon" or
                   (uid and view.status != WarStatus.ENDED and spell.cast_by_clan == clan_id)]
    for spell in view.spells:
        if spell.spell_type != "recon":
            spell.revealed_data = None
        elif spell.revealed_data:
            spell.revealed_data = {field: spell.revealed_data[field] for field in ("trap_name", "input", "expected_output")
                                   if isinstance(spell.revealed_data.get(field), str)}
    if view.status == WarStatus.BATTLE and clan_id and war_id != "demo_war":
        for base in updated_data["problems"]:
            if base["assigned_to_clan"] == clan_id:
                continue
            offer = _pending_handoff(base, members)
            if offer and uid in (offer["sender"], offer["recipient"]):
                view.handoffs.append(offer)
        view.planning_members = sorted(set(members))
        view.planning_revision = plan_revision(view, clan_id)
    return view


@router.post("/{war_id}/endgame")
async def endgame(war_id: str, payload: EndgameRequest, current_user: dict = Depends(get_current_user)):
    uid = current_user["uid"]
    view = _read_war(war_id, uid)
    if uid not in view.planning_members:
        raise HTTPException(403, "Only participating warriors can plan an active clan battle")
    if payload.revision != view.planning_revision:
        raise HTTPException(409, "Battle changed. Review the updated projection before sharing.")
    db = get_db()
    users = db.collection("users")
    profile = users.document(uid).get().to_dict() or {}
    clan = profile.get("clan_id")
    if clan not in (view.clan_a_id, view.clan_b_id) or plan_revision(view, clan) != payload.revision:
        raise HTTPException(403, "Clan membership changed")
    planner = Endgame(view, clan)
    steps = payload.steps
    reason = None
    if payload.action == "suggest":
        steps, reason = planner.suggest()
    result = planner.simulate(steps)
    if payload.action == "share":
        if not steps or any(row.get("error") for row in result["rows"]):
            raise HTTPException(422, "Fix invalid steps before sharing")
        names = {}
        for warrior in {step.uid for step in steps}:
            member = users.document(warrior).get().to_dict() or {}
            names[warrior] = member.get("username") or warrior
        await clan_chat.push_event(f"{war_id}:{clan}", {
            "type": "chat", "id": uuid.uuid4().hex, "sender": profile.get("username") or uid,
            "uid": uid, "ts": int(time.time() * 1000),
            "text": f"Projected {result['stars']}–{result['opponent'][0]} ★ · "
                    f"{result['destruction']}% vs {result['opponent'][1]}% if the opponent holds.",
            "revision": payload.revision,
            "route": [{"target": f"{planner.enemy}-{step.slot}", "name": names[step.uid],
                       "stars": step.stars, "destruction": step.destruction} for step in steps],
        })
    return {**result, "steps": steps, "reason": reason}


# ── Demo Reset Endpoint (Phase 0) ───────────────────────


@router.post("/{war_id}/reset-demo", response_model=DemoResetResponse)
async def reset_demo_war(war_id: str):
    """
    Resets all slots of a war back to clean baseline state.
    Re-seeds sample attacks for rehearsal.
    """
    if war_id != "demo_war":
        raise HTTPException(403, "Only the training war can be reset")
    ensure_seeded_wars()
    db = get_db()
    war_ref = db.collection("wars").document(war_id)
    war_doc = war_ref.get()
    if not war_doc.exists:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="War not found")

    war_data = war_doc.to_dict()
    problems = war_data.get("problems", [])

    for p in problems:
        p["stars_earned"] = 0
        p["tag"] = None
        p["defense_traps"] = []

    sample_attacks = []
    if len(problems) >= 2:
        problems[0]["stars_earned"] = 2
        problems[1]["stars_earned"] = 3
        now_iso = datetime.now(timezone.utc).isoformat()
        sample_attacks = [
            {
                "attacker_uid": "warrior_alex",
                "attacker_clan_id": war_data.get("clan_a_id", "clan_alpha"),
                "problem_id": problems[0].get("problem_id", "prob_two_sum"),
                "target_position": problems[0].get("slot_position", 1),
                "stars_earned": 2,
                "destruction_pct": 66.7,
                "time_taken_ms": 1150,
                "submission_id": "sub_demo_sample_1",
                "submitted_at": now_iso,
            },
            {
                "attacker_uid": "warrior_valkyrie",
                "attacker_clan_id": war_data.get("clan_a_id", "clan_alpha"),
                "problem_id": problems[1].get("problem_id", "prob_valid_palindrome"),
                "target_position": problems[1].get("slot_position", 2),
                "stars_earned": 3,
                "destruction_pct": 100.0,
                "time_taken_ms": 780,
                "submission_id": "sub_demo_sample_2",
                "submitted_at": now_iso,
            },
        ]

    if war_id == "demo_war":
        now = datetime.now(timezone.utc)
        war_data.update({
            "status": WarStatus.BATTLE.value,
            "battle_start": now.isoformat(),
            "battle_end": (now + timedelta(hours=3)).isoformat(),
            "winner_clan_id": None,
        })

    war_data["problems"] = problems
    war_data["attacks"] = sample_attacks
    war_data["spell_version"] = CURRENT_VERSION
    war_data["spells"] = []
    war_data["active_attacks"] = []
    war_data["elo_settled"] = False
    war_data["contributions"] = []

    scores = war_engine.compute_war_stars_and_destruction(war_data)
    war_data.update(scores)
    war_ref.set(war_data)

    await publish_war_event(war_id, {"type": "demo_reset", "war_id": war_id, "timestamp": time.time()})

    return DemoResetResponse(
        war_id=war_id,
        message="Demo war reset successfully. 2 sample attacks seeded.",
        slots_reset=len(problems),
    )


def _update_war_tactics(war_id, uid, action):
    ensure_seeded_wars()
    db = get_db()
    ref = db.collection("wars").document(war_id)

    def update(snapshot, save):
        war = snapshot.to_dict()
        if not war:
            raise HTTPException(404, "War not found")
        clan, role, members = _war_membership(war, uid, db)
        if not clan:
            raise HTTPException(403, "Only participating clan members can plan this war")
        war, _ = war_engine.update_war_lifecycle(war)
        _expire_reservations(war)
        result = action(war, clan, role, members, db)
        save(war)
        return result

    if hasattr(db, "atomic"):
        return db.atomic(lambda: update(ref.get(), ref.set))

    from firebase_admin import firestore

    @firestore.transactional
    def write(transaction):
        return update(ref.get(transaction=transaction), lambda data: transaction.set(ref, data))

    return write(db.transaction())


def _tactical_base(war, clan, slot, enemy=False):
    base = next((base for base in war.get("problems", [])
                 if base["slot_position"] == slot and (base["assigned_to_clan"] != clan) == enemy), None)
    if base is None:
        raise HTTPException(404, "Base not found in that territory")
    return base


def _live_attacks(war):
    if war["status"] != WarStatus.BATTLE:
        return []
    now = time.time()
    return [entry for entry in war.get("active_attacks", []) if entry["expires_at"] > now]


def _expire_reservations(war):
    now = time.time()
    spent = Counter(hit["attacker_uid"] for hit in war.get("attacks", []))
    for base in war.get("problems", []):
        claim = base.get("reservation")
        if claim and (war["status"] != WarStatus.BATTLE or claim["expires_at"] <= now
                      or spent[claim["uid"]] >= settings.MAX_ATTACKS_PER_MEMBER):
            base.pop("reservation")


def _strategy_ref(db, war_id, clan):
    return db.collection("war_strategy").document(f"{len(war_id)}-{war_id}-{clan}")


def _strategy_board(war_id, uid, payload=None):
    db = get_db()
    war_ref = db.collection("wars").document(war_id)

    def transact(read, save):
        war = read(war_ref).to_dict()
        if not war:
            raise HTTPException(404, "War not found")
        clan, role, members = _war_membership(war, uid, db, read)
        if not clan or war_id == "demo_war":
            raise HTTPException(403, "Join a participating clan to open its board")
        war, _ = war_engine.update_war_lifecycle(war)
        if war["status"] not in (WarStatus.PREPARATION, WarStatus.BATTLE):
            raise HTTPException(409, "The strategy board closes when the war ends")
        ref = _strategy_ref(db, war_id, clan)
        board = read(ref).to_dict() or {"revision": 0, "drafts": [], "published": None}
        officer = role in ("leader", "elder")
        message = None
        if payload:
            if payload.action == "acknowledge":
                published = board["published"]
                if not published or published["revision"] != payload.revision:
                    raise HTTPException(409, "A new plan is available. Review it before acknowledging.")
                if uid not in published["acknowledged"]:
                    published["acknowledged"].append(uid)
                    save(ref, board)
            else:
                if not officer:
                    raise HTTPException(403, "Only leaders and elders can edit the strategy board")
                if payload.revision != board["revision"]:
                    raise HTTPException(409, "Another officer changed the board. Reopen the latest draft.")
                drafts = board["drafts"]
                draft = next((d for d in drafts if d["id"] == payload.draft_id), None)
                if not draft and (payload.draft_id or payload.action != "save"):
                    raise HTTPException(409, "This draft no longer exists")
                board["revision"] += 1
                if payload.action == "save":
                    if not payload.name.strip() or not payload.routes:
                        raise HTTPException(422, "Name the draft and add at least one route")
                    if len({r.slot for r in payload.routes}) != len(payload.routes):
                        raise HTTPException(422, "Choose one warrior per target")
                    if not draft:
                        if len(drafts) >= 6:
                            raise HTTPException(409, "Remove a draft before adding another")
                        draft = {"id": uuid.uuid4().hex}
                        drafts.append(draft)
                    for route in payload.routes:
                        _tactical_base(war, clan, route.slot, enemy=True)
                        if route.uid not in members:
                            raise HTTPException(422, "Choose current clan members")
                    draft.update(name=payload.name.strip(), notes=payload.notes.strip(),
                                 routes=[r.model_dump() for r in payload.routes])
                elif payload.action == "delete":
                    drafts.remove(draft)
                else:
                    _publish_routes(war, clan, members, draft["routes"], read, db)
                    save(war_ref, {"problems": war["problems"], "preparation_ready": war.get("preparation_ready", {})})
                    board["previous_routes"] = (board.get("published") or {}).get("routes", [])
                    board["published"] = {**draft, "revision": board["revision"], "acknowledged": []}
                    message = f"Strategy published · {draft['name']} · " + ", ".join(
                        f"Base {r['slot']}" for r in draft["routes"])
                save(ref, board)
        published = board["published"]
        changes = None
        if published and "previous_routes" in board:
            before = {r["slot"]: r["uid"] for r in board["previous_routes"]}
            after = {r["slot"]: r["uid"] for r in published["routes"]}
            changes = [{"slot": slot, "previous": before.get(slot), "current": after.get(slot)}
                       for slot in sorted(before.keys() | after.keys())
                       if before.get(slot) != after.get(slot) and uid in (before.get(slot), after.get(slot))]
        return clan, members, {"revision": board["revision"], "published": published, "personal_changes": changes,
                               "officer": officer, "drafts": board["drafts"] if officer else []}, message

    return run_atomic(db, transact)


def _publish_routes(war, clan, members, routes, read, db):
    _expire_reservations(war)
    spent = Counter(hit["attacker_uid"] for hit in war.get("attacks", []))
    active = {hit["target_position"] for hit in _live_attacks(war) if hit["attacker_clan_id"] == clan}
    changed = set()
    for route in routes:
        slot, uid = route["slot"], route["uid"]
        base = _tactical_base(war, clan, slot, enemy=True)
        if uid not in members:
            raise HTTPException(409, f"Base {slot}: assigned warrior left the clan")
        if (base.get("reservation") or {}).get("uid") not in (None, uid) or slot in active:
            raise HTTPException(409, f"Base {slot} is reserved by a teammate or under attack")
        spent[uid] += 1
        if spent[uid] > settings.MAX_ATTACKS_PER_MEMBER:
            raise HTTPException(409, f"Base {slot}: warrior has too few attacks remaining")
        if (base.get("plan_version") or 0) != route["version"]:
            raise HTTPException(409, f"Base {slot} changed. Review its current assignment and save again.")
        previous = base.get("assigned_warrior_uid")
        if previous == uid and not base.get("reservation"):
            continue
        profile = read(db.collection("users").document(uid)).to_dict() or {}
        changed.update([uid, previous])
        base.update(assigned_warrior_uid=uid, tag=profile.get("username") or uid,
                    assignment_status="pending", plan_version=route["version"] + 1)
        base.pop("reservation", None)
    ready = war.get("preparation_ready", {})
    if changed and clan in ready:
        ready[clan] = [member for member in ready[clan] if member not in changed]


@router.get("/{war_id}/strategy")
def get_strategy(war_id: str, user: dict = Depends(get_current_user)):
    return _strategy_board(war_id, user["uid"])[2]


@router.put("/{war_id}/strategy")
async def update_strategy(war_id: str, payload: StrategyUpdate, user: dict = Depends(get_current_user)):
    clan, members, board, text = _strategy_board(war_id, user["uid"], payload)
    if text:
        room = f"{war_id}:{clan}"
        await clan_chat.broadcast(room, {"type": "event", "text": text, "id": uuid.uuid4().hex,
                                        "ts": time.time()}, recipients=members)
        await clan_chat.broadcast(room, {"type": "plan_changed"}, recipients=members)
    return board


def _pending_handoff(base, members):
    offer = base.get("handoff_offer")
    if (offer and offer["sender"] == base.get("assigned_warrior_uid")
            and offer["version"] == base.get("plan_version")
            and offer["sender"] in members and offer["recipient"] in members):
        return offer
    return None


@router.put("/{war_id}/handoff")
async def attack_handoff(war_id: str, payload: HandoffRequest, user: dict = Depends(get_current_user)):
    uid = user["uid"]
    db = get_db()
    ref = db.collection("wars").document(war_id)

    def update(read, save):
        war = read(ref).to_dict()
        if not war:
            raise HTTPException(404, "War not found")
        clan, _, members = _war_membership(war, uid, db, read)
        if not clan:
            raise HTTPException(403, "Only participating clan members can hand off attacks")
        war, _ = war_engine.update_war_lifecycle(war)
        if war["status"] != WarStatus.BATTLE or war_id == "demo_war":
            raise HTTPException(409, "Handoffs require an active clan battle")
        base = _tactical_base(war, clan, payload.slot_position, enemy=True)
        if base["assigned_to_clan"] != payload.territory:
            raise HTTPException(403, "Choose an enemy base")
        version = base.get("plan_version") or 0
        if version != payload.version:
            raise HTTPException(409, "The assignment changed. Review the current target.")
        pending = _pending_handoff(base, members)
        action = payload.action
        if action == "offer":
            if base.get("assigned_warrior_uid") != uid:
                raise HTTPException(403, "Only the assigned warrior can offer this base")
            if pending:
                raise HTTPException(409, "This base already has a pending handoff")
            recipient = payload.recipient
            if not recipient or recipient == uid or recipient not in members:
                raise HTTPException(422, "Choose another member of your clan")
        else:
            if not pending or payload.offer_id != pending["id"]:
                raise HTTPException(409, "This offer is no longer pending")
            recipient = pending["recipient"]
            if uid != (pending["sender"] if action == "cancel" else recipient):
                raise HTTPException(403, "Only the named warrior can respond")

        if action in ("offer", "accept"):
            player = read(db.collection("users").document(recipient)).to_dict() or {}
            if player.get("clan_id") != clan:
                raise HTTPException(409, "The recipient is no longer in this clan")
            if sum(a["attacker_uid"] == recipient for a in war.get("attacks", [])) >= settings.MAX_ATTACKS_PER_MEMBER:
                raise HTTPException(409, "The recipient has no attacks remaining. The assignment stays with its owner.")
            if any(a["attacker_clan_id"] == clan and a["target_position"] == payload.slot_position
                   for a in _live_attacks(war)):
                raise HTTPException(409, "An attack on this base is in progress")
            if action == "offer":
                base["handoff_offer"] = {
                    "id": uuid.uuid4().hex, "territory": payload.territory, "slot_position": payload.slot_position,
                    "version": version + 1, "sender": uid, "sender_name": base.get("tag") or uid,
                    "recipient": recipient, "recipient_name": player.get("username") or recipient,
                }
            else:
                base.update(assigned_warrior_uid=recipient, tag=player.get("username") or recipient,
                            assignment_status="accepted")
        if action != "offer":
            base.pop("handoff_offer", None)
        base["plan_version"] = version + 1
        save(ref, {"problems": war["problems"]})
        return clan, members

    clan, members = run_atomic(db, update)
    await clan_chat.broadcast(f"{war_id}:{clan}", {"type": "plan_changed"}, recipients=members)
    return {"success": True}


@router.put("/{war_id}/target-plan")
async def target_plan(war_id: str, payload: TargetPlanRequest, current_user: dict = Depends(get_current_user)):
    uid = current_user["uid"]

    def update(war, clan, _role, members, db):
        if war["status"] != WarStatus.BATTLE or war_id == "demo_war":
            raise HTTPException(409, "Planning requires an active clan battle")
        base = _tactical_base(war, clan, payload.slot_position, enemy=True)
        if base["assigned_to_clan"] != payload.territory:
            raise HTTPException(403, "Choose an enemy base")
        if payload.version != base.get("plan_version", 0):
            raise HTTPException(409, "Target changed. Check the latest plan.")
        claim = base.get("reservation")
        assigned = base.get("assigned_warrior_uid")
        message = {"type": "plan_changed"}
        if payload.action == "reserve":
            if assigned or claim or any(entry["attacker_clan_id"] == clan and
                                        entry["target_position"] == payload.slot_position
                                        for entry in _live_attacks(war)):
                raise HTTPException(409, "This base is already claimed or under attack")
            if sum(hit["attacker_uid"] == uid for hit in war.get("attacks", [])) >= settings.MAX_ATTACKS_PER_MEMBER:
                raise HTTPException(409, "No attacks remaining")
            profile = db.collection("users").document(uid).get().to_dict() or {}
            base["reservation"] = {"uid": uid, "name": profile.get("username") or uid,
                                   "expires_at": time.time() + 300}
        elif payload.action == "release":
            if not claim or claim["uid"] != uid:
                raise HTTPException(403, "Only the current owner can release this target")
            base.pop("reservation")
        else:
            if assigned != uid:
                raise HTTPException(403, "Only the assigned warrior can respond")
            if base.get("assignment_status") == "accepted":
                raise HTTPException(409, "Assignment already answered")
            response = "accepted" if payload.action == "accept" else "declined"
            base["assignment_status"] = response
            name = base.get("tag") or uid
            if response == "declined":
                base["assigned_warrior_uid"] = base["tag"] = None
            side = "b" if clan == war["clan_a_id"] else "a"
            team = db.collection("clans").document(clan).get().to_dict() or {}
            leader = team.get("leader_uid")
            message = {"type": "event", "id": uuid.uuid4().hex, "ts": time.time(),
                       "target": f"{side}-{payload.slot_position}", "affected": [leader] if leader else [],
                       "text": f"Base {payload.slot_position} · {name} {response} the assignment"}
        base["plan_version"] = payload.version + 1
        return clan, message

    clan, message = _update_war_tactics(war_id, uid, update)
    await clan_chat.push_event(f"{war_id}:{clan}", message)
    return {"success": True}


@router.put("/{war_id}/clan-presence")
def clan_presence(war_id: str, payload: ClanPresenceRequest, current_user: dict = Depends(get_current_user)):
    return heartbeat(get_db(), war_id, current_user["uid"], payload)


@router.put("/{war_id}/attack-presence")
async def attack_presence(war_id: str, payload: AttackPresenceRequest, current_user: dict = Depends(get_current_user)):
    uid = current_user["uid"]

    def update(war, clan, _role, _members, db):
        active = _live_attacks(war)
        current = next((entry for entry in active if entry["attacker_uid"] == uid), None)
        if payload.action == "renew" and not current:
            raise HTTPException(410, "Attack indicator expired")
        if payload.action != "start" and (not current or current["session"] != payload.session):
            return False
        war["active_attacks"] = [entry for entry in active if entry != current]
        if payload.action == "leave":
            return True
        used = sum(item["attacker_uid"] == uid for item in war.get("attacks", []))
        if war["status"] != WarStatus.BATTLE or used != payload.attempts_used or used >= settings.MAX_ATTACKS_PER_MEMBER:
            raise HTTPException(409, "Attack availability changed")
        base = _tactical_base(war, clan, payload.target_slot, enemy=True)
        now = time.time()
        if payload.action == "renew":
            current["expires_at"] = now + 45
            war["active_attacks"].append(current)
            return False
        profile = db.collection("users").document(uid).get().to_dict() or {}
        if (base.get("reservation") or {}).get("uid") == uid:
            base.pop("reservation")
            base["plan_version"] += 1
        war["active_attacks"].append({
            "session": payload.session, "attacker_uid": uid, "attacker_clan_id": clan,
            "attacker_name": profile.get("username") or uid, "target_position": payload.target_slot,
            "started_at": now, "expires_at": now + 45,
        })
        return True

    changed = _update_war_tactics(war_id, uid, update)
    if changed:
        await publish_war_event(war_id, {"type": "attack_presence"})
    return {"changed": changed}


def _require_preparation(war):
    if war["status"] != WarStatus.PREPARATION and war["war_id"] != "demo_war":
        raise HTTPException(409, "Preparation Day has ended")


def _require_officer(role):
    if role not in ("leader", "elder"):
        raise HTTPException(403, "Only clan leaders and elders can configure defenses")


@router.post("/{war_id}/auto-traps")
async def synthesize_auto_traps(
    war_id: str,
    slot_position: int = 1,
    current_user: dict = Depends(get_current_user),
):
    def synthesize(war, clan, role, _members, _db):
        _require_preparation(war)
        _require_officer(role)
        base = _tactical_base(war, clan, slot_position)
        if base["problem_id"] not in PROBLEM_RECIPES:
            raise HTTPException(422, "This challenge has no verified generated traps. Add a custom case instead.")
        traps = base.setdefault("defense_traps", [])
        existing = {trap["input"] for trap in traps}
        recipes = [recipe for recipe in generate_adversarial_traps(base["problem_id"])
                   if recipe["input"] not in existing]
        added = [
            {**recipe, "trap_id": f"fuzz_{uuid.uuid4().hex[:8]}", "slot_position": slot_position,
             "created_by": current_user["uid"], "is_hidden": True}
            for recipe in recipes[:max(0, TRAP_CAPACITY - len(traps))]
        ]
        traps.extend(added)
        return added

    added = _update_war_tactics(war_id, current_user["uid"], synthesize)
    return {"war_id": war_id, "slot_position": slot_position, "traps_added": added}


@router.post("/{war_id}/tag-target")
async def tag_target_slot(
    war_id: str, payload: TargetTagRequest, current_user: dict = Depends(get_current_user),
):
    uid = current_user["uid"]

    def assign(war, clan, role, members, db):
        battle = war["status"] == WarStatus.BATTLE and war_id != "demo_war"
        if battle:
            if role != "leader":
                raise HTTPException(403, "Only clan leaders can change Battle Day orders")
        else:
            _require_preparation(war)
            if "battle_order" in payload.model_fields_set:
                raise HTTPException(409, "Orders require an active clan battle")

        base = _tactical_base(war, clan, payload.slot_position, enemy=True)
        previous = base.get("assigned_warrior_uid")
        assignee = payload.assigned_to
        if battle and "assigned_to" not in payload.model_fields_set:
            assignee = previous
        if war_id == "demo_war":
            base["tag"] = assignee
            return
        if role not in ("leader", "elder") and (
            assignee not in (None, uid) or previous not in (None, uid)
        ):
            raise HTTPException(403, "Members can claim or clear only their own targets")
        if assignee is not None and assignee not in members:
            raise HTTPException(422, "Select a member of your clan")

        old_name = base.get("tag")
        if previous != assignee:
            player = (db.collection("users").document(assignee).get().to_dict() or {}) if assignee else {}
            base.pop("reservation", None)
            base["plan_version"] = base.get("plan_version", 0) + 1
            base["assignment_status"] = "pending" if assignee else None
            base["assigned_warrior_uid"] = assignee
            base["tag"] = player.get("username") or assignee
            if not battle:
                ready = war.get("preparation_ready", {})
                if clan in ready:
                    ready[clan] = [member for member in ready[clan] if member not in (previous, assignee)]
        if not battle:
            return

        changes = []
        if "battle_order" in payload.model_fields_set and base.get("battle_order") != payload.battle_order:
            base["battle_order"] = payload.battle_order
            changes.append(payload.battle_order or "Order cleared")
        if previous != assignee:
            if previous:
                changes.append(f"{old_name or previous} released")
            if assignee:
                changes.append(f"{base['tag']} assigned")
        elif assignee and changes:
            changes.append(f"Assigned to {base['tag']}")
        if changes:
            side = "b" if clan == war["clan_a_id"] else "a"
            return assignee, clan, {
                "type": "event", "id": uuid.uuid4().hex, "ts": time.time(),
                "target": f"{side}-{payload.slot_position}",
                "affected": list(dict.fromkeys(member for member in (previous, assignee) if member)),
                "text": f"Base {payload.slot_position} · " + " · ".join(changes),
            }

        return assignee, clan, None

    result = _update_war_tactics(war_id, uid, assign)
    assignee, clan, message = result or (payload.assigned_to, None, None)
    if message:
        await clan_chat.push_event(f"{war_id}:{clan}", message)
    return {"war_id": war_id, "slot_position": payload.slot_position,
            "assigned_to": assignee, "success": True}


@router.put("/{war_id}/readiness")
async def update_war_readiness(
    war_id: str, payload: WarReadinessRequest, current_user: dict = Depends(get_current_user),
):
    uid = current_user["uid"]

    def confirm(war, clan, _role, _members, _db):
        if war_id == "demo_war":
            raise HTTPException(409, "Readiness is available in clan wars")
        _require_preparation(war)
        if payload.ready and not any(
            base.get("assigned_warrior_uid") == uid and base["assigned_to_clan"] != clan
            for base in war["problems"]
        ):
            raise HTTPException(409, "Get an attack assignment before marking yourself ready")
        by_clan = war.setdefault("preparation_ready", {})
        ready = set(by_clan.get(clan, []))
        if payload.ready:
            ready.add(uid)
        else:
            ready.discard(uid)
        by_clan[clan] = sorted(ready)
        return {"ready": payload.ready}

    return _update_war_tactics(war_id, uid, confirm)


# ── Live War SSE Stream (Phase 7) ───────────────────────


@router.get("/{war_id}/broadcast")
async def public_broadcast(war_id: str):
    """Always use the public projection, even for authenticated and demo viewers."""
    view = _read_war(war_id)
    return view.model_copy(update={
        "spells": [spell for spell in view.spells if spell.spell_type != "recon"],
    }).model_dump(include={
        "war_id": True, "status": True, "war_size": True,
        "clan_a_id": True, "clan_b_id": True, "clan_a_name": True, "clan_b_name": True,
        "clan_a_stars": True, "clan_b_stars": True, "clan_a_destruction": True, "clan_b_destruction": True,
        "server_now": True, "battle_start": True, "battle_end": True, "preparation_end": True, "winner_clan_id": True,
        "problems": {"__all__": {"assigned_to_clan", "slot_position", "title", "difficulty"}},
        "spell_version": True,
        "spells": {"__all__": {"spell_id", "spell_type", "cast_by_clan", "target_slot", "created_at", "effect_summary"}},
        "attacks": {"__all__": {"attacker_uid", "attacker_name", "attacker_clan_id", "problem_id", "target_position",
                                "stars_earned", "destruction_pct", "time_taken_ms", "war_stars_added",
                                "submission_id", "submitted_at"}},
        "active_attacks": True, "contributions": True, "clan_ratings": True,
    })


@router.get("/{war_id}/events")
async def stream_war_events(war_id: str):
    """Server-Sent Events (SSE) endpoint: streams live battle events in real-time."""
    queue: asyncio.Queue = asyncio.Queue()
    _war_event_queues.setdefault(war_id, []).append(queue)

    async def event_generator():
        try:
            yield f"data: {json.dumps({'type': 'connected', 'war_id': war_id})}\n\n"
            while True:
                try:
                    msg = await asyncio.wait_for(queue.get(), timeout=20.0)
                    yield msg
                except asyncio.TimeoutError:
                    yield f"data: {json.dumps({'type': 'heartbeat', 'war_id': war_id})}\n\n"
        finally:
            if war_id in _war_event_queues and queue in _war_event_queues[war_id]:
                _war_event_queues[war_id].remove(queue)

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


# ── Defense Traps (Custom Edge Cases) ──────────────────


@router.post("/{war_id}/defense-traps", response_model=DefenseTrap)
async def add_defense_trap(
    war_id: str, payload: DefenseTrapCreate, current_user: dict = Depends(get_current_user),
):
    if not payload.trap_name.strip():
        raise HTTPException(422, "Give the trap a name")
    trap = DefenseTrap(
        trap_id=f"trap_{uuid.uuid4().hex[:8]}",
        trap_name=payload.trap_name.strip(),
        input=payload.input,
        expected_output=payload.expected_output,
        slot_position=payload.slot_position,
        created_by=current_user["uid"],
    )

    def add(war, clan, role, _members, _db):
        _require_preparation(war)
        _require_officer(role)
        base = _tactical_base(war, clan, payload.slot_position)
        traps = base.setdefault("defense_traps", [])
        if len(traps) >= TRAP_CAPACITY:
            raise HTTPException(409, "This base has reached its defense trap capacity")
        if any(existing["input"] == trap.input for existing in traps):
            raise HTTPException(409, "A trap already uses this input")
        traps.append(trap.model_dump())

    _update_war_tactics(war_id, current_user["uid"], add)
    return trap


@router.delete("/{war_id}/defense-traps/{slot_position}/{trap_id}")
async def remove_defense_trap(
    war_id: str, slot_position: int, trap_id: str, current_user: dict = Depends(get_current_user),
):
    def remove(war, clan, role, _members, _db):
        _require_preparation(war)
        _require_officer(role)
        base = _tactical_base(war, clan, slot_position)
        traps = base.get("defense_traps", [])
        remaining = [trap for trap in traps if trap["trap_id"] != trap_id]
        if len(remaining) == len(traps):
            raise HTTPException(404, "Trap not found on this allied base")
        base["defense_traps"] = remaining

    _update_war_tactics(war_id, current_user["uid"], remove)
    return {"removed": trap_id}


# ── Clan Castle Tactical Spells (Phase 4: 5 Spells) ─────


@router.put("/{war_id}/specialization")
def choose_specialization(war_id: str, payload: SpecializationRequest, user: dict = Depends(get_current_user)):
    if payload.role not in SPECIALIZATIONS:
        raise HTTPException(422, "Unknown warrior specialization")
    uid = user["uid"]
    db = get_db()
    ref = db.collection("wars").document(war_id)

    def choose(read, save):
        war = read(ref).to_dict()
        if not war:
            raise HTTPException(404, "War not found")
        clan, _, _ = _war_membership(war, uid, db, read)
        if not clan:
            raise HTTPException(403, "Only participating warriors can select a specialization")
        if not supports_specializations(war):
            raise HTTPException(409, "Specializations are unavailable for this war")
        war, _ = war_engine.update_war_lifecycle(war)
        if war["status"] != WarStatus.PREPARATION:
            raise HTTPException(409, "Specializations lock when Battle Day begins")
        choices = war.get("warrior_roles", {})
        current = choices.get(uid, "neutral")
        if current != payload.role:
            if current != payload.previous:
                raise HTTPException(409, "Your specialization changed. Review your current role.")
            save(ref, {"warrior_roles": {**choices, uid: payload.role}})
        return {"role": payload.role}

    return run_atomic(db, choose)


@router.post("/{war_id}/spells", response_model=WarSpell)
async def cast_war_spell(
    war_id: str,
    payload: CastSpellRequest,
    current_user: dict = Depends(get_current_user),
):
    """Commit a single cast with authorization and budget checked in the same transaction."""
    spell_type = payload.spell_type.lower().strip()
    target_slot = payload.target_slot
    effects = {
        "time_warp": ("Execution time limit extended by 500 ms.", {"extra_time_ms": 500}),
        "defensive_wall": ("Attackers need 60% of tests for the first star.", {"required_star_pct": 0.60}),
        "rage": ("Third-star time threshold increased by 25%.", {"speed_boost_pct": 25}),
        "freeze": ("One defending trap is neutralized.", {"traps_neutralized": 1}),
    }
    if spell_type != "recon" and spell_type not in effects:
        raise HTTPException(400, "Unknown spell")

    ensure_seeded_wars()
    db = get_db()
    ref = db.collection("wars").document(war_id)

    def cast(read, save):
        war = read(ref).to_dict()
        if not war:
            raise HTTPException(404, "War not found")
        clan, role, _ = _war_membership(war, current_user["uid"], db, read)
        if not clan:
            raise HTTPException(403, "Only participating clan members can cast spells")
        war, _ = war_engine.update_war_lifecycle(war)
        if war["status"] not in (WarStatus.PREPARATION, WarStatus.BATTLE):
            raise HTTPException(409, "This war is no longer accepting spells")
        if spell_type == "defensive_wall":
            _require_officer(role)
        spells = war.setdefault("spells", [])
        base = _tactical_base(war, clan, target_slot, enemy=spell_type != "defensive_wall")
        existing = next((spell for spell in spells if spell["cast_by_clan"] == clan
                         and spell["spell_type"] == spell_type and spell["target_slot"] == target_slot), None)
        if existing:
            return WarSpell(**existing), False
        now = time.time()
        cost = check_cast(war, clan, spell_type, payload.revision, now, uid=current_user["uid"])
        if spell_type == "recon":
            trap = next(iter(base.get("defense_traps", [])), None)
            summary = "Recon revealed one defense trap." if trap else "Recon found no traps at the time of the scan."
            data = {field: trap[field] for field in ("trap_name", "input", "expected_output")} if trap else None
        else:
            summary, data = effects[spell_type]
            if war.get("spell_version"):
                attacker = (war["clan_b_id"] if clan == war["clan_a_id"] else war["clan_a_id"]) if spell_type == "defensive_wall" else clan
                summary = describe(resolve_effects(war, attacker, target_slot, spell_type))

        spell = WarSpell(
            spell_id=f"spell_{uuid.uuid4().hex[:8]}",
            spell_type=spell_type, cast_by_clan=clan, target_slot=target_slot,
            effect_summary=summary, revealed_data=data, created_at=datetime.fromtimestamp(now, timezone.utc),
        )
        entry = spell.model_dump()
        if supports_specializations(war):
            entry["mana_paid"] = cost
            if cost < BALANCE[war["spell_version"]]["spells"][spell_type]["cost"]:
                entry["perk_user"] = current_user["uid"]
        spells.append(entry)
        save(ref, {"spells": spells})
        return spell, True

    result, created = run_atomic(db, cast)
    if created and spell_type != "recon":
        await publish_war_event(war_id, {"type": "spell_cast", "spell_type": spell_type,
                                  "target_slot": target_slot, "timestamp": time.time()})
    return result


PING_ACTIONS = ("Attack here", "Need help", "Avoid", "Use spell")
PING_LIFETIME_MS = 15_000
PING_COOLDOWN_MS = 3_000


def _with_remaining_time(message):
    # History keeps the original timestamp. A reconnect must not restart a marker.
    if message.get("type") != "ping":
        return message
    remaining = message["ts"] + PING_LIFETIME_MS - int(time.time() * 1000)
    return {**message, "remaining_ms": max(0, min(PING_LIFETIME_MS, remaining))}


def _clan_ping(db, war_id, clan, uid, data):
    def record(read, save):
        war = read(db.collection("wars").document(war_id)).to_dict()
        profile = read(db.collection("users").document(uid)).to_dict() or {}
        members = (read(db.collection("clans").document(clan)).to_dict() or {}).get("member_uids", [])
        if not war or clan not in (war["clan_a_id"], war["clan_b_id"]) or profile.get("clan_id") != clan or uid not in members:
            raise HTTPException(403, "Clan membership changed")
        war, _ = war_engine.update_war_lifecycle(war)
        if war["status"] != WarStatus.BATTLE:
            return {"type": "ping_error", "text": "Pings are only available on Battle Day."}, []
        target = data.get("target")
        targets = {f"{side}-{base['slot_position']}" for side in ("a", "b")
                   for base in war["problems"] if base["assigned_to_clan"] == war[f"clan_{side}_id"]}
        if data.get("action") not in PING_ACTIONS or not isinstance(target, str) or target not in targets:
            return {"type": "ping_error", "text": "Choose a valid base and ping."}, []

        # Keep rate limiting atomic across tabs without writing to the war or its public projections.
        ref = db.collection("ping_cooldowns").document(uid)
        previous = read(ref).to_dict() or {}
        now = int(time.time() * 1000)
        retry = previous.get("ts", 0) + PING_COOLDOWN_MS - now
        if retry > 0:
            return {"type": "ping_error", "text": "Ping cooling down.", "retry_ms": retry}, []
        save(ref, {"ts": now})
        return {
            "type": "ping", "id": uuid.uuid4().hex, "ts": now, "uid": uid,
            "sender": profile.get("username") or "Warrior", "target": target, "text": data["action"],
        }, members

    return run_atomic(db, record)


@router.websocket("/{war_id}/clan-comms")
async def clan_comms(war_id: str, websocket: WebSocket):
    """Authenticate before joining a clan-only channel within the war."""
    await websocket.accept()
    room = None
    try:
        auth = await asyncio.wait_for(websocket.receive_json(), timeout=8)
        token = auth.get("token") if isinstance(auth, dict) else None
        if not isinstance(token, str) or not token:
            await websocket.close(code=1008)
            return
        user = await get_current_user(HTTPAuthorizationCredentials(scheme="Bearer", credentials=token))
        db = get_db()
        war = db.collection("wars").document(war_id).get().to_dict()
        clan, _, _ = _war_membership(war, user["uid"], db) if war and war_id != "demo_war" else (None, None, [])
        if not clan:
            await websocket.close(code=1008)
            return

        room = f"{war_id}:{clan}"
        profile = db.collection("users").document(user["uid"]).get().to_dict() or {}
        websocket.state.uid = user["uid"]
        await clan_chat.connect(room, websocket, accept=False)
        await websocket.send_json({"type": "connected"})
        while True:
            data = await websocket.receive_json()
            if isinstance(data, dict) and data.get("type") == "ping":
                message, members = _clan_ping(db, war_id, clan, user["uid"], data)
                if message["type"] == "ping_error":
                    await websocket.send_json(message)
                else:
                    await clan_chat.broadcast(room, message, recipients=members)
                continue
            text = data.get("text") if isinstance(data, dict) else None
            if isinstance(text, str) and text.strip():
                await clan_chat.broadcast(room, {
                    "type": "chat", "id": uuid.uuid4().hex, "sender": profile.get("username") or "Warrior",
                    "uid": user["uid"], "text": text.strip()[:200],
                    "ts": int(time.time() * 1000),
                })
    except (WebSocketDisconnect, asyncio.TimeoutError, HTTPException, ValueError):
        if websocket.application_state.name == "CONNECTED" and websocket.client_state.name == "CONNECTED":
            await websocket.close(code=1008)
    finally:
        if room:
            clan_chat.disconnect(room, websocket)


# ── WebSocket Bidirectional War Chat ───────────────────────────────────

@router.websocket("/{war_id}/ws")
async def war_websocket(war_id: str, websocket: WebSocket):
    """
    Bidirectional WebSocket endpoint for real-time war chat and event push.
    Supports message types: 'chat' (clan tactical comms) and 'war_event' (attack/spell).
    Replays last 50 messages on reconnect.
    """
    await ws_manager.connect(war_id, websocket)
    try:
        await websocket.send_json({
            "type": "connected",
            "war_id": war_id,
            "message": "Connected to war room",
        })
        while True:
            data = await websocket.receive_json()
            msg_type = data.get("type", "chat")
            if msg_type == "chat":
                await ws_manager.broadcast(war_id, {
                    "type": "chat",
                    "sender": data.get("sender", "Warrior"),
                    "clan_id": data.get("clan_id", ""),
                    "text": data.get("text", ""),
                    "ts": data.get("ts", 0),
                })
            elif msg_type == "ping":
                await websocket.send_json({"type": "pong"})
    except WebSocketDisconnect:
        ws_manager.disconnect(war_id, websocket)
    except Exception:
        ws_manager.disconnect(war_id, websocket)
