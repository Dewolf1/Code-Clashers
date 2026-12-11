import unittest
from uuid import uuid4
from fastapi.testclient import TestClient
from app.main import app
from app.utils.firebase_admin import get_db


class SocialTests(unittest.TestCase):
    def setUp(self):
        self.clients = {}
        for _ in range(3):
            uid = "dev_social_" + uuid4().hex
            client = TestClient(app, headers={"Authorization": "Bearer " + uid})
            client.get("/api/auth/me").raise_for_status()
            self.clients[uid] = client
        self.a, self.b, self.c = self.clients

    def act(self, sender, kind, peer, **extra):
        return self.clients[sender].post("/api/social", json=dict(kind=kind, peer=peer, **extra))

    def friends(self):
        a, b = self.a, self.b
        self.act(a, "request", b).raise_for_status()
        self.assertEqual(self.act(b, "request", a).status_code, 409)
        self.assertEqual(self.act(a, "accept", b).status_code, 409)
        self.act(b, "accept", a).raise_for_status()

    def test_conversation_permissions_and_read(self):
        a, b, c = self.a, self.b, self.c
        self.assertEqual(self.act(a, "message", b, text="no").status_code, 403)
        self.friends()
        self.assertEqual(self.act(a, "message", b, text="  ").status_code, 422)
        self.act(a, "message", b, text="hello").raise_for_status()
        path = "/api/social/messages/" + a
        self.assertEqual(self.clients[c].get(path).status_code, 403)
        self.assertEqual(self.clients[b].get(path).json()[0]["text"], "hello")
        notice = self.clients[b].get("/api/social").json()["notifications"][0]
        self.assertFalse(notice["read"])
        self.act(b, "read", "", ids=[notice["id"]]).raise_for_status()
        self.assertTrue(self.clients[b].get("/api/social").json()["notifications"][0]["read"])
        self.act(b, "remove", a).raise_for_status()
        self.assertEqual(self.clients[b].get(path).status_code, 403)

    def test_invite_rechecks_membership(self):
        self.friends()
        a, b = self.a, self.b
        clan = self.clients[a].post("/api/clans",json={"name":"Aurora Guild"}).json()["clan_id"]
        self.act(a, "invite", b).raise_for_status()
        self.assertEqual(self.act(a, "invite", b).status_code, 409)
        ref = get_db().collection("clans").document(clan)
        ref.update({"tournament_id": "blitz"})
        self.assertEqual(self.act(b,"join",a).status_code,409)
        ref.update({"tournament_id": None})
        self.act(b,"join",a).raise_for_status()
        self.assertEqual(self.clients[b].get("/api/auth/me").json()["clan_id"], clan)
        self.assertEqual(ref.get().to_dict()["member_count"],2)

    def test_search_and_cancel(self):
        a, b = self.a, self.b
        result = self.clients[a].get("/api/social/players",params={"q":b.upper()}).json()
        self.assertEqual([row["uid"] for row in result], [b])
        self.assertNotIn("email", result[0])
        self.act(a,"request",b).raise_for_status()
        self.act(a,"cancel",b).raise_for_status()
        self.assertFalse(self.clients[b].get("/api/social").json()["incoming"])
