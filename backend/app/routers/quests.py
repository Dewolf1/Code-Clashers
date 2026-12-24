"""Player progression derived from judged submissions. All days use UTC."""
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from app.utils.auth import get_current_user
from app.utils.firebase_admin import get_db, run_atomic

router = APIRouter()
LEVEL_XP = 200


class Claim(BaseModel):
    reward_ids: list[str] = Field(min_length=1, max_length=20)


def board(records, today):
    days = set()
    solved, daily, languages = set(), set(), set()
    war_win = False
    submitted = False
    for record in records:
        stamp = record.get("submitted_at")
        if record.get("practice_retry") or not stamp or not record.get("problem_id"):
            continue
        if isinstance(stamp, str):
            stamp = datetime.fromisoformat(stamp)
        day = stamp.astimezone(timezone.utc).date()
        if day > today:
            continue
        submitted |= day == today
        if record.get("status") != "accepted":
            continue
        days.add(day)
        solved.add(record["problem_id"])
        if record.get("language"):
            languages.add(record["language"])
        war_win |= bool(record.get("war_id"))
        if day == today:
            daily.add(record["problem_id"])

    previous = None
    best = run = 0
    for day in sorted(days):
        run = run + 1 if previous and (day - previous).days == 1 else 1
        best = max(best, run)
        previous = day
    streak = run if previous and (today - previous).days <= 1 else 0
    week = [{"date": today - timedelta(days=i), "active": today - timedelta(days=i) in days}
            for i in range(6, -1, -1)]
    quests = [
        ("deploy", "Enter the arena", "Submit code for judging.", int(submitted), 1, 25),
        ("solve", "Break through", "Solve a challenge today.", len(daily), 1, 75),
        ("double", "Double strike", "Solve two different challenges today.", len(daily), 2, 100),
    ]
    achievements = [
        ("first", "First victory", "Solve your first challenge.", len(solved), 1, 100),
        ("triple", "On fire", "Solve on 3 consecutive days.", best, 3, 150),
        ("polyglot", "Code switcher", "Solve in 2 programming languages.", len(languages), 2, 125),
        ("war", "Clan champion", "Solve a challenge in a clan war.", int(war_win), 1, 150),
        ("five", "Strategist", "Solve 5 different challenges.", len(solved), 5, 200),
        ("week", "Unstoppable", "Solve on 7 consecutive days.", best, 7, 350),
    ]

    def items(rows, prefix=""):
        return [dict(id=prefix + key, icon=key, name=name, description=description,
                     current=min(current, goal), goal=goal, xp=xp)
                for key, name, description, current, goal, xp in rows]

    return dict(day=today, streak=streak, best=best, week=week,
                quests=items(quests, f"{today}."), achievements=items(achievements))


def progression(uid, requested=()):
    db = get_db()
    ref = db.collection("progression").document(uid)
    today = datetime.now(timezone.utc).date()
    records = db.collection("submissions").where("user_uid", "==", uid).stream()
    data = board((doc.to_dict() for doc in records), today)
    rewards = data["quests"] + data["achievements"]

    def apply(read, save):
        if datetime.now(timezone.utc).date() != today:
            raise HTTPException(409, "A new quest day has started. Refresh your rewards.")
        stored = read(ref).to_dict() or {}
        claimed = set(stored.get("claimed", []))
        eligible = {item["id"] for item in rewards if item["current"] == item["goal"]}
        if not set(requested) <= eligible:
            raise HTTPException(409, "Quest expired or incomplete. Refresh your rewards.")
        new = set(requested) - claimed
        gained = sum(item["xp"] for item in rewards if item["id"] in new)
        xp = stored.get("xp", 0) + gained
        claimed.update(new)
        if new:
            # Past daily IDs expire. Keep their XP and discard their claim markers.
            save(ref, {"xp": xp, "claimed": [item["id"] for item in rewards if item["id"] in claimed]})
        for item in rewards:
            item["claimed"] = item["id"] in claimed
        return {**data, "xp": xp, "gained": gained, "awarded": sorted(new), "level": 1 + xp // LEVEL_XP,
                "level_xp": xp % LEVEL_XP, "level_size": LEVEL_XP}

    return run_atomic(db, apply) if requested else apply(lambda ref: ref.get(), None)


@router.get("")
async def get_quests(user: dict = Depends(get_current_user)):
    return progression(user["uid"])


@router.post("/claim")
async def claim_rewards(payload: Claim, user: dict = Depends(get_current_user)):
    return progression(user["uid"], payload.reward_ids)
