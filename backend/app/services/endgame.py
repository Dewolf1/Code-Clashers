"""Read-only Battle Day projections. Only the share endpoint publishes a result."""

from collections import Counter
from hashlib import sha256
from itertools import combinations
import json

from app.models.schemas import PlannedHit
from app.services.war_engine import war_engine


def plan_revision(view, clan):
    # Heartbeat renewals do not change the tactical situation.
    snapshot = view.model_dump(mode="json", exclude={"server_now", "arsenal", "active_attacks", "ready_warriors", "handoffs", "planning_revision"})
    snapshot["presence"] = sorted((a.attacker_uid, a.target_position) for a in view.active_attacks)
    snapshot["clan"] = clan
    return sha256(json.dumps(snapshot, sort_keys=True).encode()).hexdigest()


def compare(scores, side):
    enemy = "b" if side == "a" else "a"
    return (scores[f"clan_{side}_stars"] - scores[f"clan_{enemy}_stars"],
            scores[f"clan_{side}_destruction"] - scores[f"clan_{enemy}_destruction"])


class Endgame:
    def __init__(self, view, clan):
        self.war = view.model_dump()
        self.clan = clan
        self.side = "a" if clan == view.clan_a_id else "b"
        self.enemy = "b" if self.side == "a" else "a"
        self.rival = self.war[f"clan_{self.enemy}_id"]
        self.targets = {b.slot_position: b for b in view.problems if b.assigned_to_clan == self.rival}
        spent = Counter(a.attacker_uid for a in view.attacks)
        self.left = {uid: max(0, view.attacks_per_member - spent[uid]) for uid in view.planning_members}
        self.active = {a.target_position for a in view.active_attacks if a.attacker_clan_id == clan}
        self.walls = {s.target_slot for s in view.spells
                      if s.spell_type == "defensive_wall" and s.cast_by_clan == self.rival}
        self.best = war_engine.best_slot_attacks(self.war)
        # A perfect hit maximizes both stars and destruction. Never count a base twice.
        limit = view.unused_attacks.get(self.rival, view.war_size)
        slots = sorted(range(1, view.war_size + 1), key=lambda slot: self.current(self.rival, slot))
        self.ceiling = self.project(self.rival, slots[:limit])

    def current(self, clan, slot):
        hit = self.best.get((clan, slot), {})
        return hit.get("stars_earned", 0), hit.get("destruction_pct", 0)

    def project(self, clan, slots):
        hits = [{"attacker_clan_id": clan, "target_position": slot, "stars_earned": 3,
                 "destruction_pct": 100} for slot in slots]
        return war_engine.compute_war_stars_and_destruction({**self.war, "attacks": self.war["attacks"] + hits})

    def suggest(self):
        if compare(self.war, self.side) > (0, 0):
            return [], "Already ahead at the current score."
        # At most 15 bases. For a fixed count only the highest star gain can
        # rescue a tie. Use the engine for the final destruction comparison.
        options = [slot for slot in self.targets if self.current(self.clan, slot)[0] < 3]
        options.sort(key=lambda slot: self.current(self.clan, slot))
        limit = min(len(options), sum(self.left.values()))
        for count in range(1, limit + 1):
            if compare(self.project(self.clan, options[:count]), self.side) <= (0, 0):
                continue
            difficulty = {"easy": 0, "medium": 1, "hard": 2}

            def rank(slots):
                return (sum(self.targets[s].battle_order == "Hold" or s in self.active for s in slots),
                        sum(difficulty[self.targets[s].difficulty] for s in slots),
                        sum(self.current(self.clan, s)[0] for s in slots))

            left = self.left.copy()
            route = []
            for slots in sorted(combinations(options, count), key=rank):
                if compare(self.project(self.clan, slots), self.side) > (0, 0):
                    break
            for slot in slots:
                base = self.targets[slot]
                owner = base.reservation.uid if base.reservation else base.assigned_warrior_uid
                uid = owner if left.get(owner) else max(left, key=left.get)
                left[uid] -= 1
                route.append(PlannedHit(uid=uid, slot=slot, stars=3, destruction=100))
            return route, f"Step {count} takes the lead if every planned hit earns three stars."
        maximum = self.project(self.clan, options[:limit])
        margin, destruction = compare(maximum, self.side)
        if margin < 0:
            return [], f"Even {limit} perfect hits leave a deficit of {-margin} stars."
        return [], "At best, stars tie and destruction " + ("is equal." if destruction == 0 else "falls short.")

    def simulate(self, steps):
        left = self.left.copy()
        attacks = self.war["attacks"].copy()
        scores = self.war
        rows = []
        for step in steps:
            base = self.targets.get(step.slot)
            threshold = 60 if step.slot in self.walls else 50
            warning = []
            error = None
            if not base:
                error = "Choose an enemy base."
            elif not left.get(step.uid):
                error = "Warrior unavailable or out of attacks."
            elif step.stars >= 2 and step.destruction != 100:
                error = "Two or three stars require 100% destruction."
            elif step.stars == 1 and not threshold <= step.destruction < 100:
                error = f"One star requires {threshold}% to under 100% destruction."
            elif step.stars == 0 and step.destruction >= threshold:
                error = f"Zero stars requires under {threshold}% destruction."
            if error:
                rows.append({"error": error})
                continue
            if base.battle_order == "Hold":
                warning.append("Hold order")
            if base.assigned_warrior_uid and base.assigned_warrior_uid != step.uid:
                warning.append(f"Assigned to {base.tag or 'another warrior'}")
            if base.reservation and base.reservation.uid != step.uid:
                warning.append(f"Reserved by {base.reservation.name}")
            if step.slot in self.active:
                warning.append("Under attack")
            left[step.uid] -= 1
            attacks.append({"attacker_clan_id": self.clan, "target_position": step.slot,
                            "stars_earned": step.stars, "destruction_pct": step.destruction})
            previous = scores
            scores = war_engine.compute_war_stars_and_destruction({**self.war, "attacks": attacks})
            key = f"clan_{self.side}"
            rows.append({"warnings": warning, "stars": scores[key + "_stars"] - previous[key + "_stars"],
                         "destruction": round(scores[key + "_destruction"] - previous[key + "_destruction"], 2)})
        rival = f"clan_{self.enemy}"
        ours = f"clan_{self.side}"
        projected = scores[ours + "_stars"], scores[ours + "_destruction"]
        ceiling = self.ceiling[rival + "_stars"], self.ceiling[rival + "_destruction"]
        return {"rows": rows, "left": left, "stars": projected[0], "destruction": projected[1],
                "opponent": [self.war[rival + "_stars"], self.war[rival + "_destruction"]],
                "ceiling": ceiling, "secure": projected > ceiling}
