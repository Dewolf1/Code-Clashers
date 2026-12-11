import unittest
from datetime import datetime, timedelta, timezone
from uuid import uuid4

from fastapi.testclient import TestClient
from app.main import app
from app.utils.firebase_admin import get_db


class DuelTests(unittest.TestCase):
    def setUp(self):
        self.clients = {}
        for _ in range(3):
            uid = "dev_" + uuid4().hex
            self.clients[uid] = TestClient(app, headers={"Authorization":"Bearer " + uid})
            self.clients[uid].get("/api/auth/me").raise_for_status()
        self.a, self.b, self.c = self.clients

    def act(self, player, kind, **kwargs):
        return self.clients[player].post("/api/duels", json=dict(kind=kind, **kwargs))

    def state(self, player):
        return self.clients[player].get("/api/duels").json()

    def submit(self, player, game, code):
        return self.clients[player].post("/api/submissions", json=dict(
            duel_id=game["id"], problem_id=game["problem_id"], source_code=code, language="python"))

    def test_friend_duel(self):
        a,b,c = self.a,self.b,self.c
        self.assertEqual(self.act(a,"invite",peer=b).status_code,403)
        for sender,kind,peer in [(a,"request",b),(b,"accept",a)]:
            self.clients[sender].post("/api/social",json=dict(kind=kind,peer=peer)).raise_for_status()
        ticket = self.act(a,"invite",peer=b).json()["ticket"]
        self.assertEqual(self.act(c,"accept",id=ticket["id"]).status_code,409)
        game = self.act(b,"accept",id=ticket["id"]).json()["game"]
        self.assertEqual(self.submit(c,game,"print(0)").status_code,403)
        self.assertEqual(self.submit(a,dict(game,problem_id="prob_min_window"),"print(0)").status_code,409)
        self.submit(a,game,"print('oops')").raise_for_status()
        rival = self.state(b)["game"]["players"][0]
        self.assertEqual(rival["attempts"],1)
        self.assertNotIn("submission",rival)
        code = """a=list(map(int,input().split(',')))
t=int(input())
for i,x in enumerate(a):
    if t-x in a[i+1:]:
        print(i,a.index(t-x,i+1),sep=',')
        break""" if game["problem_id"] == "prob_two_sum" else "s=''.join(x.lower() for x in input() if x.isalnum());print(str(s==s[::-1]).lower())"
        self.assertEqual(self.submit(b,game,code).json()["status"],"accepted")
        self.assertEqual(self.state(a)["game"]["winner"],b)
        self.assertEqual(self.submit(a,game,code).status_code,409)
        self.assertEqual(self.clients[b].get("/api/shop").json()["gold"],375)
        self.assertEqual(self.clients[b].get("/api/submissions/practice").json()["entries"],[])
        self.act(a,"dismiss",id=game["id"]).raise_for_status()
        self.assertIsNone(self.state(a)["game"])

    def test_queue_and_timeout(self):
        a,b,c=self.a,self.b,self.c
        t=self.act(a,"queue",difficulty="hard").json()["ticket"]
        self.act(a,"cancel",id=t["id"]).raise_for_status()
        self.assertIsNotNone(self.act(b,"queue",difficulty="hard").json()["ticket"])
        game=self.act(c,"queue",difficulty="hard").json()["game"]
        self.assertEqual(game["id"],self.state(b)["game"]["id"])
        ref=get_db().collection("duels").document(game["id"])
        ref.update({"ends":(datetime.now(timezone.utc)-timedelta(seconds=5)).isoformat()})
        self.assertEqual(self.state(b)["game"]["reason"],"timeout")
        self.assertIsNone(self.state(c)["game"]["winner"])
        self.assertEqual(self.state(c)["game"]["reward"],0)

    def test_forfeit(self):
        self.act(self.a,"queue",difficulty="medium").raise_for_status()
        game=self.act(self.b,"queue",difficulty="medium").json()["game"]
        self.act(self.a,"forfeit",id=game["id"]).raise_for_status()
        result=self.state(self.b)["game"]
        self.assertEqual(result["winner"],self.b)
        self.assertEqual(result["reward"],0)

    def test_timeout_prize_once_and_daily_limit(self):
        a,b=self.a,self.b
        for index in range(4):
            self.act(a,"queue").raise_for_status()
            game=self.act(b,"queue").json()["game"]
            ref=get_db().collection("duels").document(game["id"])
            game["players"][0].update(best=2, attempts=1)
            ref.update({"players":game["players"],"ends":(datetime.now(timezone.utc)-timedelta(seconds=1)).isoformat()})
            for uid in (a,b):
                result=self.state(uid)["game"]
                self.assertEqual(result["winner"],a)
                self.assertEqual(result["reward"],75 if index<3 else 0)
                self.act(uid,"dismiss",id=game["id"]).raise_for_status()
        self.assertEqual(self.clients[a].get("/api/shop").json()["gold"],525)
