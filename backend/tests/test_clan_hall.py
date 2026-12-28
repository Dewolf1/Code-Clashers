import unittest
from concurrent.futures import ThreadPoolExecutor
from uuid import uuid4

from fastapi.testclient import TestClient

from app.main import app
from app.services.clan_hall import clan_hall, war_honors
from app.utils.firebase_admin import get_db


class ClanHallTests(unittest.TestCase):
    def setUp(self):
        self.db = get_db()
        self.client = TestClient(app)
        suffix = uuid4().hex
        self.a, self.b = "a" + suffix, "b" + suffix
        self.leader, self.mate = "dev_captain" + suffix, "dev_mate" + suffix
        for uid, role in ((self.leader, "elder"), (self.mate, "member")):
            self.db.collection("users").document(uid).set({"uid": uid, "clan_id": self.a, "clan_role": role})
        self.ref = self.db.collection("clans").document(self.a)
        self.ref.set({"name": "Ash", "member_uids": [self.leader, self.mate], "clan_trophies": 7})
        self.url = "/api/clans/" + self.a + "/hall"
        self.war = {"war_id": "w" + suffix, "clan_a_id": self.a, "clan_b_id": self.b,
                    "clan_a_name": "Ash", "clan_b_name": "Ice", "war_size": 5, "status": "ended",
                    "winner_clan_id": self.a, "clan_a_stars": 0, "clan_b_stars": 0, "problems": [],
                    "battle_end": "2027-01-31T23:59:59Z"}

    def test_concurrent_settlement_and_legacy_equip(self):
        war_ref = self.db.collection("wars").document(self.war["war_id"])
        war_ref.set(self.war)
        url = "/api/wars/" + self.war["war_id"]
        with ThreadPoolExecutor(2) as pool:
            for result in pool.map(lambda _: self.client.get(url), range(2)):
                result.raise_for_status()
        self.assertEqual(self.ref.get().to_dict()["clan_trophies"], 10)
        self.assertIn(self.a, war_ref.get().to_dict()["hall_awards"])
        old = {**self.war, "war_id": self.war["war_id"] + "old", "elo_settled": True, "winner_clan_id": None,
               "battle_end": "2027-02-01T00:00:00Z"}
        self.db.collection("wars").document(old["war_id"]).set(old)
        self.db.collection("wars").document(old["war_id"]+"demo").set({**old, "war_id": "demo_war"})
        hall = self.client.get(self.url).json()
        self.assertEqual((hall["xp"], hall["war_trophies"], hall["streak"]), (175, 4, 0))
        self.assertEqual([r["season"] for r in hall["records"]], ["2027-02", "2026-12"])
        self.assertIsNone(hall["records"][1]["replay"])
        self.assertEqual(self.ref.get().to_dict()["clan_trophies"], 10)
        def equip(uid, item):
            return self.client.put(self.url + "/equip/" + item, headers={"Authorization": "Bearer " + uid})
        self.assertEqual(equip(self.mate, "cup-2026-12").status_code, 403)
        self.assertEqual(equip(self.leader, "citadel").status_code, 409)
        equip(self.leader, "cup-2026-12").raise_for_status()
        self.assertEqual(self.client.get(self.url).json()["equipped"]["trophy"], "cup-2026-12")
        self.ref.update({"member_uids": [self.mate]})
        self.assertEqual(equip(self.leader, "keep").status_code, 403)

    def test_shared_mvps_replay_and_permanent_streak_unlock(self):
        self.war.update(contributions=[{"uid": uid, "name": uid, "clan_id": self.a, "stars": 2}
                                       for uid in ("Zephyr", "Ash")],
                        attacks=[{"submitted_at": "2027-01-31T20:02:00Z", "submission_id": "last"}])
        row = war_honors(self.war, self.a)
        self.assertEqual([r["name"] for r in row["mvps"]], ["Ash", "Zephyr"])
        self.assertEqual(row["replay"], "last")
        same_time = self.war["attacks"][0]["submitted_at"]
        self.war["spells"] = [{"spell_type": "recon", "created_at": same_time},
                              {"spell_type": "rage", "created_at": same_time}]
        self.assertEqual(war_honors(self.war, self.a)["replay"], "spell-0")
        hall = clan_hall([row, row, row, {**row, "outcome": "loss", "xp": 50}], {})
        self.assertEqual((hall["best_streak"], hall["streak"], hall["level"]), (3, 0, 2))
        self.assertTrue(next(i["unlocked"] for i in hall["items"] if i["id"] == "brazier"))
