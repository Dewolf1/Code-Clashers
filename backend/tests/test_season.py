import unittest
import uuid
from datetime import timedelta
from unittest.mock import patch

from fastapi.testclient import TestClient
from app.main import app
from app.routers.season import START, END, season_progress
from app.utils.firebase_admin import get_db


class SeasonTests(unittest.TestCase):
    def setUp(self):
        self.uid = "dev_snow_" + uuid.uuid4().hex
        self.client = TestClient(app, headers={"Authorization": "Bearer " + self.uid})
        self.client.get("/api/auth/me").raise_for_status()
        clock = patch("app.routers.season.datetime", wraps=type(START))
        self.clock = clock.start()
        self.addCleanup(clock.stop)
        self.clock.now.return_value = START + timedelta(days=10)

    def solve(self, day=0, pid="one"):
        return dict(user_uid=self.uid, status="accepted", problem_id=pid, language="python",
                    submitted_at=(START + timedelta(days=day)).isoformat())

    def test_bounds_and_duplicates(self):
        records = [self.solve(-1), self.solve(), self.solve(), self.solve(1), self.solve(12),
                   dict(self.solve(2), status="wrong_answer")]
        self.assertEqual(season_progress(records, self.clock.now())["xp"], 150)
        self.assertEqual(season_progress([dict(self.solve(), submitted_at=END)], END)["xp"], 0)
        self.assertEqual(season_progress([self.solve(i, str(i)) for i in range(4)], END)["xp"], 500)

    def test_claim_equip_and_expiry(self):
        post = self.client.post
        self.assertEqual(post("/api/shop/lynx/unlock").status_code, 403)
        self.assertEqual(post("/api/season/claim/lynx").status_code, 403)
        self.assertEqual(post("/api/season/claim/warden").status_code, 403)
        self.assertEqual(post("/api/season/claim/unknown").status_code, 404)
        self.assertEqual(post("/api/season/claim/snow").json()["gold"], 300)
        get_db().collection("submissions").document(uuid.uuid4().hex).set(self.solve())
        for _ in range(2):
            self.assertEqual(post("/api/season/premium").json()["gold"], 50)
            self.assertEqual(post("/api/season/claim/halo").json()["xp"], 100)
        self.assertEqual(post("/api/season/claim/starfall").status_code, 403)
        self.assertEqual(self.client.get("/api/shop").json()["gold"], 50)
        self.clock.now.return_value = END
        self.assertEqual(post("/api/season/claim/lynx").status_code, 409)
        post("/api/shop/halo/equip").raise_for_status()
        profile = self.client.get("/api/leaderboard/users/" + self.uid).json()
        self.assertEqual(profile["cosmetics"]["frame"]["id"], "halo")
        other = self.client.get("/api/season", headers={"Authorization":"Bearer dev_" + uuid.uuid4().hex}).json()
        self.assertFalse(other["premium"])
        self.assertFalse(other["tiers"][1]["premium"]["claimed"])

    def test_insufficient_gold(self):
        self.client.post("/api/shop/owl/unlock").raise_for_status()
        self.assertEqual(self.client.post("/api/season/premium").status_code, 409)
        self.assertEqual(self.client.get("/api/shop").json()["gold"], 180)
