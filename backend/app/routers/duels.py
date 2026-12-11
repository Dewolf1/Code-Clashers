"""Authenticated head-to-head matches. Only the submission judge can score a solve."""
from copy import deepcopy
from datetime import datetime, timedelta, timezone
from secrets import choice
from typing import Literal
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from app.routers.problems import INITIAL_PROBLEMS
from app.routers.social import inbox, player, signal, snapshot
from app.utils.auth import get_current_user
from app.utils.firebase_admin import get_db, run_atomic
from app.utils.rate_limiter import RateLimiter

router = APIRouter()
invites = RateLimiter(8, 60)
LENGTH = {"easy": 5, "medium": 10, "hard": 15}
GOLD = 75
CAP = 3


class Action(BaseModel):
    kind: Literal["queue", "invite", "accept", "decline", "cancel", "forfeit", "dismiss"]
    difficulty: Literal["easy", "medium", "hard"] = "easy"
    peer: str = Field(default="", max_length=128)
    id: str = Field(default="", max_length=64)


def seat(db, uid):
    return db.collection("duel_players").document(uid)


def get_state(read, ref, now):
    state = deepcopy(read(ref).to_dict() or {})
    if state.get("ticket") and state["ticket"]["expires"] <= now.isoformat():
        state["ticket"] = None
    state["incoming"] = [t for t in state.get("incoming", []) if t["expires"] > now.isoformat()]
    return state


def finish(game, reason, now, winner=None):
    game.update(status="ended", reason=reason, winner=winner, finished=now.isoformat())


def award(db, read, save, game, now):
    uid = game.get("winner")
    if not uid or not next(row for row in game["players"] if row["uid"] == uid)["best"]:
        return
    ref = db.collection("progression").document(uid)
    wallet = read(ref).to_dict() or {}
    day = now.date().isoformat()
    count = wallet.get("duel_wins_today", 0) if wallet.get("duel_day") == day else 0
    if count < CAP:
        game["reward"] = GOLD
        save(ref, dict(duel_day=day, duel_wins_today=count + 1,
                       duel_gold=wallet.get("duel_gold", 0) + GOLD))


def check_game(game, uid, problem):
    if not game or uid not in [p["uid"] for p in game["players"]]:
        raise HTTPException(403, "This duel is private")
    if game["problem_id"] != problem:
        raise HTTPException(409, "This challenge does not belong to the duel")
    if game["status"] != "live" or datetime.now(timezone.utc).isoformat() >= game["ends"]:
        raise HTTPException(409, "The duel has ended")


def record_duel(db, read, save, uid, payload, passed, accepted, submission_id):
    ref = db.collection("duels").document(payload.duel_id)
    game = deepcopy(read(ref).to_dict())
    check_game(game, uid, payload.problem_id)
    now = datetime.now(timezone.utc)
    row = next(p for p in game["players"] if p["uid"] == uid)
    row.update(attempts=row["attempts"] + 1, best=max(passed, row["best"]), last=now.isoformat(),
               submission=submission_id)
    if accepted:
        finish(game, "solved", now, uid)
        award(db, read, save, game, now)
    save(ref, game)
    return [p["uid"] for p in game["players"]]


def match(db, read, save, first, second, difficulty, now, mode):
    task = choice([p for p in INITIAL_PROBLEMS if p["difficulty"] == difficulty])
    game_id = "duel_" + uuid4().hex[:16]
    players = []
    for uid in (first, second):
        profile = read(db.collection("users").document(uid)).to_dict() or {}
        players.append(dict(uid=uid, name=profile.get("username") or "Player", best=0, attempts=0))
        ref = seat(db, uid)
        for offer in get_state(read, ref, now)["incoming"]:
            if offer["sender"] not in (first, second):
                sender = seat(db, offer["sender"])
                if get_state(read, sender, now).get("ticket") == offer:
                    save(sender, {"ticket": None})
        save(ref, {"game": game_id, "ticket": None, "incoming": []})
    save(db.collection("duels").document(game_id), dict(
        id=game_id, mode=mode, status="live", players=players, difficulty=difficulty,
        problem_id=task["problem_id"], title=task["title"], total=len(task["test_cases"]),
        started=now.isoformat(), ends=(now+timedelta(minutes=LENGTH[difficulty])).isoformat(), reward=0))


def state_for(db, uid):
    now = datetime.now(timezone.utc)
    state = get_state(lambda ref: ref.get(), seat(db, uid), now)
    ticket = state.get("ticket")
    game = None
    if state.get("game"):
        ref = db.collection("duels").document(state["game"])
        game = ref.get().to_dict()
        if game["status"] == "live" and game["ends"] <= now.isoformat():
            def expire(read, save):
                current = read(ref).to_dict()
                if current["status"] == "live":
                    a, b = current["players"]
                    winner = max((a,b), key=lambda p: p["best"]) if a["best"] != b["best"] else None
                    finish(current, "timeout", now, winner["uid"] if winner else None)
                    award(db, read, save, current, now)
                    save(ref, current)
                return current
            game = run_atomic(db, expire)
            signal(*(p["uid"] for p in game["players"]))
        game = deepcopy(game)
        for row in game["players"]:
            if row["uid"] != uid:
                row.pop("submission", None)
            info = player(db, row["uid"])
            if info:
                row.update(outfit=info["outfit"], online=info["online"])
    return dict(game=game, ticket=ticket, incoming=state["incoming"], uid=uid, prize=GOLD, cap=CAP)


