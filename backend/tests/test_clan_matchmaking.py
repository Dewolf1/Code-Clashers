"""Integration coverage for the clan lobby and the two-sided queue handoff."""

import unittest
from uuid import uuid4

from fastapi.testclient import TestClient

from app.main import app


class TestClanMatchmaking(unittest.TestCase):
    def test_invite_queue_cancel_and_match(self):
        client = TestClient(app)
        suffix = uuid4().hex[:8]

        def auth(name):
            return {"Authorization": f"Bearer dev_{name}_{suffix}"}

        alpha, beta = auth("alpha"), auth("beta")
        clans = []
        for name, leader in (("Alpha", alpha), ("Beta", beta)):
            created = client.post("/api/clans", json={"name": name}, headers=leader)
            self.assertEqual(created.status_code, 201, created.text)
            clans.append(created.json()["clan_id"])

        self.assertEqual(client.post("/api/wars/search", json={"war_size": 6}, headers=alpha).status_code, 422)
        self.assertEqual(client.post("/api/wars/search", json={"war_size": 5}, headers=alpha).status_code, 400)

        invite = client.post(f"/api/clans/{clans[0]}/invite-link", headers=alpha).json()["invite_code"]
        for side, clan_id in enumerate(clans):
            for slot in range(4):
                member = auth(f"member{side}{slot}")
                url = f"/api/clans/{clan_id}/join"
                joined = client.get(f"/api/clans/join?code={invite}", headers=member) if side == slot == 0 else client.post(url, headers=member)
                self.assertEqual(joined.status_code, 200, joined.text)

        queue = client.post("/api/wars/search", json={"war_size": 5}, headers=alpha)
        self.assertEqual(queue.json()["status"], "searching")
        lobby = client.get("/api/wars/lobby", headers=auth("member00")).json()
        self.assertEqual(lobby["queue"]["war_size"], 5)
        self.assertTrue(lobby["queue"]["started_at"])
        self.assertEqual(len(lobby["roster"]), 5)
        self.assertEqual(client.post("/api/wars/cancel-search", headers=auth("member00")).status_code, 403)

        self.assertEqual(client.post("/api/wars/cancel-search", headers=alpha).json()["status"], "search_cancelled")
        self.assertIsNone(client.get("/api/wars/lobby", headers=alpha).json()["queue"])
        self.assertEqual(client.post("/api/wars/search", json={"war_size": 5}, headers=alpha).json()["status"], "searching")
        result = client.post("/api/wars/search", json={"war_size": 5}, headers=beta)
        self.assertEqual(result.status_code, 200, result.text)
        self.assertEqual(result.json()["status"], "matched")

        for banner in result.json()["war"]["matchup"].values():
            self.assertEqual(set(banner), {"badge", "elo", "streak", "names", "count"})
            self.assertEqual(banner["count"], 5)
            self.assertLessEqual(len(banner["names"]), 3)
        war_id = result.json()["war_id"]
        for leader in (alpha, beta):
            lobby = client.get("/api/wars/lobby", headers=leader).json()
            self.assertIsNone(lobby["queue"])
            self.assertEqual(lobby["war"]["war_id"], war_id)
            self.assertEqual(lobby["war"]["status"], "preparation")
            self.assertEqual(len(client.get(f"/api/wars/{war_id}", headers=leader).json()["problems"]), 10)

        cancelled = client.post("/api/wars/cancel-search", headers=alpha).json()
        self.assertEqual(cancelled, {"status": "matched", "war_id": war_id})
