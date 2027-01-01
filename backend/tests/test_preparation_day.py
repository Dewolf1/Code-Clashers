"""Exercise preparation permissions, clan visibility, and the phase boundary."""

from datetime import datetime, timedelta, timezone
import unittest
from concurrent.futures import ThreadPoolExecutor
from unittest.mock import patch
from uuid import uuid4

from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from app.main import app
from app.services.war_engine import war_engine
from app.utils.firebase_admin import get_db


class TestPreparationDay(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(app)
        self.suffix = uuid4().hex[:8]
        self.warriors = {name: f"dev_{name}_{self.suffix}" for name in ("alpha", "mate", "beta", "outsider")}
        db = get_db()
        sides = []
        for team, names in (("alpha", ("alpha", "mate")), ("beta", ("beta",))):
            clan = {
                "clan_id": f"clan_{team}_{self.suffix}", "name": team.title(), "leader_uid": self.warriors[team],
                "member_uids": [self.warriors[name] for name in names],
            }
            db.collection("clans").document(clan["clan_id"]).set(clan)
            sides.append(clan)
            for name in names:
                uid = self.warriors[name]
                db.collection("users").document(uid).set({
                    "uid": uid, "username": name.title(), "clan_id": clan["clan_id"],
                    "clan_role": "leader" if name == team else "member",
                })

        problem = {"problem_id": "prob_two_sum", "title": "Two Sum", "difficulty": "easy"}
        self.war = war_engine.create_war_instance(*sides, 5, [problem])
        self.war_ref = db.collection("wars").document(self.war["war_id"])
        self.war_ref.set(self.war)
        self.url = f"/api/wars/{self.war['war_id']}"

    def call(self, name, method="GET", path="", **kwargs):
        return self.client.request(method, self.url + path, headers={
            "Authorization": f"Bearer {self.warriors[name]}",
        }, **kwargs)

    def base(self, name, side):
        war = self.call(name).json()
        return next(base for base in war["problems"]
                    if base["slot_position"] == 1 and base["assigned_to_clan"] == war[f"clan_{side}_id"])

    def plan(self, name, action, version=0):
        return self.call(name, "PUT", "/target-plan", json={
            "territory": self.war["clan_b_id"], "slot_position": 1, "action": action, "version": version,
        })

    def start_handoff(self):
        self.war_ref.update({"status": "battle"})
        self.call("alpha", "POST", "/tag-target", json={
            "slot_position": 1, "assigned_to": self.warriors["alpha"],
        }).raise_for_status()
        self.handoff("alpha", "offer", 1, recipient=self.warriors["mate"]).raise_for_status()
        return self.call("mate").json()["handoffs"][0]

    def handoff(self, actor, action, version, **extra):
        return self.call(actor, "PUT", "/handoff", json={"action": action, "version": version,
                         "slot_position": 1, "territory": self.war["clan_b_id"], **extra})

    def test_handoff_concurrent_accepts_and_private_reconnect(self):
        offer = self.start_handoff()
        self.assertEqual(self.call("mate").json()["handoffs"], [offer])
        self.assertEqual(self.base("mate", "b")["assigned_warrior_uid"], self.warriors["alpha"])
        for path in ("", "/broadcast"):
            self.assertNotIn(offer["id"], self.client.get(self.url + path).text)
            self.assertNotIn(offer["id"], self.call("beta", path=path).text)
        for actor in ("outsider", "beta", "alpha"):
            self.assertEqual(self.handoff(actor, "accept", 2, offer_id=offer["id"]).status_code, 403)
        self.assertEqual(self.handoff("alpha", "offer", 2, recipient=self.warriors["mate"]).status_code, 409)
        with ThreadPoolExecutor(2) as pool:
            responses = list(pool.map(lambda _: self.handoff("mate", "accept", 2, offer_id=offer["id"]), range(2)))
        self.assertEqual(sorted(r.status_code for r in responses), [200, 409])
        base = self.base("alpha", "b")
        self.assertEqual((base["assigned_warrior_uid"], base["assignment_status"]), (self.warriors["mate"], "accepted"))
        self.assertEqual(self.call("alpha").json()["handoffs"], [])

    def test_handoff_last_attack_and_leader_reassignment(self):
        offer = self.start_handoff()
        self.war_ref.update({"attacks": [dict(attacker_uid=self.warriors["mate"], attacker_clan_id=self.war["clan_a_id"],
                             problem_id="prob_two_sum", target_position=2)] * 2})
        reply = self.handoff("mate", "accept", 2, offer_id=offer["id"])
        self.assertEqual(reply.status_code, 409)
        self.assertIn("no attacks remaining", reply.text)
        self.assertEqual(self.base("alpha", "b")["assigned_warrior_uid"], self.warriors["alpha"])
        self.call("alpha", "POST", "/tag-target", json={"slot_position": 1, "assigned_to": None}).raise_for_status()
        self.assertEqual(self.call("mate").json()["handoffs"], [])
        self.assertEqual(self.handoff("mate", "accept", 2, offer_id=offer["id"]).status_code, 409)

    def test_handoff_decline_cancel_and_phase_boundary(self):
        offer = self.start_handoff()
        self.handoff("mate", "decline", 2, offer_id=offer["id"]).raise_for_status()
        self.handoff("alpha", "offer", 3, recipient=self.warriors["mate"]).raise_for_status()
        new = self.call("alpha").json()["handoffs"][0]
        self.assertEqual(self.handoff("mate", "accept", 4, offer_id=offer["id"]).status_code, 409)
        self.handoff("alpha", "cancel", 4, offer_id=new["id"]).raise_for_status()
        self.assertEqual(self.base("alpha", "b")["assigned_warrior_uid"], self.warriors["alpha"])
        self.war_ref.update({"battle_end": (datetime.now(timezone.utc) - timedelta(seconds=1)).isoformat()})
        self.assertEqual(self.handoff("alpha", "offer", 5, recipient=self.warriors["mate"]).status_code, 409)

    def test_private_reservation_race_expiry_and_handoff(self):
        self.assertEqual(self.plan("mate", "reserve").status_code, 409)
        self.war_ref.update({"preparation_end": (datetime.now(timezone.utc) - timedelta(seconds=1)).isoformat()})
        self.call("alpha").raise_for_status()
        with patch("app.routers.wars.time.time", return_value=1000) as clock:
            with ThreadPoolExecutor(2) as pool:
                results = list(pool.map(lambda name: self.plan(name, "reserve").status_code, ("alpha", "mate")))
            self.assertEqual(sorted(results), [200, 409])
            owner, other = ("alpha", "mate") if results[0] == 200 else ("mate", "alpha")
            self.assertEqual(self.plan(other, "release", 1).status_code, 403)
            for name in ("beta", "outsider"):
                self.assertIsNone(self.base(name, "b")["reservation"])
                self.assertEqual(self.plan(name, "release", 1).status_code, 403)
            clock.return_value = 1299
            self.assertEqual(self.plan(owner, "reserve").status_code, 409)
            self.assertEqual(self.base(other, "b")["reservation"]["expires_at"], 1300)
            clock.return_value = 1300
            self.assertIsNone(self.base(other, "b")["reservation"])
            self.plan(owner, "reserve", 1).raise_for_status()
            self.assertEqual(self.plan(owner, "release", 1).status_code, 409)
            self.plan(owner, "release", 2).raise_for_status()
            self.plan(owner, "reserve", 3).raise_for_status()
            self.call(owner, "PUT", "/attack-presence", json={
                "session": "attack", "action": "start", "attempts_used": 0, "target_slot": 1,
            }).raise_for_status()
            self.assertIsNone(self.base(other, "b")["reservation"])
            self.assertEqual(self.plan(other, "reserve", 5).status_code, 409)
            self.assertEqual(self.call(owner).json()["attacks"], [])

    def test_exhausted_warrior_and_phase_end_release_claims(self):
        elapsed = (datetime.now(timezone.utc) - timedelta(seconds=1)).isoformat()
        self.war_ref.update({"preparation_end": elapsed})
        self.plan("mate", "reserve").raise_for_status()
        hit = {"attacker_uid": self.warriors["mate"], "attacker_clan_id": self.war["clan_a_id"],
               "problem_id": "prob_two_sum", "target_position": 2, "stars_earned": 0, "destruction_pct": 0}
        self.war_ref.update({"attacks": [hit, hit]})
        self.assertIsNone(self.base("alpha", "b")["reservation"])
        self.assertEqual(self.plan("mate", "reserve", 1).status_code, 409)
        self.plan("alpha", "reserve", 1).raise_for_status()
        self.war_ref.update({"battle_end": elapsed})
        self.assertIsNone(self.base("mate", "b")["reservation"])
        self.assertEqual(self.plan("alpha", "reserve", 2).status_code, 409)

    def test_assignment_replies_are_private_and_versioned(self):
        self.war_ref.update({"preparation_end": (datetime.now(timezone.utc) - timedelta(seconds=1)).isoformat()})
        self.plan("alpha", "reserve").raise_for_status()

        def assign(name):
            self.call("alpha", "POST", "/tag-target", json={
                "slot_position": 1, "assigned_to": self.warriors[name],
            }).raise_for_status()

        assign("mate")
        self.assertIsNone(self.base("alpha", "b")["reservation"])
        self.assertEqual(self.plan("alpha", "reserve", 2).status_code, 409)
        self.assertEqual(self.plan("alpha", "accept", 2).status_code, 403)
        with self.client.websocket_connect(self.url + "/clan-comms") as leader:
            leader.send_json({"token": self.warriors["alpha"]})
            self.assertIn("Mate assigned", leader.receive_json()["text"])
            self.assertEqual(leader.receive_json()["type"], "connected")
            self.plan("mate", "accept", 2).raise_for_status()
            notice = leader.receive_json()
            self.assertEqual(notice["affected"], [self.warriors["alpha"]])
            self.assertIn("Mate accepted", notice["text"])
            self.assertEqual(self.plan("mate", "accept", 2).status_code, 409)
            self.assertEqual(self.base("alpha", "b")["assignment_status"], "accepted")
            self.assertIsNone(self.base("beta", "b")["assignment_status"])
            assign("alpha")
            self.assertIn("Alpha assigned", leader.receive_json()["text"])
        assign("mate")
        self.assertEqual(self.base("mate", "b")["assignment_status"], "pending")
        self.assertEqual(self.plan("mate", "decline", 2).status_code, 409)
        self.plan("mate", "decline", 5).raise_for_status()
        self.assertIsNone(self.base("alpha", "b")["assigned_warrior_uid"])
        self.plan("alpha", "reserve", 6).raise_for_status()

    def test_attack_presence_is_scoped_renewable_and_expires(self):
        def pulse(name, action="start", session="one", slot=1):
            return self.call(name, "PUT", "/attack-presence", json={
                "session": session, "action": action, "target_slot": slot, "attempts_used": 0,
            })

        self.assertEqual(pulse("alpha").status_code, 409)
        self.war_ref.update({"preparation_end": (datetime.now(timezone.utc) - timedelta(seconds=1)).isoformat()})
        self.assertEqual(pulse("outsider").status_code, 403)
        self.assertEqual(pulse("alpha", slot=99).status_code, 404)
        pulse("alpha").raise_for_status()
        first = self.call("mate").json()["active_attacks"][0]
        self.assertEqual(first["attacker_name"], "Alpha")
        self.assertNotIn("session", first)
        pulse("alpha", "renew").raise_for_status()
        self.assertEqual(self.call("mate").json()["active_attacks"][0]["started_at"], first["started_at"])
        pulse("mate").raise_for_status()
        self.assertEqual(len(self.call("beta").json()["active_attacks"]), 2)
        pulse("alpha", session="two").raise_for_status()
        pulse("alpha", "leave").raise_for_status()
        pulse("mate", "leave").raise_for_status()
        entries = self.war_ref.get().to_dict()["active_attacks"]
        self.assertEqual([item["session"] for item in entries], ["two"])
        entries[0]["expires_at"] = 0
        self.war_ref.update({"active_attacks": entries})
        self.assertEqual(self.call("mate").json()["active_attacks"], [])
        self.assertEqual(pulse("alpha", "renew", "two").status_code, 410)

    def test_traps_recon_assignments_and_transition(self):
        trap = {"trap_name": "Duplicate defense", "input": "9,9\n18", "expected_output": "0,1", "slot_position": 1}
        self.assertEqual(self.call("outsider", "POST", "/defense-traps", json=trap).status_code, 403)
        self.assertEqual(self.call("mate", "POST", "/defense-traps", json=trap).status_code, 403)
        armed = self.call("beta", "POST", "/defense-traps", json=trap)
        self.assertEqual(armed.status_code, 200, armed.text)
        self.assertEqual(self.base("beta", "b")["defense_traps"][0]["trap_id"], armed.json()["trap_id"])
        self.assertEqual(self.base("beta", "a")["defense_traps"], [])
        self.assertEqual(self.base("alpha", "b")["defense_traps"], [])

        recon = self.call("alpha", "POST", "/spells", json={"spell_type": "recon", "target_slot": 1})
        self.assertEqual(recon.json()["revealed_data"]["input"], trap["input"])
        self.assertEqual(self.call("beta").json()["spells"], [])
        self.assertEqual(self.client.get(self.url).json()["spells"], [])

        assignment = {"slot_position": 1, "assigned_to": self.warriors["mate"]}
        self.assertEqual(self.call("alpha", "POST", "/tag-target", json=assignment).status_code, 200)
        self.assertEqual(self.base("mate", "b")["assigned_warrior_uid"], self.warriors["mate"])
        self.assertIsNone(self.base("beta", "b")["assigned_warrior_uid"])
        self.assertEqual(self.call("beta", "POST", "/tag-target", json=assignment).status_code, 422)

        expires = datetime.now(timezone.utc) - timedelta(seconds=1)
        self.war_ref.update({"preparation_end": expires.isoformat()})
        self.assertEqual(self.call("beta", "POST", "/defense-traps", json=trap).status_code, 409)
        self.assertEqual(self.call("alpha").json()["status"], "battle")
        self.assertEqual(self.base("mate", "b")["tag"], "Mate")

        spell = {"spell_type": "rage", "target_slot": 1}
        self.call("alpha", "POST", "/spells", json=spell).raise_for_status()
        self.assertEqual(self.call("outsider", "POST", "/spells", json=spell).status_code, 403)
        for response in (self.call("outsider"), self.client.get(self.url)):
            response.raise_for_status()
            view = response.json()
            self.assertEqual([item["spell_type"] for item in view["spells"]], ["rage"])
            for base in view["problems"]:
                self.assertIsNone(base["tag"])
                self.assertIsNone(base["assigned_warrior_uid"])
                self.assertEqual(base["defense_traps"], [])

    def test_readiness_is_clan_private_and_tracks_assignment_changes(self):
        mate = self.warriors["mate"]
        ready = {"ready": True}
        assignment = {"slot_position": 1, "assigned_to": mate}
        self.assertEqual(self.call("outsider", "PUT", "/readiness", json=ready).status_code, 403)
        self.assertEqual(self.call("mate", "PUT", "/readiness", json=ready).status_code, 409)
        self.call("alpha", "POST", "/tag-target", json=assignment).raise_for_status()
        self.call("mate", "PUT", "/readiness", json=ready).raise_for_status()
        self.assertEqual(self.call("alpha").json()["ready_warriors"], [mate])
        self.assertEqual(self.call("beta").json()["ready_warriors"], [])
        self.assertEqual(self.client.get(self.url).json()["ready_warriors"], [])

        self.call("alpha", "POST", "/tag-target", json={**assignment, "assigned_to": None}).raise_for_status()
        self.assertEqual(self.call("mate").json()["ready_warriors"], [])
        self.call("alpha", "POST", "/tag-target", json=assignment).raise_for_status()
        self.call("mate", "PUT", "/readiness", json=ready).raise_for_status()
        expires = datetime.now(timezone.utc) - timedelta(seconds=1)
        self.war_ref.update({"preparation_end": expires.isoformat()})
        self.assertEqual(self.call("mate", "PUT", "/readiness", json={"ready": False}).status_code, 409)
        self.assertEqual(self.call("mate").json()["status"], "battle")
        self.assertEqual(self.base("mate", "b")["assigned_warrior_uid"], mate)

    def test_command_totals_count_each_member_and_include_failed_attacks(self):
        a, b = self.war["clan_a_id"], self.war["clan_b_id"]
        attacks = [{
            "attacker_uid": self.warriors[name], "attacker_clan_id": clan,
            "target_position": 1, "problem_id": "prob_two_sum", "stars_earned": 0,
        } for name, clan in (("alpha", a), ("alpha", a), ("beta", b))]
        self.war_ref.update({
            "preparation_end": (datetime.now(timezone.utc) - timedelta(seconds=1)).isoformat(),
            "attacks": attacks,
        })
        for viewer in ("alpha", "beta"):
            self.assertEqual(self.call(viewer).json()["unused_attacks"], {a: 2, b: 1})

    def test_battle_orders_notify_only_the_attacking_clan(self):
        def order(name="alpha", **changes):
            return self.call(name, "POST", "/tag-target", json={"slot_position": 1, **changes})

        mate = self.warriors["mate"]
        self.assertEqual(order(battle_order="Priority").status_code, 409)
        order(assigned_to=mate).raise_for_status()
        self.war_ref.update({"preparation_end": (datetime.now(timezone.utc) - timedelta(seconds=1)).isoformat()})
        self.assertEqual(order("mate", assigned_to=None).status_code, 403)
        self.assertEqual(order("outsider", battle_order="Hold").status_code, 403)
        self.assertEqual(order(assigned_to=self.warriors["beta"]).status_code, 422)
        self.assertEqual(order(battle_order="Rush").status_code, 422)
        path = self.url + "/clan-comms"
        with self.client.websocket_connect(path) as ally, self.client.websocket_connect(path) as enemy:
            for socket, name in ((ally, "mate"), (enemy, "beta")):
                socket.send_json({"token": self.warriors[name]})
                self.assertEqual(socket.receive_json()["type"], "connected")
            order(battle_order="Priority").raise_for_status()
            notice = ally.receive_json()
            self.assertEqual(notice["affected"], [mate])
            self.assertEqual(notice["target"], "b-1")
            self.assertIn("Priority", notice["text"])
            self.assertEqual(self.base("mate", "b")["assigned_warrior_uid"], mate)
            order(battle_order="Priority").raise_for_status()
            order(assigned_to=self.warriors["alpha"]).raise_for_status()
            notice = ally.receive_json()
            self.assertEqual(notice["affected"], [mate, self.warriors["alpha"]])
            self.assertIn("Mate released", notice["text"])
            self.assertEqual(self.base("mate", "b")["battle_order"], "Priority")
            self.assertIsNone(self.base("beta", "b")["battle_order"])
            self.assertTrue(all(base["battle_order"] is None for base in self.client.get(self.url).json()["problems"]))
            enemy.send_json({"text": "Private"})
            self.assertEqual(enemy.receive_json()["text"], "Private")
            for value in ("Hold", "Cleanup", None):
                order(battle_order=value).raise_for_status()
                self.assertEqual(self.base("mate", "b")["battle_order"], value)
            order(assigned_to=None).raise_for_status()
            self.assertIsNone(self.base("mate", "b")["tag"])

    def test_endgame_projection_budget_and_private_share(self):
        hits = []
        for side, scores in (("a", [1, 1, 3, 3, 2]), ("b", [3, 3, 3, 3, 0])):
            for slot, stars in enumerate(scores, 1):
                hits.append({"attacker_uid": self.warriors["mate"] if side == "a" and slot <= 2 else "former",
                             "attacker_clan_id": self.war[f"clan_{side}_id"], "target_position": slot,
                             "problem_id": "prob_two_sum", "stars_earned": stars,
                             "destruction_pct": [0, 60, 100, 100][stars]})
        scores = war_engine.compute_war_stars_and_destruction({**self.war, "attacks": hits})
        self.war_ref.update({"status": "battle", "attacks": hits, **scores})
        revision = self.call("alpha").json()["planning_revision"]
        first = {"uid": self.warriors["alpha"], "slot": 1, "stars": 3, "destruction": 100}
        second = {**first, "slot": 2}

        def plan(steps, action="preview", name="alpha"):
            return self.call(name, "POST", "/endgame", json={
                "steps": steps, "action": action, "revision": revision,
            })

        distinct = plan([first, second]).json()
        self.assertEqual((distinct["stars"], distinct["opponent"][0]), (14, 12))
        self.assertEqual(distinct["destruction"], 100)
        self.assertFalse(distinct["secure"])
        repeated = plan([first, first]).json()
        self.assertEqual((repeated["stars"], repeated["destruction"]), (12, 92))
        self.assertEqual(repeated["rows"][1]["stars"], 0)
        self.assertEqual(repeated["left"][first["uid"]], 0)
        self.assertEqual(plan([first, {**first, "stars": 1, "destruction": 50}]).json()["stars"], 12)
        self.assertEqual(len(plan([], "suggest").json()["steps"]), 1)
        for invalid in ([first] * 3, [{**first, "uid": self.warriors["mate"]}],
                        [{**first, "destruction": 50}], [{**first, "stars": 0}]):
            self.assertEqual(plan(invalid, "share").status_code, 422)
        self.assertEqual(plan([first], "share", "beta").status_code, 409)
        self.assertEqual(plan([first], "share", "outsider").status_code, 403)
        path = self.url + "/clan-comms"
        with self.client.websocket_connect(path) as ally, self.client.websocket_connect(path) as opponent:
            for socket, name in ((ally, "mate"), (opponent, "beta")):
                socket.send_json({"token": self.warriors[name]})
                self.assertEqual(socket.receive_json()["type"], "connected")
            plan([first, second], "share").raise_for_status()
            message = ally.receive_json()
            self.assertEqual(message["revision"], revision)
            self.assertEqual([item["target"] for item in message["route"]], ["b-1", "b-2"])
            opponent.send_json({"text": "private"})
            self.assertEqual(opponent.receive_json()["text"], "private")
        self.assertEqual(self.war_ref.get().to_dict()["attacks"], hits)
        self.call("alpha", "POST", "/tag-target", json={"slot_position": 1, "battle_order": "Hold"}).raise_for_status()
        self.assertEqual(plan([first], "share").status_code, 409)
        revision = self.call("alpha").json()["planning_revision"]
        self.assertIn("Hold order", plan([first]).json()["rows"][0]["warnings"])
        # Bring both clans to 92% on tied stars after the first simulated hit.
        hits[9]["destruction_pct"] = 60
        hits[5]["attacker_uid"] = hits[6]["attacker_uid"] = self.warriors["beta"]
        self.war_ref.update({"attacks": hits, "clan_b_destruction": 92})
        revision = self.call("alpha").json()["planning_revision"]
        tie = plan([first]).json()
        self.assertEqual([tie["stars"], tie["destruction"]], tie["opponent"])
        self.assertFalse(tie["secure"])
        self.assertTrue(plan([first, second]).json()["secure"])
        suggestion = plan([], "suggest").json()
        self.assertEqual(len(suggestion["steps"]), 2)
        self.assertEqual(suggestion["steps"][0]["slot"], 2)

    def test_clan_comms_scope_and_server_identity(self):
        def connect():
            return self.client.websocket_connect(self.url + "/clan-comms")

        with self.assertRaises(WebSocketDisconnect):
            with connect() as outsider:
                outsider.send_json({"token": self.warriors["outsider"]})
                outsider.receive_json()

        with connect() as alpha, connect() as mate, connect() as beta:
            for socket, name in ((alpha, "alpha"), (mate, "mate"), (beta, "beta")):
                socket.send_json({"token": self.warriors[name]})
                self.assertEqual(socket.receive_json()["type"], "connected")

            alpha.send_json({"sender": "Spoofed", "text": "I’ll cover base one."})
            self.assertEqual(alpha.receive_json()["sender"], "Alpha")
            self.assertEqual(mate.receive_json()["text"], "I’ll cover base one.")
            beta.send_json({"text": "Beta only"})
            self.assertEqual(beta.receive_json()["text"], "Beta only")

    def test_replay_rematch_uses_archived_metrics_and_only_matching_submission_language(self):
        uid = self.warriors["mate"]
        war_id = self.war["war_id"]
        hit = {"attacker_uid": uid, "attacker_clan_id": self.war["clan_a_id"], "target_position": 1, "problem_id": "prob_two_sum", "submitted_at": datetime.now(timezone.utc),
               "submission_id": "sub_" + self.suffix, "stars_earned": 1, "time_taken_ms": 74, "destruction_pct": 65}
        records = [hit, {**hit, "submission_id": "", "language": "ruby"}, {**hit, "submission_id": "gone",
                   "problem_id": "missing_" + self.suffix}]
        self.war_ref.update({"attacks": records})
        def context(event):
            return self.client.get(self.url + "/replay-rematch", params={"event": event})
        self.assertEqual(context(hit["submission_id"]).status_code, 404)
        self.war_ref.update({"status": "ended"})
        before = self.war_ref.get().to_dict()
        sub = get_db().collection("submissions").document(hit["submission_id"])
        sub.set({"war_id": war_id, "problem_id": hit["problem_id"], "user_uid": uid,
                 "source_code": "private", "language": "go", "test_results": ["private"]})
        self.assertEqual(context(hit["submission_id"]).json(), {"language": "go", "problem_id": "prob_two_sum",
                         "runtime": 74, "destruction": 65, "stars": 1})
        self.assertEqual(context("attack-1").json()["language"], "ruby")
        sub.update({"war_id": "other"})
        self.assertIsNone(context(hit["submission_id"]).json()["language"])
        self.assertEqual(context("gone").status_code, 404)
        self.assertEqual(context("unknown").status_code, 404)
        self.assertEqual(before, self.war_ref.get().to_dict())

    def test_archived_budget_and_practice_retry_survive_clan_change(self):
        past = (datetime.now(timezone.utc) - timedelta(minutes=1)).isoformat()
        uid = self.warriors["mate"]
        self.war_ref.update({"status": "battle", "battle_end": past, "attacks": [{
            "attacker_uid": uid, "attacker_clan_id": self.war["clan_a_id"], "target_position": 1,
            "problem_id": "prob_two_sum", "stars_earned": 0, "destruction_pct": 0,
        }]})
        archived = self.call("mate").json()
        self.assertEqual(archived["unused_attacks"][self.war["clan_a_id"]], 3)
        db = get_db()
        user = db.collection("users").document(uid)
        user.update({"clan_id": self.war["clan_b_id"]})
        db.collection("clans").document(self.war["clan_a_id"]).update({"member_uids": []})
        headers = {"Authorization": f"Bearer {uid}"}
        history = self.client.get("/api/wars/history?personal=true", headers=headers).json()
        row = next(item for item in history if item["war_id"] == self.war["war_id"])
        self.assertEqual((row["attacks"], row["stars"], row["scoring_bases"]), (1, 0, 0))
        self.assertEqual(set(row), {"war_id", "ended_at", "attacks", "stars", "scoring_bases"})
        before = user.get().to_dict()
        original = self.war_ref.get().to_dict()
        from app.routers.quests import progression
        from app.routers.season import season
        rewards = progression(uid), season(uid)
        retry = self.client.post("/api/submissions", headers=headers, json={
            "problem_id": "prob_two_sum", "language": "python", "practice_retry": True,
            "source_code": """nums = list(map(int, input().split(',')))
target = int(input())
for i, n in enumerate(nums):
    if target - n in nums[i+1:]:
        print(i, nums.index(target - n, i+1), sep=',')
        break
""",
        })
        retry.raise_for_status()
        self.assertEqual(retry.json()["status"], "accepted")
        self.assertIsNone(retry.json()["war_id"])
        self.assertEqual((progression(uid), season(uid)), rewards)
        progress = self.client.get("/api/submissions/practice", headers=headers).json()
        self.assertEqual(progress["entries"][0]["attempts"], 1)
        self.assertEqual(self.war_ref.get().to_dict(), original)
        self.assertEqual(user.get().to_dict(), before)
        self.assertEqual(self.call("mate").json()["unused_attacks"], archived["unused_attacks"])

    def test_assigned_rematch_records_only_the_assignees_first_judged_retry(self):
        self.client = TestClient(app, client=("review-rematch-test", 50000))
        from app.routers.problems import ensure_seeded_problems
        ensure_seeded_problems()
        clan = self.war["clan_a_id"]
        mate = self.warriors["mate"]
        review = "/review/" + clan
        self.war_ref.update({"status": "ended", "attacks": [{
            "submission_id": "hit", "submitted_at": datetime.now(timezone.utc), "problem_id": "prob_two_sum",
            "attacker_uid": mate, "attacker_clan_id": clan, "target_position": 1}]})
        self.call("mate", "PUT", review, json={"event":"hit", "note":"Try again"}).raise_for_status()
        payload = {"author":mate, "event":"hit", "assignee":mate, "goal":"Improve runtime"}
        def assign(actor):
            return self.call(actor, "POST", review + "/assign", json=payload)
        self.assertEqual(assign("mate").status_code, 403)
        self.assertEqual(assign("beta").status_code, 403)
        task = assign("alpha").json()[0]["assignment"]
        self.assertEqual(assign("alpha").json()[0]["assignment"], task)
        opened = review + "/assignment/" + task["id"]
        self.assertEqual(self.call("mate", path=opened).json()["goal"], payload["goal"])
        self.assertEqual(self.call("alpha", path=opened).status_code, 404)
        original = self.war_ref.get().to_dict()
        profile = get_db().collection("users").document(mate)
        before = profile.get().to_dict()
        def submit(actor, **extra):
            return self.client.post("/api/submissions", headers={"Authorization":"Bearer " + self.warriors[actor]},
                json={"problem_id":"prob_two_sum", "language":"python", "source_code":"print(0)", "practice_retry":True,
                      "review_assignment":{"war":self.war["war_id"], "clan":clan, "id":task["id"]}, **extra})
        self.assertEqual(submit("alpha").status_code, 404)
        self.assertEqual(submit("mate", practice_retry=False).status_code, 400)
        self.assertEqual(submit("mate", problem_id="wrong").status_code, 409)
        first = submit("mate")
        first.raise_for_status()
        submit("mate").raise_for_status()
        recorded = self.call("alpha", path=review).json()[0]["assignment"]["result"]
        self.assertEqual(recorded["submission_id"], first.json()["submission_id"])
        self.assertEqual(recorded["status"], first.json()["status"])
        self.assertEqual(profile.get().to_dict(), before)
        self.assertEqual(self.war_ref.get().to_dict(), original)
        self.war_ref.update({"attacks":[]})
        self.assertEqual(assign("alpha").status_code, 409)
        self.assertEqual(self.call("mate", path=opened).status_code, 404)
        profile.update({"clan_id":"elsewhere"})
        self.assertEqual(submit("mate").status_code, 403)

    def test_submission_evidence_stays_with_owner_across_public_war_views(self):
        owner = self.warriors["mate"]
        sid = "sub_" + self.suffix
        marker = "private-evidence-" + self.suffix
        record = {"submission_id": sid, "user_uid": owner, "war_id": self.war["war_id"], "language": "python",
                  "problem_id": "prob_two_sum", "status": "accepted", "source_code": marker,
                  "integrity": {"version": 2, "matched_source": marker}, "review_decision": marker}
        get_db().collection("submissions").document(sid).set(record)
        detail = "/api/submissions/" + sid
        personal = self.client.get(detail, headers={"Authorization": "Bearer " + owner})
        personal.raise_for_status()
        self.assertEqual(personal.json()["integrity"]["matched_source"], marker)
        self.assertIn("no-store", personal.headers["Cache-Control"])
        for actor in ("alpha", "beta", "outsider"):
            self.assertEqual(self.client.get(detail, headers={"Authorization":"Bearer " + self.warriors[actor]}).status_code, 404)
        for path in (detail, "/api/submissions/practice"):
            self.assertEqual(self.client.get(path).status_code, 401)
        hit = {**record, "attacker_uid":owner, "attacker_clan_id": self.war["clan_a_id"], "target_position":1,
               "submitted_at": datetime.now(timezone.utc), "stars_earned":2, "destruction_pct":100}
        spell = {"spell_id":"public", "spell_type":"rage", "cast_by_clan": self.war["clan_a_id"],
                 "revealed_data":{"nested":{"source_code":marker}}}
        self.war_ref.update({"status":"ended","elo_settled":True,"attacks":[hit],"spells":[spell],"clan_a_stars":2,
                             "defense_review":{"private":marker},"handoffs":[{"note":marker}],
                             "arsenal":{"integrity":marker},"opening_briefing":{"note":marker}})
        for path in (self.url, self.url + "/broadcast"):
            for actor in (None, "alpha", "outsider"):
                response = self.client.get(path, headers={"Authorization":"Bearer " + self.warriors[actor]} if actor else {})
                response.raise_for_status()
                self.assertNotIn(marker, response.text)
                self.assertEqual(response.json()["clan_a_stars"], 2)
                self.assertEqual(response.json()["attacks"][0]["submission_id"], sid)
        for path in ("/api/wars/history", self.url + "/replay-rematch?event=" + sid):
            response = self.client.get(path)
            response.raise_for_status()
            self.assertNotIn(marker, response.text)

    def test_private_replay_pins(self):
        path = "/review/" + self.war["clan_a_id"]
        def write(actor, note, event="spell-0"):
            return self.call(actor, "PUT", path, json={"event": event, "note": note})
        self.assertEqual(write("mate", "Wait").status_code, 404)
        self.war_ref.update({"status": "ended", "spells": [
            {"spell_id": "private-recon", "cast_by_clan": self.war["clan_a_id"], "spell_type": "recon", "created_at": "2026-01-01T11:00:00Z"},
            {"spell_id": "", "cast_by_clan": self.war["clan_a_id"], "spell_type": "freeze", "created_at": "2026-01-01T12:00:00Z"}]})
        pin = write("mate", "Freeze first").json()
        self.assertEqual(write("mate", "Freeze first").json(), pin)
        self.assertEqual(self.call("alpha", path=path).json(), pin)
        self.assertEqual(write("alpha", None).json(), pin)
        self.assertEqual(self.call("beta", path=path).status_code, 403)
        self.assertEqual(self.call("beta", path="/review/" + self.war["clan_b_id"]).json(), [])
        for endpoint in (self.url, self.url + "/broadcast"):
            public = self.client.get(endpoint)
            public.raise_for_status()
            self.assertNotIn("Freeze first", public.text)
        self.assertEqual(write("beta", "peek").status_code, 403)
        self.assertEqual(write("mate", "invalid", "missing").status_code, 404)
        self.assertEqual(write("mate", "Freeze later").json()[0]["note"], "Freeze later")
        self.assertEqual(write("mate", None).json(), [])
        self.assertEqual(write("mate", None).json(), [])
        get_db().collection("clans").document(self.war["clan_a_id"]).update({"member_uids": []})
        self.assertEqual(self.call("mate", path=path).status_code, 403)
        self.assertEqual(write("mate", "after departure").status_code, 403)

    def test_strategy_publication_and_clan_privacy(self):
        def board(actor, **payload):
            return self.call(actor, "PUT" if payload else "GET", "/strategy", json=payload or None)

        draft = dict(action="save", revision=0, name="Northern gate", notes="Private rally",
                     routes=[dict(slot=1, uid=self.warriors["mate"], version=0)])
        self.assertEqual(board("outsider").status_code, 403)
        self.assertEqual(board("mate", **draft).status_code, 403)
        with ThreadPoolExecutor(2) as pool:
            results = list(pool.map(lambda _: board("alpha", **draft), range(2)))
        self.assertEqual(sorted(r.status_code for r in results), [200, 409])
        saved = board("alpha").json()["drafts"][0]
        self.assertEqual(board("mate").json()["drafts"], [])
        self.assertEqual(board("beta").json()["drafts"], [])
        with self.client.websocket_connect(self.url + "/clan-comms") as ws:
            ws.send_json({"token": self.warriors["mate"]})
            ws.receive_json()
            board("alpha", action="publish", revision=1, draft_id=saved["id"]).raise_for_status()
            self.assertIn("Northern gate", ws.receive_json()["text"])
        self.assertEqual(self.base("alpha", "b")["assigned_warrior_uid"], self.warriors["mate"])
        member = board("mate").json()["published"]
        self.assertEqual(member["notes"], "Private rally")
        for _ in range(2):
            ack = board("mate", action="acknowledge", revision=member["revision"])
            self.assertEqual(ack.json()["published"]["acknowledged"], [self.warriors["mate"]])
        self.assertIsNone(board("beta").json()["published"])
        self.war_ref.update({"status": "battle"})
        self.assertEqual(self.call("mate").json()["opening_briefing"], {
            "uid": self.warriors["mate"], "plan_name": "Northern gate", "plan_notes": "Private rally"})
        self.assertIsNone(self.call("beta").json()["opening_briefing"]["plan_name"])
        self.assertIsNone(self.call("outsider").json()["opening_briefing"])
        for url in (self.url, self.url + "/broadcast"):
            self.assertNotIn("Private rally", self.client.get(url).text)
        mate, leader = self.warriors["mate"], self.warriors["alpha"]
        first = [{"slot": 1, "previous": None, "current": mate}]
        self.assertEqual(board("mate").json()["personal_changes"], first)
        self.assertEqual(board("alpha").json()["personal_changes"], [])
        revised = board("alpha", **{**draft, "revision": member["revision"], "draft_id": saved["id"],
                                   "routes": [dict(slot=1, uid=leader, version=1), dict(slot=2, uid=mate, version=0)]})
        revised.raise_for_status()
        self.assertEqual(board("mate").json()["personal_changes"], first)
        board("alpha", action="publish", revision=revised.json()["revision"], draft_id=saved["id"]).raise_for_status()
        self.assertEqual(board("mate").json()["personal_changes"], [
            {"slot": 1, "previous": mate, "current": leader}, {"slot": 2, "previous": None, "current": mate}])
        self.assertEqual(board("mate", action="acknowledge", revision=member["revision"]).status_code, 409)
        self.assertIsNone(board("beta").json()["personal_changes"])
        self.war_ref.update({"status": "ended", "elo_settled": True})
        self.assertEqual(board("alpha").status_code, 409)

    def test_strategy_rechecks_role_claims_and_attack_budget(self):
        self.war_ref.update({"status": "battle"})
        data = dict(action="save", revision=0, name="Sweep",
                    routes=[dict(slot=1, uid=self.warriors["alpha"], version=0)])
        saved = self.call("alpha", "PUT", "/strategy", json=data).json()["drafts"][0]
        publish = dict(action="publish", revision=1, draft_id=saved["id"])
        def publish_as_leader():
            return self.call("alpha", "PUT", "/strategy", json=publish)
        self.plan("mate", "reserve").raise_for_status()
        self.assertIn("reserved", publish_as_leader().text)
        self.plan("mate", "release", 1).raise_for_status()
        self.assertIn("changed", publish_as_leader().text)
        self.war_ref.update({"attacks": [{"attacker_uid": self.warriors["alpha"]}] * 2})
        self.assertIn("attacks remaining", publish_as_leader().text)
        get_db().collection("users").document(self.warriors["alpha"]).update({"clan_role": "member"})
        self.assertEqual(publish_as_leader().status_code, 403)
        self.assertIsNone(self.call("mate", "GET", "/strategy").json()["published"])

    def test_broadcast_is_public_for_both_clans_and_guests(self):
        self.war_ref.update({"status": "battle"})
        self.plan("mate", "reserve").raise_for_status()
        problems = self.war_ref.get().to_dict()["problems"]
        problems[1].update(battle_order="Hold", tag="Private", assigned_warrior_uid="secret",
                           defense_traps=[dict(trap_id="secret", trap_name="Trap", input="secret",
                                               expected_output="secret", slot_position=2)])
        self.war_ref.update({"problems": problems, "spells": [
            dict(spell_type=kind, spell_id=kind, cast_by_clan=self.war["clan_a_id"],
                 target_slot=1, revealed_data={"input": "secret"}) for kind in ("recon", "rage")
        ]})
        guest = self.client.get(self.url + "/broadcast")
        guest.raise_for_status()
        public_state = guest.json()
        guest_time = datetime.fromisoformat(public_state.pop("server_now"))
        for name in ("alpha", "mate", "beta", "outsider"):
            snapshot = self.call(name, "GET", "/broadcast").json()
            self.assertGreaterEqual(datetime.fromisoformat(snapshot.pop("server_now")), guest_time)
            self.assertEqual(snapshot, public_state)
        self.assertEqual([spell["spell_type"] for spell in guest.json()["spells"]], ["rage"])
        for field in ("secret", "battle_order", "reservation", "assigned_warrior_uid", "defense_traps",
                      "planning_members", "plan_version", "ready_warriors", "revealed_data", "tag"):
            self.assertNotIn(field, guest.text)
        self.assertIsNotNone(self.base("alpha", "b")["reservation"])

    def test_private_ping_scope_cooldown_and_reconnect(self):
        path = self.url + "/clan-comms"
        ping = {"type": "ping", "sender": "Fake", "target": "b-1", "action": "Attack here"}
        with (self.client, self.client.websocket_connect(path) as sender, self.client.websocket_connect(path) as tab,
              self.client.websocket_connect(path) as mate, self.client.websocket_connect(path) as rival):
            for socket, name in ((sender, "alpha"), (tab, "alpha"), (mate, "mate"), (rival, "beta")):
                socket.send_json({"token": self.warriors[name]})
                self.assertEqual(socket.receive_json()["type"], "connected")
            sender.send_json(ping)
            self.assertEqual(sender.receive_json()["type"], "ping_error")
            self.war_ref.update({"status": "battle"})
            for bad in ({"target": "a-99"}, {"action": "Hold"}, {"target": []}):
                sender.send_json({**ping, **bad})
                self.assertEqual(sender.receive_json()["type"], "ping_error")
            sender.send_json(ping)
            sent = sender.receive_json()
            self.assertEqual(sent["sender"], "Alpha")
            self.assertEqual(sent["target"], "b-1")
            self.assertTrue(0 < sent["remaining_ms"] <= 15000)
            for ally in (mate, tab):
                self.assertEqual(ally.receive_json()["id"], sent["id"])
            tab.send_json(ping)
            self.assertTrue(0 < tab.receive_json()["retry_ms"] <= 3000)
            rival.send_json({"text": "Rival only"})
            self.assertEqual(rival.receive_json()["text"], "Rival only")
            for suffix in ("", "/broadcast"):
                self.assertNotIn(sent["id"], self.client.get(self.url + suffix).text)
            for elapsed in (4, 16):
                with patch("app.routers.wars.time.time", return_value=sent["ts"] / 1000 + elapsed):
                    with self.client.websocket_connect(path) as reconnect:
                        reconnect.send_json({"token": self.warriors["mate"]})
                        replay = reconnect.receive_json()
                        self.assertEqual(replay["id"], sent["id"])
                        self.assertAlmostEqual(replay["remaining_ms"], max(0, 15000 - elapsed * 1000), delta=1)
                        self.assertEqual(reconnect.receive_json()["type"], "connected")
            mate.send_json({**ping, "target": "a-1", "action": "Avoid"})
            self.assertEqual(sender.receive_json()["target"], "a-1")
            self.war_ref.update({"battle_end": (datetime.now(timezone.utc) - timedelta(seconds=1)).isoformat()})
            sender.send_json(ping)
            self.assertIn("Battle Day", sender.receive_json()["text"])

    def presence(self, name, activity="online", session="map", **fields):
        return self.call(name, "PUT", "/clan-presence", json={
            "activity": activity, "session": session, **fields,
        })

    def test_presence_priority_idle_expiry_and_reconnect(self):
        self.war_ref.update({"status": "battle"})
        with patch("app.services.clan_presence.time") as clock:
            clock.time.return_value = 100
            self.presence("mate", "scouting", target="a-1").raise_for_status()
            self.presence("mate", "coding", "editor", target="b-1").raise_for_status()

            def teammate():
                rows = self.presence("alpha").json()["members"]
                return next((row for row in rows if row["uid"] == self.warriors["mate"]), None)

            clock.time.return_value = 110
            self.presence("mate", "coding", "editor", target="b-1", interacted=True)
            self.presence("mate", "scouting", target="a-2")
            self.assertEqual(teammate(), {"uid": self.warriors["mate"], "status": "coding", "target": "b-1",
                                          "started_at": 100, "expires_at": 140, "idle_at": 200})
            clock.time.return_value = 115
            self.presence("mate", "coding", "editor", target="b-2")
            self.assertEqual(teammate()["started_at"], 115)
            self.presence("mate", "leave", "editor")
            self.assertEqual(teammate()["target"], "a-2")
            for now in range(130, 201, 10):
                clock.time.return_value = now
                self.presence("mate", "scouting", target="a-2")
            self.assertEqual(teammate()["status"], "idle")
            self.assertNotIn("target", teammate())
            self.presence("mate", "scouting", target="a-2", interacted=True)
            self.assertEqual(teammate()["status"], "scouting")
            self.presence("mate", "coding", "editor", target="b-2")
            clock.time.return_value = 230
            self.assertIsNone(teammate())
            self.presence("mate", "coding", "editor", target="b-2", interacted=True)
            self.assertEqual(teammate()["started_at"], 230)

    def test_presence_is_private_and_bound_to_current_phase_and_membership(self):
        self.assertEqual(self.presence("outsider").status_code, 403)
        self.assertEqual(self.presence("mate", "coding", target="b-1").status_code, 409)
        self.assertEqual(self.presence("mate", "scouting", target="b-99").status_code, 422)
        self.assertEqual(self.presence("mate", draft="private").status_code, 422)
        self.presence("mate", "scouting", target="b-1").raise_for_status()
        self.assertEqual(len(self.presence("alpha").json()["members"]), 2)
        self.assertEqual(len(self.presence("beta").json()["members"]), 1)
        for suffix in ("", "/broadcast"):
            self.assertNotIn("scouting", self.client.get(self.url + suffix).text)
        self.war_ref.update({"status": "battle"})
        self.assertEqual(len(self.presence("alpha").json()["members"]), 1)
        self.assertEqual(self.presence("mate", "coding", target="a-1").status_code, 409)
        self.presence("mate", "coding", target="b-1").raise_for_status()
        self.assertEqual(self.call("beta").json()["active_attacks"], [])
        get_db().collection("clans").document(self.war["clan_a_id"]).update({"member_uids": [self.warriors["alpha"]]})
        self.assertEqual(self.presence("mate").status_code, 403)
        self.assertEqual(len(self.presence("alpha").json()["members"]), 1)
        self.war_ref.update({"status": "ended"})
        self.assertEqual(self.presence("alpha").status_code, 409)

    def cast(self, kind, slot=1, name="alpha", **kwargs):
        return self.call(name, "POST", "/spells", json={"spell_type": kind, "target_slot": slot, **kwargs})

    def test_specialization_choice_deadline_privacy_and_legacy(self):
        def choose(name, role, previous="neutral"):
            return self.call(name, "PUT", "/specialization", json={"role": role, "previous": previous})

        def state(name):
            return self.call(name).json()["arsenal"]

        self.assertEqual(choose("outsider", "guardian").status_code, 403)
        self.assertEqual(choose("mate", "unknown").status_code, 422)
        old_preview = state("alpha")["revision"]
        choose("alpha", "guardian").raise_for_status()
        choose("alpha", "guardian").raise_for_status()
        self.assertEqual(choose("alpha", "scout").status_code, 409)
        self.assertEqual(state("alpha")["rules"]["defensive_wall"]["cost"], 20)
        self.assertEqual(self.cast("defensive_wall", revision=old_preview).status_code, 409)
        self.assertEqual(state("mate")["specialization"]["role"], "neutral")
        self.assertEqual(state("beta")["specialization"]["role"], "neutral")
        self.assertIsNone(self.client.get(self.url).json()["arsenal"])
        self.assertNotIn("warrior_roles", self.call("beta").text)
        self.assertNotIn("specialization", self.client.get(self.url + "/broadcast").text)
        self.war_ref.update({"preparation_end": (datetime.now(timezone.utc) - timedelta(milliseconds=1)).isoformat()})
        self.assertEqual(choose("alpha", "scout", "guardian").status_code, 409)
        self.assertEqual(state("alpha")["specialization"]["role"], "guardian")
        self.war_ref.update({"specialization_version": None})
        self.assertNotIn("specialization", state("alpha"))
        self.assertEqual(state("alpha")["rules"]["defensive_wall"]["cost"], 25)
        self.assertEqual(choose("alpha", "scout", "guardian").status_code, 409)

    def test_two_specialists_retrying_one_freeze_use_only_one_perk(self):
        for actor in ("alpha", "mate"):
            self.call(actor, "PUT", "/specialization", json={"role": "saboteur", "previous": "neutral"}).raise_for_status()
        self.war_ref.update({"status": "battle"})
        with ThreadPoolExecutor(2) as pool:
            results = list(pool.map(lambda name: self.cast("freeze", 1, name), ("alpha", "mate")))
        for result in results:
            result.raise_for_status()
        self.assertEqual(results[0].json(), results[1].json())
        states = [self.call(name).json()["arsenal"] for name in ("alpha", "mate")]
        self.assertEqual([state["mana"] for state in states], [80, 80])
        self.assertEqual(sum(state["specialization"]["used"] for state in states), 1)
        self.assertEqual(states[0]["rules"]["freeze"]["charges"], 0)

    def test_specialization_discounts_share_budget_without_stacking(self):
        from app.services.defense import spell_review

        def choose(name, role, previous="neutral"):
            self.call(name, "PUT", "/specialization", json={"role": role, "previous": previous}).raise_for_status()

        def state(name):
            return self.call(name).json()["arsenal"]

        choose("alpha", "scout")
        choose("mate", "strategist")
        self.cast("recon").raise_for_status()
        self.cast("recon", name="mate").raise_for_status()
        self.assertEqual(state("alpha")["mana"], 95)
        choose("alpha", "siege_master", "scout")
        self.assertEqual(state("alpha")["rules"]["time_warp"]["cost"], 20)
        self.war_ref.update({"status": "battle"})
        # One warrior starts two eligible spells at the same time. Exactly one gets the discount.
        with ThreadPoolExecutor(max_workers=2) as pool:
            casts = [pool.submit(self.cast, kind, 1, "mate") for kind in ("rage", "time_warp")]
            for cast in casts:
                cast.result().raise_for_status()
        self.assertEqual(state("mate")["mana"], 58)
        self.assertEqual(self.cast("rage", 2, "mate").status_code, 409)
        self.assertEqual(state("mate")["rules"]["rage"]["charges"], 1)
        self.assertEqual(state("mate")["rules"]["freeze"]["cost"], 25)
        self.assertTrue(state("mate")["specialization"]["used"])
        self.assertEqual(state("beta")["mana"], 100)
        war = self.war_ref.get().to_dict()
        self.assertEqual(spell_review(war, war["clan_a_id"])["mana_spent"], 42)
        self.assertNotIn("mana_paid", self.call("beta").text)
        self.assertNotIn("perk_user", self.client.get(self.url + "/broadcast").text)
        self.war_ref.update({"status": "ended", "elo_settled": True})
        self.assertIsNone(self.call("mate").json()["arsenal"])
        self.assertNotIn("perk_user", self.call("mate").text)

    def test_spell_budget_private_carryover_retries_and_cooldown(self):
        def state(name="mate"):
            return self.call(name).json()["arsenal"]

        with patch("app.routers.wars.time") as clock:
            clock.time.return_value = 1000
            revision = state()["revision"]
            self.assertEqual(self.cast("rage").status_code, 409)
            self.assertEqual(self.cast("defensive_wall", name="mate").status_code, 403)
            first = self.cast("recon", revision=revision).json()
            self.assertEqual(self.cast("recon", name="mate", revision=revision).json(), first)
            self.assertEqual(self.cast("defensive_wall", revision=revision).status_code, 409)
            self.assertEqual(state()["mana"], 90)
            self.assertEqual(state("beta")["mana"], 100)
            self.assertEqual(state("beta")["revision"], revision)
            self.assertIsNone(self.client.get(self.url).json()["arsenal"])
            self.assertNotIn("arsenal", self.client.get(self.url + "/broadcast").json())
            self.war_ref.update({"status": "battle"})
            clock.time.return_value = 1014.99
            self.assertEqual(self.cast("recon", 2).status_code, 409)
            clock.time.return_value = 1015
            self.cast("recon", 2).raise_for_status()
            self.assertEqual(state()["rules"]["recon"]["charges"], 1)
            self.cast("freeze").raise_for_status()
            clock.time.return_value = 1060
            self.assertEqual(self.cast("freeze", 2).status_code, 409)
            self.assertEqual(state()["mana"], 55)
            self.war_ref.update({"war_size": 15})
            self.assertEqual(state()["mana"], 255)
            self.assertEqual(state()["rules"]["freeze"]["charges"], 2)

    def test_simultaneous_clan_spells_cannot_overspend(self):
        self.war_ref.update({"status": "battle"})
        for kind in ("defensive_wall", "freeze", "rage", "recon"):
            self.cast(kind).raise_for_status()
        self.assertEqual(self.call("alpha").json()["arsenal"]["mana"], 20)
        with ThreadPoolExecutor(max_workers=2) as pool:
            futures = [pool.submit(self.cast, "time_warp", slot, name) for slot, name in ((1, "alpha"), (2, "mate"))]
            self.assertEqual(sorted(f.result().status_code for f in futures), [200, 409])
        self.assertEqual(self.call("mate").json()["arsenal"]["mana"], 0)
        self.assertEqual(len(self.war_ref.get().to_dict()["spells"]), 5)
        with patch("app.routers.wars.time") as clock:
            clock.time.return_value = datetime.now(timezone.utc).timestamp() + 60
            self.assertEqual(self.cast("rage", 3).status_code, 409)

    def test_spell_judging_in_both_cast_orders_and_legacy_wars(self):
        from app.models.schemas import TestResult
        from app.routers.problems import ensure_seeded_problems
        ensure_seeded_problems()
        self.client = TestClient(app, client=("spell-judge", 50000))

        trap = {"trap_name": "Duplicate", "input": "9,9\n18", "expected_output": "0,1", "slot_position": 1}
        self.call("beta", "POST", "/defense-traps", json=trap).raise_for_status()
        original = self.war_ref.get().to_dict()
        problem = get_db().collection("problems").document("prob_two_sum").get().to_dict()
        limit = problem["time_limit_ms"] + 500

        for reverse, legacy in ((False, False), (True, False), (True, True)):
            self.war_ref.set({**original, "status": "battle", "spell_version": None if legacy else 1})
            order = ["time_warp", "rage", "defensive_wall", "freeze"]
            for kind in reversed(order) if reverse else order:
                self.cast(kind, name="beta" if kind == "defensive_wall" else "alpha").raise_for_status()
            arsenal = self.call("alpha").json()["arsenal"]
            if legacy:
                self.assertIsNone(arsenal)
            else:
                preview = arsenal["rules"]["freeze"]["effects"]["1"]
                self.assertIn("blocks Freeze", preview)
                self.assertIn("50% of the extended limit", preview)

            async def execute(**kwargs):
                cases = kwargs["test_cases"]
                self.assertEqual(len(cases), len(problem["test_cases"]) + int(not legacy))
                self.assertEqual(kwargs["time_limit_ms"], limit)
                return [TestResult(test_case_index=i, passed=True) for i in range(len(cases))], limit // 2, 0

            with patch("app.routers.submissions.execute_in_sandbox", side_effect=execute):
                response = self.client.post("/api/submissions", headers={"Authorization": f"Bearer {self.warriors['alpha']}"},
                    json={"problem_id": "prob_two_sum", "source_code": "pass", "war_id": self.war["war_id"], "target_slot": 1})
                self.assertEqual(response.status_code, 201, response.text)
                self.assertEqual(response.json()["stars_earned"], 3)
                self.assertEqual(response.json()["third_star_time_ms"], limit / 2)
                modifiers = self.war_ref.get().to_dict()["attacks"][-1]["active_modifiers"]
                self.assertEqual(set(modifiers), {"time_warp", "rage", "defensive_wall"} | ({"freeze"} if legacy else set()))
                self.assertNotIn("active_modifiers", self.client.get(self.url + "/broadcast").text)

    def test_spell_review_versioned_cost_and_observed_outcomes(self):
        from app.services.defense import spell_review
        war = self.war_ref.get().to_dict()
        a, b = war["clan_a_id"], war["clan_b_id"]
        first = {"submission_id": "1", "attacker_clan_id": a, "stars_earned": 2,
                 "active_modifiers": ["rage", "defensive_wall"]}
        war.update(spell_version=1, spells=[{"cast_by_clan": a, "spell_type": "recon"},
                   {"cast_by_clan": b, "spell_type": "defensive_wall"}], attacks=[first, first,
                   {"submission_id": "2", "attacker_clan_id": b, "stars_earned": 1}])
        for clan, cost, kind in ((a, 10, "rage"), (b, 25, "defensive_wall")):
            report = spell_review(war, clan)
            self.assertEqual(report["mana_spent"], cost)
            self.assertEqual(report["outcomes"], {kind: {"attempts": 1, "stars": 2}})
            self.assertEqual(report["missing"], 1)
        for version in (None, 99):
            self.assertIsNone(spell_review({**war, "spell_version": version}, a)["mana_spent"])

    def test_private_defense_review_and_tied_authors(self):
        from app.services.defense import trap_outcomes
        from app.models.schemas import TestResult, SubmissionStatus
        trap = {"input": "private-example", "expected_output": "private-answer", "trap_name": "Sentinel",
                "slot_position": 1}
        for name in ("beta", "alpha"):
            self.call(name, "POST", "/defense-traps", json=trap).raise_for_status()
        war = self.war_ref.get().to_dict()
        base = next(b for b in war["problems"] if b["assigned_to_clan"] == war["clan_a_id"] and b["slot_position"] == 1)
        first = base["defense_traps"][0]
        second = {**first, "trap_id": "ally-trap", "created_by": self.warriors["mate"]}
        base["defense_traps"].append(second)
        hit = {"attacker_clan_id": war["clan_b_id"], "attacker_uid": self.warriors["beta"], "target_position": 1,
               "problem_id": base["problem_id"], "submission_id": "one",
               "stars_earned": 0, "destruction_pct": 0, "trap_outcomes": {first["trap_id"]: "failed", "ally-trap": "failed"}}
        outcomes = trap_outcomes([first], [second], 1, [TestResult(test_case_index=1, passed=False,
            verdict=SubmissionStatus.COMPILATION_ERROR)])
        self.assertEqual(outcomes, {first["trap_id"]: "bypassed", "ally-trap": "unexecuted"})
        old = {**hit, "submission_id": "old"}
        del old["trap_outcomes"]
        self.war_ref.update({"problems": war["problems"], "status": "battle", "attacks": [hit, hit, old]})
        self.assertIsNone(self.call("mate").json()["defense_review"])
        self.war_ref.update({"status": "ended", "elo_settled": True})
        report = self.call("mate").json()["defense_review"]
        self.assertEqual(report["winners"], sorted([self.warriors["alpha"], self.warriors["mate"]]))
        self.assertEqual((report["missing"], report["stops"]), (1, 1))
        self.assertTrue(all(t["failed"] == 1 for t in report["traps"]))
        self.assertNotIn("private-example", str(report))
        self.assertEqual(self.call("beta").json()["defense_review"]["winners"], [])
        self.assertIsNone(self.client.get(self.url).json()["defense_review"])
        broadcast = self.client.get(self.url + "/broadcast").json()
        self.assertNotIn("defense_review", broadcast)
        self.assertNotIn("trap_outcomes", str(broadcast))
