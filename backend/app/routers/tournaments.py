"""Single-elimination cups backed by clan wars or a personal timed coding run."""
from copy import deepcopy
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException

from app.routers.problems import ensure_seeded_problems
from app.routers.shop import balance
from app.routers.wars import _queue_clan, _read_war
from app.services.matchup import matchup_banner
from app.services.war_engine import war_engine
from app.utils.auth import get_current_user
from app.utils.firebase_admin import get_db, run_atomic

router = APIRouter()
CUPS = {
    "sprint": dict(name="Ember Sprint", prize=150, minutes=10),
    "blitz": dict(name="Ironclad Cup", prize=300, minutes=15),
    "crown": dict(name="Crown Championship", prize=600, minutes=60),
}
SOLO_TASKS = [("prob_two_sum", "Two Sum Arena"), ("prob_valid_palindrome", "Palindrome Fortress")]


def cup_ref(db, key, uid):
    if key not in CUPS:
        raise HTTPException(404, "Tournament not found")
    return db.collection("solo_cups" if key == "sprint" else "tournaments").document(
        uid if key == "sprint" else key)


def match(a, b):
    return dict(a=a, b=b, winner=None, status="waiting", scores=[0, 0])


def start_solo(uid, name):
    teams = [dict(id=key, name=label) for key, label in
             [("player", name), ("rook", "Rook"), ("ash", "Ash"), ("vex", "Vex")]]
    other = dict(match("ash", "vex"), winner="ash", status="ended", scores=[1, 0])
    cup = dict(status="live", teams=teams, members=[{"uid": uid, "team": "player"}],
               matches=[match("player", "rook"), other, match(None, "ash")])
    start_task(cup["matches"][0], 0)
    return cup


def start_task(game, index):
    problem, title = SOLO_TASKS[index]
    now = datetime.now(timezone.utc)
    game.update(status="battle", problem=problem, title=title, started=now.isoformat(),
                ends=(now + timedelta(minutes=CUPS["sprint"]["minutes"])).isoformat())


def advance_solo(cup, problem=None):
    if cup.get("status") != "live":
        return False
    first, _, final = cup["matches"]
    game = final if first["winner"] else first
    expired = datetime.now(timezone.utc) >= datetime.fromisoformat(game["ends"])
    if not expired and problem != game["problem"]:
        return False
    winner = game["b"] if expired else "player"
    game.update(status="ended", winner=winner, scores=[0, 1] if expired else [1, 0])
    if game is first:
        final["a"] = winner
        if not expired:
            start_task(final, 1)
            return True
        final.update(status="ended", winner="ash", scores=[0, 1])
    cup.update(status="ended", champion=final["winner"])
    return True


def record_sprint(db, read, save, uid, problem):
    ref = cup_ref(db, "sprint", uid)
    cup = deepcopy(read(ref).to_dict())
    if cup and advance_solo(cup, problem):
        save(ref, cup)


def launch(db, read, save, key, cup, game, pool):
    teams = {team["id"]: dict(clan_id=team["id"], name=team["name"]) for team in cup["teams"]}
    war = war_engine.create_war_instance(teams[game["a"]], teams[game["b"]], 3, pool)
    war["matchup"] = {side: matchup_banner(db, read, read(db.collection("clans").document(game[side])).to_dict() or {})
                      for side in ("a", "b")}
    prep = datetime.now(timezone.utc) + timedelta(minutes=2)
    end = prep + timedelta(minutes=CUPS[key]["minutes"])
    war.update(tournament_id=key, preparation_end=prep.isoformat(), battle_start=prep.isoformat(),
               battle_end=end.isoformat())
    save(db.collection("wars").document(war["war_id"]), war)
    for side in ("a", "b"):
        save(db.collection("clans").document(game[side]), {"current_war_id": war["war_id"]})
    game.update(war_id=war["war_id"], status="preparation", ends=prep.isoformat())


def pool_for_wars(db):
    ensure_seeded_problems()
    pool = [doc.to_dict() for doc in db.collection("problems").stream()]
    return [{field: p[field] for field in ("problem_id", "title", "difficulty")}
            for p in pool if not p.get("practice_only")][:3] * 2


