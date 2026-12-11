from datetime import datetime, timedelta, timezone
import unittest
import uuid
from unittest.mock import patch

from fastapi.testclient import TestClient
from app.main import app
from app.utils.firebase_admin import MockFirestoreClient, get_db


class Cups(unittest.TestCase):
    def setUp(self):
        self.db = MockFirestoreClient()
        for module in ("tournaments", "wars", "auth", "clans", "shop", "problems", "submissions"):
            mock = patch("app.routers." + module + ".get_db", return_value=self.db)
            mock.start()
            self.addCleanup(mock.stop)
        self.clients = []
        for index in range(4):
            client = TestClient(app, headers={"Authorization": "Bearer dev_" + uuid.uuid4().hex})
            client.get("/api/auth/me").raise_for_status()
            client.post("/api/clans", json={"name": f"Team {index}"}).raise_for_status()
            self.clients.append(client)

    def test_clan_bracket(self):
        path = "/api/tournaments/blitz/"
        leader = self.clients[0]
        leader.post(path+"join").raise_for_status()
        self.assertEqual(leader.post(path+"join").status_code, 409)
        self.assertEqual(leader.post("/api/tournaments/crown/join").status_code, 409)
        leader.post(path+"leave").raise_for_status()
        for client in self.clients:
            result = client.post(path+"join")
            result.raise_for_status()
        cup = result.json()["events"][1]
        self.assertEqual(cup["status"], "live")
        self.assertEqual(leader.post(path+"claim").status_code, 403)
        for indexes in ([0, 1], [2]):
            for i in indexes:
                war = self.db.collection("wars").document(cup["matches"][i]["war_id"])
                past = (datetime.now(timezone.utc)-timedelta(minutes=2)).isoformat()
                war.update({"preparation_end": past, "battle_end": past})
            cup = leader.get("/api/tournaments").json()["events"][1]
        self.assertEqual(cup["status"], "ended")
        self.assertEqual(cup["champion"], cup["teams"][0]["id"])
        self.assertEqual(self.clients[1].post(path+"claim").status_code, 403)
        for _ in range(2):
            self.assertEqual(leader.post(path+"claim").json()["gold"], 600)
        self.assertEqual(leader.get("/api/shop").json()["gold"], 600)
        leader.post("/api/tournaments/crown/join").raise_for_status()

    def test_solo(self):
        client = self.clients[0]
        path = "/api/tournaments/sprint/"
        client.post(path+"join").raise_for_status()
        self.assertEqual(client.post(path+"claim").status_code, 403)
        for pid, code in [
            ("prob_two_sum", """a=list(map(int,input().split(',')))
t=int(input())
for i,x in enumerate(a):
    if t-x in a[i+1:]:
        print(i,a.index(t-x,i+1),sep=',')
        break"""),
            ("prob_valid_palindrome", "s=''.join(x.lower() for x in input() if x.isalnum()); print(str(s==s[::-1]).lower())")
        ]:
            client.get("/api/problems/" + pid).raise_for_status()
            r = client.post("/api/submissions", json=dict(problem_id=pid, language="python", source_code=code))
            self.assertEqual(r.json()["status"], "accepted")
        self.assertEqual(client.post(path+"claim").json()["gold"], 450)
        self.assertEqual(self.clients[1].get("/api/tournaments").json()["events"][0]["status"], "open")
