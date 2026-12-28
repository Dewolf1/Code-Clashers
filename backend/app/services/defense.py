"""Private, per-clan post-war defense statistics."""
from collections import Counter
from math import ceil
from app.services.spells import BALANCE
from app.models.schemas import SubmissionStatus


def trap_outcomes(bypassed, armed, offset, results):
    by_index = {r.test_case_index: r for r in results}
    outcomes = {}
    for trap in bypassed:
        outcomes[trap["trap_id"]] = "bypassed"
    for i, trap in enumerate(armed, offset):
        result = by_index.get(i)
        if result is None or result.verdict == SubmissionStatus.COMPILATION_ERROR:
            outcome = "unexecuted"
        else:
            outcome = "passed" if result.passed else "failed"
        outcomes[trap["trap_id"]] = outcome
    return outcomes


def defense_review(war, clan):
    rows = []
    slots = {}
    for base in war["problems"]:
        if base["assigned_to_clan"] != clan:
            continue
        slot = base["slot_position"]
        for trap in base.get("defense_traps", []):
            row = {"slot": slot, "name": trap["trap_name"], "author": trap.get("created_by"),
                   "passed": 0, "failed": 0, "bypassed": 0, "unexecuted": 0}
            slots[slot, trap["trap_id"]] = row
            rows.append(row)
    seen = set()
    missing = 0
    credited = Counter()
    for hit in war.get("attacks", []):
        if hit["attacker_clan_id"] == clan:
            continue
        key = hit.get("submission_id")
        if key and key in seen:
            continue
        seen.add(key)
        if "trap_outcomes" not in hit:
            missing += 1
            continue
        authors = set()
        for trap_id, outcome in hit["trap_outcomes"].items():
            row = slots.get((hit["target_position"], trap_id))
            if row and outcome in ("passed", "failed", "bypassed", "unexecuted"):
                row[outcome] += 1
                if outcome == "failed" and row["author"]:
                    authors.add(row["author"])
        credited.update(authors)
    best = max(credited.values(), default=0)
    return {"traps": rows, "missing": missing, "stops": best,
            "winners": sorted(uid for uid in credited if credited[uid] == best)}


def spell_review(war, clan):
    """Summarize the clan's spending and the actual modifiers used by the judge."""
    table = BALANCE.get(war.get("spell_version"))
    casts = [cast for cast in war.get("spells", []) if cast.get("cast_by_clan") == clan]
    cost = None
    if table and all(cast["spell_type"] in table["spells"] for cast in casts):
        cost = sum(table["spells"][cast["spell_type"]]["cost"] for cast in casts)
    groups = {}
    seen = set()
    missing = 0
    for hit in war.get("attacks", []):
        key = hit.get("submission_id")
        if key and key in seen:
            continue
        seen.add(key)
        if "active_modifiers" not in hit:
            missing += 1
            continue
        incoming = hit["attacker_clan_id"] != clan
        for kind in hit["active_modifiers"]:
            if incoming != (kind == "defensive_wall"):
                continue
            row = groups.setdefault(kind, {"attempts": 0, "stars": 0})
            row["attempts"] += 1
            row["stars"] += hit["stars_earned"]
    return {"clan_id": clan, "mana_spent": cost,
            "capacity": table["mana"] * ceil(war["war_size"] / 5) if table else None,
            "outcomes": groups, "missing": missing}