def refresh(db, key, uid):
    ref = cup_ref(db, key, uid)
    current = ref.get().to_dict() or dict(status="open", teams=[], matches=[], members=[])
    if current["status"] != "live":
        return current
    if key == "sprint":
        def expire(read, save):
            cup = deepcopy(read(ref).to_dict())
            if advance_solo(cup):
                save(ref, cup)
            return cup
        return run_atomic(db, expire)

    # Use the same lifecycle and exactly-once ELO settlement as the War Room.
    ids = [m["war_id"] for m in current["matches"] if m.get("war_id") and not m["winner"]]
    for war_id in ids:
        _read_war(war_id)

    def advance(read, save):
        cup = deepcopy(read(ref).to_dict())
        if cup["status"] != "live":
            return cup
        seeds = [team["id"] for team in cup["teams"]]
        for game in cup["matches"]:
            if game.get("war_id") not in ids or game["winner"]:
                continue
            war = read(db.collection("wars").document(game["war_id"])).to_dict()
            game.update(status=war["status"], scores=[war["clan_a_stars"], war["clan_b_stars"]],
                        ends=war["preparation_end"] if war["status"] == "preparation" else war["battle_end"])
            if war["status"] == "ended":
                game["winner"] = war["winner_clan_id"] or min((game["a"], game["b"]), key=seeds.index)
                game["tiebreak"] = not war["winner_clan_id"]
        left, right, final = cup["matches"]
        final.update(a=left["winner"], b=right["winner"])
        if final["winner"]:
            cup.update(status="ended", champion=final["winner"])
            for cid in seeds:
                save(db.collection("clans").document(cid), {"tournament_id": None})
        elif final["a"] and final["b"] and not final.get("war_id"):
            launch(db, read, save, key, cup, final, cup["pool"])
        if cup != current:
            save(ref, cup)
        return cup
    return run_atomic(db, advance)


def membership(cup, uid):
    return next((entry["team"] for entry in cup["members"] if entry["uid"] == uid), None)


def overview(db, uid):
    player = db.collection("users").document(uid).get().to_dict() or {}
    state = db.collection("progression").document(uid).get().to_dict() or {}
    events = []
    for key, spec in CUPS.items():
        cup = refresh(db, key, uid)
        mine = membership(cup, uid)
        events.append(dict(**spec, id=key, solo=key == "sprint", mine=mine,
                           claimed=key in state.get("cup_claims", []),
                           **{k: v for k, v in cup.items() if k not in ("members", "pool")}))
    return dict(events=events, clan=player.get("clan_id"), gold=balance(state),
                officer=player.get("clan_role") in ("leader", "elder"))


@router.get("")
async def tournaments(user: dict = Depends(get_current_user)):
    return overview(get_db(), user["uid"])


@router.post("/{key}/{action}")
async def manage(key: str, action: str, user: dict = Depends(get_current_user)):
    db, uid = get_db(), user["uid"]
    ref = cup_ref(db, key, uid)
    if action not in ("join", "leave", "claim"):
        raise HTTPException(404, "Unknown tournament action")
    pool = pool_for_wars(db) if action == "join" and key != "sprint" else []
    if action == "claim":
        refresh(db, key, uid)

    def apply(read, save):
        cup = deepcopy(read(ref).to_dict()) or dict(status="open", teams=[], matches=[], members=[])
        if action == "claim":
            if cup["status"] != "ended" or membership(cup, uid) != cup["champion"]:
                raise HTTPException(403, "Only the winning roster can claim this prize")
            wallet = db.collection("progression").document(uid)
            state = read(wallet).to_dict() or {}
            claimed = state.get("cup_claims", [])
            if key not in claimed:
                save(wallet, dict(cup_claims=[*claimed, key],
                                  cup_gold=state.get("cup_gold", 0) + CUPS[key]["prize"]))
            return
        if cup["status"] != "open":
            raise HTTPException(409, "Registration has closed")
        player = read(db.collection("users").document(uid)).to_dict() or {}
        if key == "sprint":
            if action != "join":
                raise HTTPException(409, "No active entry")
            save(ref, start_solo(uid, player.get("username") or "You"))
            return
        clan_ref, clan = _queue_clan(db, player, read)
        cid = clan["clan_id"]
        if action == "leave":
            if clan.get("tournament_id") != key:
                raise HTTPException(409, "Your clan is not registered")
            cup["teams"] = [team for team in cup["teams"] if team["id"] != cid]
            cup["members"] = [entry for entry in cup["members"] if entry["team"] != cid]
            save(clan_ref, {"tournament_id": None})
        else:
            if clan.get("current_war_id") or clan.get("is_war_searching") or clan.get("tournament_id"):
                raise HTTPException(409, "Your clan is already deployed, queued or registered")
            cup["teams"].append(dict(id=cid, name=clan["name"]))
            cup["members"].extend({"uid": u, "team": cid} for u in clan["member_uids"])
            save(clan_ref, {"tournament_id": key})
            if len(cup["teams"]) == 4:
                a, b, c, d = [team["id"] for team in cup["teams"]]
                cup.update(status="live", pool=pool, matches=[match(a, d), match(b, c), match(None, None)])
                for game in cup["matches"][:2]:
                    launch(db, read, save, key, cup, game, pool)
        save(ref, cup)

    run_atomic(db, apply)
    return overview(db, uid)
