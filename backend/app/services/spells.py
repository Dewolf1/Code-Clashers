"""Versioned war spell rules. The committed spell list is the spending ledger."""

from datetime import datetime, timezone
from math import ceil

from fastapi import HTTPException

CURRENT_VERSION = 1
BALANCE = {
    1: {
        "mana": 100,  # per five slots, rounded up
        "spells": {
            "recon": {"cost": 10, "charges": 3, "cooldown": 15, "target": "enemy", "phases": ["preparation", "battle"]},
            "time_warp": {"cost": 20, "charges": 2, "cooldown": 30, "target": "enemy", "phases": ["battle"]},
            "rage": {"cost": 20, "charges": 2, "cooldown": 30, "target": "enemy", "phases": ["battle"]},
            "freeze": {"cost": 25, "charges": 1, "cooldown": 45, "target": "enemy", "phases": ["battle"]},
            "defensive_wall": {"cost": 25, "charges": 2, "cooldown": 45, "target": "ally", "phases": ["preparation", "battle"]},
        },
    },
}


# One personal discount per war. Cost is the only modifier: spell effects,
# officer permissions, shared charges and cooldowns use the normal rules.
SPECIALIZATIONS = {
    "neutral": {"name": "Neutral", "discount": 0, "spells": []},
    "scout": {"name": "Scout", "discount": 5, "spells": ["recon"]},
    "siege_master": {"name": "Siege Master", "discount": 5, "spells": ["time_warp"]},
    "guardian": {"name": "Guardian", "discount": 5, "spells": ["defensive_wall"]},
    "strategist": {"name": "Strategist", "discount": 3, "spells": ["rage", "time_warp", "freeze"]},
    "saboteur": {"name": "Saboteur", "discount": 5, "spells": ["freeze"]},
}


def supports_specializations(war):
    return war.get("specialization_version") == 1 and war.get("spell_version") == 1 and war.get("war_id") != "demo_war"


def mana_cost(cast, table):
    return cast.get("mana_paid", table["spells"][cast["spell_type"]]["cost"])


def resolve_effects(war, attacker, slot, preview=None):
    """Compute the effective modifiers at one defending base, independent of cast order."""
    kinds = {s["spell_type"] for s in war.get("spells", []) if s.get("target_slot", 1) == slot
             and (s["cast_by_clan"] != attacker) == (s["spell_type"] == "defensive_wall")}
    if preview:
        kinds.add(preview)
    wall = "defensive_wall" in kinds
    counter = wall and war.get("spell_version") == 1
    return {
        "time_bonus": 500 if "time_warp" in kinds else 0,
        "rage": "rage" in kinds,
        "minimum": 0.60 if wall else 0.50,
        "skip_trap": "freeze" in kinds and not counter,
        "blocked": "freeze" in kinds and counter,
    }


def describe(effects):
    parts = []
    if effects["time_bonus"]:
        parts.append("+500 ms time limit")
    if effects["rage"]:
        parts.append("3★ within 50% of the extended limit" if effects["time_bonus"] else "3★ within 50% of the limit")
    if effects["minimum"] == 0.60:
        parts.append("60% required for 1★" if effects["blocked"] else "60% required for 1★ · Blocks Freeze")
    if effects["blocked"]:
        parts.append("Defensive Wall blocks Freeze")
    elif effects["skip_trap"]:
        parts.append("First trap bypassed unless fortified")
    return " · ".join(parts)


def _timestamp(value):
    if isinstance(value, str):
        value = datetime.fromisoformat(value)
    return value.replace(tzinfo=value.tzinfo or timezone.utc).timestamp() if value else 0


def arsenal(war, clan, now, *, previews=False, uid=None):
    version = war.get("spell_version")
    if not version:
        return None
    table = BALANCE[version]
    units = ceil(war["war_size"] / 5)
    capacity = table["mana"] * units
    mana = capacity
    own = [s for s in war.get("spells", []) if s["cast_by_clan"] == clan]
    visible = [s for s in war.get("spells", []) if s["cast_by_clan"] == clan or s["spell_type"] != "recon"]
    revision = f"{version}:{war['status']}:{len(visible)}:{visible[-1]['spell_id'] if visible else ''}"
    personal = None
    if uid and supports_specializations(war):
        role = war.get("warrior_roles", {}).get(uid, "neutral")
        spent = any(s.get("perk_user") == uid for s in own)
        personal = {"role": role, "used": spent, "options": SPECIALIZATIONS}
        revision += f":{role}:{int(spent)}"
    rules = {}
    for kind, rule in table["spells"].items():
        casts = [s for s in own if s["spell_type"] == kind]
        mana -= sum(mana_cost(cast, table) for cast in casts)
        ready = _timestamp(casts[-1].get("created_at")) + rule["cooldown"] if casts else 0
        entry = {**rule, "charges": rule["charges"] * units - len(casts), "ready_at": ready}
        if personal:
            entry["base_cost"] = rule["cost"]
            perk = SPECIALIZATIONS[personal["role"]]
            if not personal["used"] and kind in perk["spells"]:
                entry["cost"] = max(0, rule["cost"] - perk["discount"])
        if previews and kind != "recon":
            rival = war["clan_b_id"] if clan == war["clan_a_id"] else war["clan_a_id"]
            attacker = rival if rule["target"] == "ally" else clan
            entry["effects"] = {str(slot): describe(resolve_effects(war, attacker, slot, kind))
                                for slot in range(1, war["war_size"] + 1)}
        rules[kind] = entry
    state = {"version": version, "revision": revision, "mana": mana, "capacity": capacity,
             "server_time": now, "rules": rules}
    if personal:
        state["specialization"] = personal
    return state


def check_cast(war, clan, kind, revision, now, uid=None):
    state = arsenal(war, clan, now, uid=uid)
    if state is None:  # Unversioned wars retain the old unlimited economy.
        return
    rule = state["rules"][kind]
    if revision is not None and revision != state["revision"]:
        raise HTTPException(409, "Spells changed. Review the updated target and mana.")
    if war["status"] not in rule["phases"]:
        raise HTTPException(409, "This spell unlocks on Battle Day.")
    if rule["charges"] <= 0:
        raise HTTPException(409, "No charges left for this spell.")
    if rule["ready_at"] > now:
        raise HTTPException(409, f"Spell cooling down. Retry in {ceil(rule['ready_at'] - now)}s.")
    if state["mana"] < rule["cost"]:
        raise HTTPException(409, "Not enough clan mana.")
    return rule["cost"]
