"""Frostfall pass. Eligibility is computed from server-judged solves in UTC."""
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException

from app.routers.shop import EXCLUSIVES, balance, equipped
from app.utils.auth import get_current_user
from app.utils.firebase_admin import get_db, run_atomic

router = APIRouter()
START = datetime(2026, 12, 1, tzinfo=timezone.utc)
END = datetime(2027, 2, 1, tzinfo=timezone.utc)
COST = 250
TIERS = [(0, "snow", "lynx"), (100, "warden", "halo"),
         (250, "shard", "starfall"), (500, "bear", "sovereign")]


def season_progress(records, now):
    solves, languages, war_solves = set(), set(), set()
    for row in records:
        stamp = row.get("submitted_at")
        if row.get("practice_retry") or row.get("status") != "accepted" or not stamp or not row.get("problem_id"):
            continue
        if isinstance(stamp, str):
            stamp = datetime.fromisoformat(stamp)
        stamp = stamp.astimezone(timezone.utc)
        if not START <= stamp < END or stamp > now:
            continue
        solves.add((stamp.date(), row["problem_id"]))
        if row.get("language"):
            languages.add(row["language"])
        if row.get("war_id"):
            war_solves.add(row["problem_id"])
    problems = {problem for _, problem in solves}
    days = {day for day, _ in solves}
    objectives = [
        ("arrival", "First ascent", "Solve a challenge", len(problems), 1, 50),
        ("range", "Across the ridge", "Solve 3 different challenges", len(problems), 3, 100),
        ("days", "Winter watch", "Solve on 3 different days", len(days), 3, 150),
        ("languages", "Twin peaks", "Solve in 2 languages", len(languages), 2, 100),
        ("war", "Hold the pass", "Solve a clan war challenge", len(war_solves), 1, 100),
    ]
    challenges = [dict(id=key, name=name, detail=detail, current=min(current, goal), goal=goal, xp=xp)
                  for key, name, detail, current, goal, xp in objectives]
    base = len(solves) * 50
    bonus = sum(item["xp"] for item in challenges if item["current"] == item["goal"])
    return dict(xp=base + bonus, base=base, bonus=bonus, challenges=challenges)


def season(uid, action=None, reward=None):
    db = get_db()
    ref = db.collection("progression").document(uid)
    now = datetime.now(timezone.utc)
    rows = db.collection("submissions").where("user_uid", "==", uid).stream()
    progress = season_progress((row.to_dict() for row in rows), now)

    def update(read, save):
        state = read(ref).to_dict() or {}
        active = START <= datetime.now(timezone.utc) < END
        if action and not active:
            raise HTTPException(409, "This season is closed.")
        if action == "premium" and not state.get("frostfall_premium"):
            if balance(state) < COST:
                raise HTTPException(409, "Not enough gold. Claim quest rewards to earn more.")
            changes = dict(frostfall_premium=True, gold_spent=state.get("gold_spent", 0) + COST)
            save(ref, changes)
            state.update(changes)
        premium = bool(state.get("frostfall_premium"))
        owned = set(state.get("owned", []))
        tiers = []
        for number, (threshold, free, paid) in enumerate(TIERS, 1):
            unlocked = progress["xp"] >= threshold
            tier = dict(number=number, threshold=threshold, unlocked=unlocked)
            for track, key in (("free", free), ("premium", paid)):
                eligible = unlocked and (track == "free" or premium)
                if action == "claim" and reward == key:
                    if not eligible:
                        raise HTTPException(403, "This reward is locked.")
                    if key not in owned:
                        owned.add(key)
                        save(ref, {"owned": sorted(owned)})
                tier[track] = dict(**EXCLUSIVES[key], claimed=key in owned,
                                   ready=active and eligible and key not in owned)
            tiers.append(tier)
        if action == "claim" and not any(reward in pair[1:] for pair in TIERS):
            raise HTTPException(404, "Unknown season reward.")
        return dict(**progress, active=active, ends=END, premium=premium, cost=COST,
                    gold=balance(state), tiers=tiers, equipped=equipped(state))

    return run_atomic(db, update) if action else update(lambda doc: doc.get(), None)


@router.get("")
async def get_pass(user: dict = Depends(get_current_user)):
    return season(user["uid"])


@router.post("/premium")
async def activate(user: dict = Depends(get_current_user)):
    return season(user["uid"], "premium")


@router.post("/claim/{reward}")
async def claim(reward: str, user: dict = Depends(get_current_user)):
    return season(user["uid"], "claim", reward)
