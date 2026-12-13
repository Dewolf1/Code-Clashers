"""Local restart, transaction and game recovery checks using private temporary files."""
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import patch

from fastapi.testclient import TestClient
from app.main import app
from app.utils import firebase_admin
from app.utils.sqlite_store import SqliteFirestoreClient


class LocalSaveTests(TestCase):
    def setUp(self):
        directory = TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.path = Path(directory.name) / "game.db"
        self.db = SqliteFirestoreClient(self.path)

    def test_queries_reopen_and_deletion(self):
        teams = self.db.collection("clans")
        for name, elo in (("A", 1200), ("B", 1350), ("C", 900)):
            teams.document(name).set({"elo": elo, "id": name, "nested": {"items": []}})
        query = teams.where("id", "in", ["A", "B"]).order_by("elo", "DESCENDING").limit(1)
        self.assertEqual([doc.id for doc in query.stream()], ["B"])
        query.document("B").update({"elo": 1100})
        self.assertEqual([doc.id for doc in query.stream()], ["A"])
        reopened = SqliteFirestoreClient(self.path).collection("clans")
        self.assertEqual(reopened.document("B").get().to_dict()["nested"], {"items": []})
        reopened.document("B").delete()
        self.assertFalse(teams.document("B").get().exists)

    def test_partial_write_rolls_back(self):
        ref = self.db.collection("wallet").document("player")
        ref.set({"gold": 300})

        def purchase(read, save):
            save(ref, {"gold": 0})
            save(self.db.collection("inventory").document("player"), {"invalid": object()})

        with self.assertRaises(TypeError):
            firebase_admin.run_atomic(self.db, purchase)
        self.assertEqual(ref.get().to_dict()["gold"], 300)
        self.assertFalse(self.db.collection("inventory").document("player").get().exists)

    def test_concurrent_spending(self):
        self.db.collection("wallet").document("player").set({"gold": 100})
        clients = [self.db, SqliteFirestoreClient(self.path)]

        def buy(db):
            ref = db.collection("wallet").document("player")

            def spend(read, save):
                gold = read(ref).to_dict()["gold"]
                if gold < 100:
                    return False
                save(ref, {"gold": gold - 100})
                return True

            return firebase_admin.run_atomic(db, spend)

        with ThreadPoolExecutor(2) as executor:
            self.assertCountEqual(executor.map(buy, clients), [True, False])

    def test_gameplay_survives_reopen(self):
        def client(uid):
            c = TestClient(app, headers={"Authorization": "Bearer " + uid})
            self.addCleanup(c.close)
            c.get("/api/auth/me").raise_for_status()
            return c

        a, b = "dev_ember", "dev_river"
        with patch.object(firebase_admin, "_db", self.db):
            one, two = client(a), client(b)
            one.post("/api/clans",json={"name":"Winter Court"}).raise_for_status()
            one.post("/api/tournaments/blitz/join").raise_for_status()
            one.post("/api/social",json={"kind":"request","peer":b}).raise_for_status()
            two.post("/api/social",json={"kind":"accept","peer":a}).raise_for_status()
            one.post("/api/social",json={"kind":"message","peer":b,"text":"Ready?"}).raise_for_status()
            one.get("/api/problems/prob_valid_palindrome").raise_for_status()
            code = "s=''.join(c.lower() for c in input() if c.isalnum());print(str(s==s[::-1]).lower())"
            attempt = one.post("/api/submissions",json={"problem_id":"prob_valid_palindrome",
                                                        "source_code":code,"language":"python"})
            self.assertEqual(attempt.json()["status"], "accepted")
            one.post("/api/quests/claim", json={"reward_ids":["first"]}).raise_for_status()
            one.post("/api/shop/owl/unlock").raise_for_status()
            one.post("/api/shop/owl/equip").raise_for_status()
            one.post("/api/duels",json={"kind":"queue"}).raise_for_status()
            game = two.post("/api/duels",json={"kind":"queue"}).json()["game"]
            # Simulate a previously activated pass even when running after season close.
            self.db.collection("progression").document(a).update({"frostfall_premium":True})

        with patch.object(firebase_admin, "_db", SqliteFirestoreClient(self.path)):
            one, two = client(a), client(b)
            self.assertEqual(one.get("/api/submissions/practice").json()["entries"][0]["solved"], True)
            self.assertEqual(one.post("/api/quests/claim",json={"reward_ids":["first"]}).json()["gained"],0)
            self.assertTrue(one.get("/api/season").json()["premium"])
            self.assertEqual(one.get("/api/shop").json()["equipped"]["avatar"]["id"],"owl")
            self.assertEqual(one.get("/api/shop").json()["gold"],280)
            self.assertIn(a,two.get("/api/social").json()["friends"])
            self.assertEqual(two.get("/api/social/messages/"+a).json()[0]["text"],"Ready?")
            self.assertEqual(one.get("/api/wars/lobby").json()["clan"]["name"],"Winter Court")
            self.assertTrue(one.get("/api/tournaments").json()["events"][1]["mine"])
            self.assertEqual(one.get("/api/duels").json()["game"]["id"],game["id"])
            game["players"][0].update(best=2, attempts=1)
            self.db.collection("duels").document(game["id"]).update({
                "ends":(datetime.now(timezone.utc)-timedelta(seconds=1)).isoformat(), "players":game["players"]})
            self.assertEqual(two.get("/api/duels").json()["game"]["winner"],a)

        with patch.object(firebase_admin, "_db", SqliteFirestoreClient(self.path)):
            one = client(a)
            self.assertEqual(one.get("/api/duels").json()["game"]["reason"],"timeout")
            self.assertEqual(one.get("/api/shop").json()["gold"],355)

    def test_clanmates_resume_persisted_map_and_phase(self):
        def headers(uid):
            return {"Authorization": f"Bearer dev_{uid}"}

        with patch.object(firebase_admin, "_db", self.db), TestClient(app) as client:
            for leader in ("ember", "river"):
                created = client.post("/api/clans", json={"name": leader}, headers=headers(leader))
                created.raise_for_status()
                clan_id = created.json()["clan_id"]
                if leader == "ember":
                    active_url = f"/api/wars/active/{clan_id}"
                for slot in range(4):
                    client.post(f"/api/clans/{clan_id}/join", headers=headers(f"{leader}{slot}")).raise_for_status()
                match = client.post("/api/wars/search", json={"war_size": 5}, headers=headers(leader))
                match.raise_for_status()

            war_id = match.json()["war_id"]
            room_url = f"/api/wars/{war_id}"
            initial = client.get(room_url, headers=headers("ember")).json()
            self.assertEqual(initial["status"], "preparation")
            self.assertEqual(len(initial["problems"]), 10)
            elapsed = (datetime.now(timezone.utc) - timedelta(seconds=1)).isoformat()
            self.db.collection("wars").document(war_id).update({"preparation_end": elapsed})

        for warrior in ("ember0", "ember"):
            reopened = SqliteFirestoreClient(self.path)
            with patch.object(firebase_admin, "_db", reopened), TestClient(app, headers=headers(warrior)) as client:
                active = client.get(active_url).json()
                self.assertEqual((active["war_id"], active["status"]), (war_id, "battle"))
                self.assertEqual(client.get(room_url).json()["problems"], initial["problems"])
                saved = reopened.collection("wars").document(war_id).get().to_dict()
                self.assertEqual(saved["status"], "battle")

        with patch.object(firebase_admin, "_db", self.db), TestClient(app) as client:
            self.db.collection("wars").document(war_id).update({"battle_end": elapsed})
            for warrior in ("ember0", "ember"):
                self.assertIsNone(client.get(active_url, headers=headers(warrior)).json())
            self.assertEqual(client.get(room_url).json()["status"], "ended")
