import uuid
import unittest
from fastapi.testclient import TestClient
from app.main import app
from app.utils.firebase_admin import get_db


class ShopTests(unittest.TestCase):
    def setUp(self):
        self.uid = "dev_shop_" + uuid.uuid4().hex
        self.client = TestClient(app, headers={"Authorization": "Bearer " + self.uid})
        self.client.get("/api/auth/me").raise_for_status()

    def test_purchase_and_profile(self):
        self.assertEqual(self.client.post("/api/shop/owl/equip").status_code, 403)
        self.assertEqual(self.client.post("/api/shop/unknown/unlock").status_code, 404)
        self.assertEqual(self.client.post("/api/shop/solar/unlock").status_code, 409)
        for _ in range(2):
            result = self.client.post("/api/shop/owl/unlock").json()
            self.assertEqual(result["gold"], 180)
            self.assertEqual(result["equipped"]["avatar"]["id"], "fox")
        self.client.post("/api/shop/owl/equip").raise_for_status()
        self.client.post("/api/shop/frost/unlock").raise_for_status()
        self.client.post("/api/shop/frost/equip").raise_for_status()
        profile = self.client.get("/api/leaderboard/users/" + self.uid).json()
        self.assertEqual(profile["cosmetics"]["avatar"]["id"], "owl")
        self.assertEqual(profile["cosmetics"]["frame"]["id"], "frost")
        self.assertNotIn("owned", profile)
        other = self.client.get("/api/shop", headers={"Authorization": "Bearer dev_other_" + uuid.uuid4().hex}).json()
        self.assertEqual(other["gold"], 300)
        self.assertNotIn("owl", other["owned"])

    def test_gold_tracks_claimed_xp(self):
        ref = get_db().collection("progression").document(self.uid)
        ref.set({"xp": 300, "claimed": ["first"]})
        self.assertEqual(self.client.post("/api/shop/dragon/unlock").json()["gold"], 0)
        self.assertEqual(ref.get().to_dict()["xp"], 300)
        ref.set({"xp": 350}, merge=True)
        self.assertEqual(self.client.get("/api/shop").json()["gold"], 50)