@router.get("")
async def status(user: dict = Depends(get_current_user)):
    return state_for(get_db(), user["uid"])


@router.post("")
async def act(body: Action, user: dict = Depends(get_current_user)):
    db, uid = get_db(), user["uid"]
    kind, peer = body.kind, body.peer
    if kind == "invite":
        if not peer or peer == uid or "/" in peer or peer in (".", ".."):
            raise HTTPException(400, "Choose another player")
        if not invites.is_allowed(uid)[0]:
            raise HTTPException(429, "Wait a minute before challenging again.")
    if kind == "forfeit":
        state_for(db, uid)

    def apply(read, save):
        now = datetime.now(timezone.utc)
        mine = seat(db, uid)
        state = get_state(read, mine, now)
        ticket = state.get("ticket")
        if kind in ("forfeit", "dismiss"):
            if not state.get("game") or state["game"] != body.id:
                raise HTTPException(409, "Match changed")
            ref = db.collection("duels").document(body.id)
            game = read(ref).to_dict()
            other = next(p["uid"] for p in game["players"] if p["uid"] != uid)
            if kind == "dismiss" and game["status"] == "ended":
                save(mine, {"game": None})
            elif kind == "forfeit" and game["status"] == "live" and game["ends"] > now.isoformat():
                finish(game, "forfeit", now, other)
                save(ref, game)
            else:
                raise HTTPException(409, "Refresh the match result")
            return other
        if state.get("game"):
            raise HTTPException(409, "Finish your current duel first")
        if kind == "cancel":
            if not ticket or ticket["id"] != body.id:
                raise HTTPException(409, "Search or challenge has already ended")
            save(mine, {"ticket": None})
            if ticket.get("peer"):
                target = seat(db, ticket["peer"])
                incoming = get_state(read, target, now)["incoming"]
                save(target, {"incoming": [t for t in incoming if t["id"] != body.id]})
                return ticket["peer"]
            return uid
        if ticket:
            raise HTTPException(409, "Cancel your current search or challenge first")
        if kind in ("accept", "decline"):
            offer = next((t for t in state["incoming"] if t["id"] == body.id), None)
            if not offer:
                raise HTTPException(409, "This challenge has expired")
            sender = offer["sender"]
            target = seat(db, sender)
            current = get_state(read, target, now).get("ticket")
            if not current or current["id"] != body.id or current["peer"] != uid:
                raise HTTPException(409, "This challenge is no longer available")
            social = snapshot(read(inbox(db, uid)))
            for notice in social["notifications"]:
                if notice.get("duel") == body.id:
                    notice["read"] = True
            save(inbox(db, uid), {"notifications":social["notifications"]})
            if kind == "decline":
                save(mine, {"incoming":[t for t in state["incoming"] if t["id"] != body.id]})
                save(target, {"ticket":None})
            else:
                if sender not in social["friends"]:
                    raise HTTPException(403, "You must still be friends")
                match(db, read, save, sender, uid, offer["difficulty"], now, "friend")
            return sender

        offer = dict(id=uuid4().hex, sender=uid, difficulty=body.difficulty,
                     expires=(now+timedelta(minutes=2)).isoformat())
        if kind == "invite":
            social = snapshot(read(inbox(db, peer)))
            if uid not in social["friends"]:
                raise HTTPException(403, "Only friends can be challenged")
            target = seat(db, peer)
            rival = get_state(read, target, now)
            if rival.get("game") or rival.get("ticket"):
                raise HTTPException(409, "That player is already in a duel or searching")
            name = (read(db.collection("users").document(uid)).to_dict() or {}).get("username", "Player")
            offer.update(peer=peer, name=name)
            notice = dict(id=uuid4().hex, duel=offer["id"], kind="duel", sender=uid, name=name,
                          label="challenged you to a duel", at=now.isoformat(), read=False)
            save(inbox(db, peer), {"notifications":[notice, *social["notifications"]][:80]})
            save(target, {"incoming":[offer,*rival["incoming"]]})
            save(mine, {"ticket":offer})
            return peer
        queue = db.collection("duel_queue").document(body.difficulty)
        waiting = (read(queue).to_dict() or {}).get("ticket")
        if waiting and waiting["sender"] != uid and waiting["expires"] > now.isoformat():
            rival = get_state(read, seat(db, waiting["sender"]), now)
            if rival.get("ticket") == waiting and not rival.get("game"):
                match(db, read, save, waiting["sender"], uid, body.difficulty, now, "open")
                save(queue, {"ticket":None})
                return waiting["sender"]
        save(queue, {"ticket":offer})
        save(mine, {"ticket":offer})
        return uid

    changed = run_atomic(db, apply)
    signal(uid, changed)
    return state_for(db, uid)
