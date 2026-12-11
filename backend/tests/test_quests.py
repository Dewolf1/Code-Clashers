import unittest
import uuid
from datetime import datetime, timedelta, timezone

from fastapi.testclient import TestClient

from app.main import app
from app.routers.quests import board
from app.utils.firebase_admin import get_db


class QuestTests(unittest.TestCase):
    def setUp(self):
        self.now = datetime.now(timezone.utc)
        self.uid = "dev_rewards_" + uuid.uuid4().hex
        self.headers = {"Authorization": "Bearer " + self.uid}
        self.client = TestClient(app)

    def record(self, days, pid="one", status="accepted"):
        return dict(user_uid=self.uid, problem_id=pid, language="python", status=status,
                    submitted_at=(self.now - timedelta(days=days)).isoformat())

    def test_streak_and_reset(self):
        records = [self.record(d) for d in (7, 6, 5, 2, 1, 1)]
        records.append(self.record(0, status="wrong_answer"))
        today = self.now.date()
        result = board(records, today)
        self.assertEqual((result["streak"], result["best"]), (2, 3))
        self.assertEqual([q["current"] for q in result["quests"]], [1, 0, 0])
        tomorrow = board(records, today + timedelta(days=1))
        self.assertEqual(tomorrow["streak"], 0)
        self.assertNotEqual(result["quests"][0]["id"], tomorrow["quests"][0]["id"])
        self.assertEqual(tomorrow["achievements"][1]["current"], 3)
        result = board(records + [self.record(0)] * 2, today)
        self.assertEqual(result["streak"], 3)
        self.assertEqual(result["quests"][2]["current"], 1)

    def test_claims(self):
        def claim(ids):
            return self.client.post("/api/quests/claim", headers=self.headers, json={"reward_ids": ids})

        self.assertEqual(claim(["first"]).status_code, 409)
        self.assertEqual(claim(["2001-01-01.deploy"]).status_code, 409)
        get_db().collection("submissions").document(uuid.uuid4().hex).set(self.record(0))
        data = self.client.get("/api/quests", headers=self.headers).json()
        deploy, solve, double = [q["id"] for q in data["quests"]]
        self.assertEqual(claim([deploy, double]).status_code, 409)
        self.assertEqual(claim([deploy, deploy]).json()["gained"], 25)
        receipt = claim([deploy, solve, "first"]).json()
        self.assertEqual((receipt["gained"], receipt["xp"], receipt["level"]), (175, 200, 2))
        self.assertEqual(claim([solve, "first"]).json()["gained"], 0)
        self.assertEqual(self.client.get("/api/quests", headers=self.headers).json()["xp"], 200)
        other = {"Authorization": "Bearer dev_other_" + uuid.uuid4().hex}
        self.assertEqual(self.client.get("/api/quests", headers=other).json()["xp"], 0)
