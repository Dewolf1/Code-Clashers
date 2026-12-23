"""Exercise preparation permissions, clan visibility, and the phase boundary."""

from datetime import datetime, timedelta, timezone
import unittest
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
                "clan_id": f"clan_{team}_{self.suffix}", "name": team.title(),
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
