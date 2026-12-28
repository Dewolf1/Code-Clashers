"""Clan honors are earned per completed war, independent of the current roster."""
from datetime import datetime, timezone

from app.services.war_engine import war_engine

XP = {"win": 100, "draw": 75, "loss": 50}
TROPHIES = {"win": 3, "draw": 1, "loss": 0}
LEVEL_STEP = 250


def utc_stamp(value):
    try:
        stamp = value if isinstance(value, datetime) else datetime.fromisoformat(value)
        return stamp.replace(tzinfo=stamp.tzinfo or timezone.utc).astimezone(timezone.utc)
    except (ValueError, TypeError):
        return None


def season_of(stamp):
    if not stamp:
        return "Undated"
    # Two-month UTC campaigns. Frostfall starts December 1 and ends February 1.
    month = stamp.month if stamp.month % 2 == 0 else stamp.month - 1
    return f"{stamp.year if month else stamp.year - 1:04}-{month or 12:02}"


def war_honors(war, clan):
    rival = "b" if clan == war["clan_a_id"] else "a"
    side = "a" if rival == "b" else "b"
    winner = war.get("winner_clan_id")
    outcome = "win" if winner == clan else "loss" if winner else "draw"
    stamp = utc_stamp(war.get("battle_end"))
    attacks = war.get("attacks") or []
    ledger = war.get("contributions")
    if not ledger:
        valid = [a for a in attacks if a.get("attacker_uid") and a.get("attacker_clan_id")]
        ledger = war_engine.war_contributions({**war, "attacks": valid})
    candidates = [r for r in ledger if r.get("clan_id") == clan and (r.get("stars") or 0) > 0]
    top = max((r["stars"] for r in candidates), default=0)
    mvps = sorted(({"uid": r["uid"], "name": r.get("name") or r["uid"], "stars": top}
                   for r in candidates if r["stars"] == top), key=lambda r: (r["name"].casefold(), r["uid"]))
    dated = [(utc_stamp(a.get("submitted_at")), a.get("submission_id") or f"attack-{idx}")
             for idx, a in enumerate(attacks)]
    public_spells = (s for s in war.get("spells", []) if s.get("spell_type") != "recon")
    dated.extend((utc_stamp(s.get("created_at")), s.get("spell_id") or f"spell-{idx}")
                 for idx, s in enumerate(public_spells))
    # Replay sorts stably by timestamp, with spells after attacks at the same instant.
    last = max((entry for entry in reversed(dated) if entry[0]), key=lambda entry: entry[0], default=None)
    return {"war_id": war["war_id"], "opponent": war.get(f"clan_{rival}_name") or war[f"clan_{rival}_id"],
            "ended_at": stamp.isoformat() if stamp else None, "season": season_of(stamp),
            "outcome": outcome, "stars": war.get(f"clan_{side}_stars"), "enemy_stars": war.get(f"clan_{rival}_stars"),
            "mvps": mvps, "xp": XP[outcome], "trophies": TROPHIES[outcome], "replay": last[1] if last else None}


def hall_records(db, clan):
    records = {}
    for side in ("a", "b"):
        for doc in db.collection("wars").where(f"clan_{side}_id", "==", clan).stream():
            war = doc.to_dict()
            if doc.id == "demo_war" or war.get("war_id") == "demo_war" or war.get("status") != "ended":
                continue
            if not war.get("clan_a_id") or not war.get("clan_b_id"):
                continue
            records[doc.id] = (war.get("hall_awards") or {}).get(clan) or war_honors({**war, "war_id": doc.id}, clan)
    return sorted(records.values(), key=lambda r: (r["ended_at"] or "", r["war_id"]))


def clan_hall(records, equipped):
    xp = sum(row["xp"] for row in records)
    streak = best = 0
    cups = {}
    for row in records:
        if not row["ended_at"]:
            continue
        streak = streak + 1 if row["outcome"] == "win" else 0
        best = max(streak, best)
        if row["season"] != "Undated" and row["outcome"] == "win":
            cups[row["season"]] = cups.get(row["season"], 0) + 1
    level = 1 + xp // LEVEL_STEP
    items = []
    def item(key, name, slot, unlocked, goal):
        items.append(dict(id=key, name=name, slot=slot, unlocked=unlocked, goal=goal))
    item("keep", "Stone Keep", "castle", True, "Starting castle")
    item("citadel", "Gilded Citadel", "castle", level >= 2, "Reach level 2")
    item("standard", "Field Standard", "banner", True, "Starting banner")
    item("aurora", "Aurora Banner", "banner", level >= 3, "Reach level 3")
    item("brazier", "Victory Brazier", "decoration", best >= 3, "Win 3 consecutive dated wars")
    for season in sorted(cups, reverse=True):
        item("cup-" + season, season + " Victory Cup", "trophy", True, f"{cups[season]} campaign wins")
    return {"xp": xp, "level": level, "level_step": LEVEL_STEP, "streak": streak, "best_streak": best,
            "war_trophies": sum(row["trophies"] for row in records),
            "equipped": {"castle": "keep", "banner": "standard", **(equipped or {})},
            "items": items, "records": list(reversed(records))}
