"""Verify ELO-first standings and result perspective for public player profiles."""

from datetime import datetime, timezone
import unittest
from uuid import uuid4

from fastapi.testclient import TestClient

from app.main import app
from app.services.elo import build_elo_snapshot
from app.utils.firebase_admin import get_db


class TestCompetitiveProfiles(unittest.TestCase):
    def test_standings_use_elo_and_assign_shared_ranks(self):
        db = get_db()
        client = TestClient(app)
        suffix = uuid4().hex[:6]
        for area, route, rating, trophies, name_field in (
            ("users", "users", "elo_rating", "trophies", "username"),
            ("clans", "clans", "clan_elo", "clan_trophies", "name"),
        ):
            with self.subTest(area=area):
                for name, value, count in (("First", 4200, 0), ("Tied", 4200, 1), ("Third", 4000, 9000)):
                    doc_id = f"{area}-{name}-{suffix}"
                    db.collection(area).document(doc_id).set({name_field: name, rating: value, trophies: count})
                entries = client.get(f"/api/leaderboard/{route}?limit=3").json()
                self.assertEqual([entry["name"] for entry in entries], ["First", "Tied", "Third"])
                self.assertEqual([entry["rank"] for entry in entries], [1, 1, 3])

    def test_recent_wars_keep_original_clan_and_do_not_expose_private_fields(self):
        db = get_db()
        client = TestClient(app)
        suffix = uuid4().hex[:6]
        uid, old_clan, new_clan, war_id = [f"{key}-{suffix}" for key in ("player", "old", "new", "war")]
        ended = datetime.now(timezone.utc).isoformat()
        db.collection("clans").document(new_clan).set({"name": "New Clan", "tag": "#NEW"})
        db.collection("users").document(uid).set({
            "username": "History Player", "email": "private@example.test", "clan_id": new_clan,
            "elo_rating": 1458, "elo_history": [build_elo_snapshot(ended, 1458, 8, war_id)],
        })
        db.collection("wars").document(war_id).set({
            "war_id": war_id, "status": "ended", "battle_end": ended,
            "clan_a_name": "Prior Clan", "clan_b_name": "Rivals", "winner_clan_id": old_clan,
            "clan_a_stars": 3, "clan_b_stars": 0,
            "contributions": [{"uid": uid, "clan_id": old_clan}],
        })
        response = client.get(f"/api/leaderboard/users/{uid}")
        self.assertEqual(response.status_code, 200, response.text)
        profile = response.json()
        self.assertNotIn("email", profile)
        self.assertEqual(profile["clan_name"], "New Clan")
        self.assertEqual(profile["recent_wars"][0]["outcome"], "win")
        self.assertEqual(profile["recent_wars"][0]["elo_delta"], 8)
        self.assertFalse(profile["recent_wars"][0]["can_view"])
        self.assertEqual(profile["recent_wars"][0]["clan_a_name"], "Prior Clan")
        self.assertEqual(client.get(f"/api/leaderboard/users/missing-{suffix}").status_code, 404)
        self.assertEqual(client.get("/api/wars/history").status_code, 200)
