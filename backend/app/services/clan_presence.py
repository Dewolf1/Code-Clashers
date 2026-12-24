"""Short-lived private activity, independent of public attack sessions."""

import time

from fastapi import HTTPException

from app.models.schemas import WarStatus
from app.services.war_engine import war_engine
from app.utils.firebase_admin import run_atomic

EXPIRE_SECONDS = 30
IDLE_SECONDS = 90
PRIORITY = {"idle": 0, "online": 1, "scouting": 2, "coding": 3}


def summarize(sessions, now):
    """Collapse tabs by activity, then most recent interaction, without exposing session IDs."""
    best = {}
    for item in sessions:
        status = item["activity"] if now - item["active_at"] < IDLE_SECONDS else "idle"
        rank = (PRIORITY[status], item["active_at"], item["started_at"])
        uid = item["uid"]
        if uid in best and best[uid][0] >= rank:
            continue
        row = {"uid": uid, "status": status, "expires_at": item["seen_at"] + EXPIRE_SECONDS}
        if status != "idle":
            row["idle_at"] = item["active_at"] + IDLE_SECONDS
        if status in ("scouting", "coding"):
            row["target"] = item["target"]
        if status == "coding":
            row["started_at"] = item["started_at"]
        best[uid] = rank, row
    return [row for _, row in best.values()]


def heartbeat(db, war_id, uid, payload):
    def update(read, save):
        war = read(db.collection("wars").document(war_id)).to_dict()
        profile = read(db.collection("users").document(uid)).to_dict() or {}
        clan = profile.get("clan_id")
        if not war or war_id == "demo_war" or not clan or clan not in (war["clan_a_id"], war["clan_b_id"]):
            raise HTTPException(403, "Participating clan required")
        members = (read(db.collection("clans").document(clan)).to_dict() or {}).get("member_uids", [])
        if uid not in members:
            raise HTTPException(403, "Clan membership required")
        war, _ = war_engine.update_war_lifecycle(war)
        phase = war["status"]
        if phase not in (WarStatus.PREPARATION, WarStatus.BATTLE):
            raise HTTPException(409, "War is not active")
        if payload.activity in ("scouting", "coding"):
            if not payload.target:
                raise HTTPException(422, "Target required")
            side, slot = payload.target.split("-")
            team = war[f"clan_{side}_id"]
            if not any(base["assigned_to_clan"] == team and base["slot_position"] == int(slot)
                       for base in war["problems"]):
                raise HTTPException(422, "Unknown base")
            if payload.activity == "coding" and (phase != WarStatus.BATTLE or team == clan):
                raise HTTPException(409, "Coding requires an enemy battle target")

        # Separate collection keeps heartbeats out of war snapshots, streams and archives.
        side = "a" if clan == war["clan_a_id"] else "b"
        ref = db.collection("clan_presence").document(f"{war_id}_{side}")
        now = time.time()
        sessions = []
        previous = None
        for item in (read(ref).to_dict() or {}).get("sessions", []):
            if item["uid"] not in members or item["phase"] != phase or now - item["seen_at"] >= EXPIRE_SECONDS:
                continue
            if item["uid"] == uid and item["session"] == payload.session:
                previous = item
            else:
                sessions.append(item)
        if payload.activity != "leave":
            target = payload.target if payload.activity != "online" else None
            changed = not previous or previous["activity"] != payload.activity or previous["target"] != target
            sessions.append({
                "uid": uid, "session": payload.session, "phase": phase, "seen_at": now,
                "activity": payload.activity, "target": target,
                "active_at": now if changed or payload.interacted else previous["active_at"],
                "started_at": now if changed else previous["started_at"],
            })
        save(ref, {"sessions": sessions})
        return {"server_time": now, "members": summarize(sessions, now)}

    return run_atomic(db, update)
