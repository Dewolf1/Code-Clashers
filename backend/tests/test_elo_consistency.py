"""
Tests for Issue #6:
- Consistent starting ELO (settings.DEFAULT_USER_ELO = 1200, DEFAULT_CLAN_ELO = 1000)
- Minimum ELO floor clamping (settings.MIN_ELO_FLOOR = 100)
- Upserting user profile stats in submissions.py when submitting before /auth/me
- Real ELO history snapshots appended on war conclusion (idempotent across repeat GETs)
"""

import unittest
import uuid
from datetime import datetime, timedelta, timezone

from fastapi.testclient import TestClient

from app.config import settings
from app.main import app
from app.services.elo import INITIAL_ELO, calculate_elo_change
from app.services.war_engine import war_engine
from app.utils.firebase_admin import get_db


class TestIssue6EloConsistency(unittest.TestCase):
    """End-to-end and unit tests verifying ELO consistency and real ELO history."""

    @classmethod
    def setUpClass(cls):
        cls.client = TestClient(app)

    def test_elo_floor_clamped_at_min_elo_floor(self):
        """calculate_elo_change and war_engine clamp ratings at settings.MIN_ELO_FLOOR."""
        winner_elo, loser_elo = calculate_elo_change(102.0, 102.0, k=32)
        self.assertEqual(winner_elo, 118)
        self.assertEqual(loser_elo, settings.MIN_ELO_FLOOR)

        a_elo, b_elo = war_engine.calculate_elo_change(
            clan_a_elo=101,
            clan_b_elo=120,
            winner_clan_id="clan_b",
            clan_a_id="clan_a",
            k_factor=32,
        )
        self.assertEqual(a_elo, settings.MIN_ELO_FLOOR)
        self.assertGreater(b_elo, 120)

    def test_auth_initializes_users_with_default_user_elo(self):
        """Both /auth/me and /auth/register initialize new users at DEFAULT_USER_ELO (1200)."""
        self.assertEqual(INITIAL_ELO, settings.DEFAULT_USER_ELO)
        uid_me = f"dev_me_{uuid.uuid4().hex[:8]}"
        res_me = self.client.get(
            "/api/auth/me",
            headers={"Authorization": f"Bearer {uid_me}"},
        )
        self.assertEqual(res_me.status_code, 200)
        self.assertEqual(res_me.json()["elo_rating"], settings.DEFAULT_USER_ELO)

        uid_reg = f"dev_reg_{uuid.uuid4().hex[:8]}"
        res_reg = self.client.post(
            "/api/auth/register",
            json={
                "uid": uid_reg,
                "username": "RegTester",
                "email": f"{uid_reg}@clashofcodes.dev",
                "avatar_url": "",
            },
            headers={"Authorization": f"Bearer {uid_reg}"},
        )
        self.assertEqual(res_reg.status_code, 200)
        self.assertEqual(res_reg.json()["elo_rating"], settings.DEFAULT_USER_ELO)

    def test_leaderboard_defaults_missing_elo_consistently(self):
        """User leaderboard falls back to DEFAULT_USER_ELO; clan leaderboard to DEFAULT_CLAN_ELO."""
        db = get_db()
        uid = f"user_legacy_{uuid.uuid4().hex[:6]}"
        cid = f"clan_legacy_{uuid.uuid4().hex[:6]}"
        db.collection("users").document(uid).set({
            "uid": uid,
            "username": "LegacyUser",
            "trophies": 999999,
            "wars_won": 1,
        })
        db.collection("clans").document(cid).set({
            "clan_id": cid,
            "name": "LegacyClan",
            "clan_trophies": 999999,
            "wars_won": 1,
        })

        user_lb = self.client.get("/api/leaderboard/users").json()
        clan_lb = self.client.get("/api/leaderboard/clans").json()
        user_entry = next(e for e in user_lb if e.get("uid") == uid)
        clan_entry = next(e for e in clan_lb if e.get("clan_id") == cid)
        self.assertEqual(user_entry["elo_rating"], settings.DEFAULT_USER_ELO)
        self.assertEqual(clan_entry["elo_rating"], settings.DEFAULT_CLAN_ELO)

    def test_submit_upserts_user_profile_and_records_solved_stats(self):
        """Submitting before calling /auth/me auto-creates user profile and saves stats."""
        uid = f"dev_submitter_{uuid.uuid4().hex[:8]}"
        code = (
            "import sys\n"
            "lines = sys.stdin.read().strip().split('\\n')\n"
            "nums = [int(x) for x in lines[0].split(',')]\n"
            "target = int(lines[1])\n"
            "seen = {}\n"
            "for i, num in enumerate(nums):\n"
            "    diff = target - num\n"
            "    if diff in seen:\n"
            "        print(f'{seen[diff]},{i}')\n"
            "        break\n"
            "    seen[num] = i\n"
        )
        res = self.client.post(
            "/api/submissions",
            json={
                "problem_id": "prob_two_sum",
                "language": "python",
                "source_code": code,
            },
            headers={"Authorization": f"Bearer {uid}"},
        )
        self.assertEqual(res.status_code, 201)
        self.assertEqual(res.json()["status"], "accepted")

        profile_res = self.client.get(f"/api/users/{uid}")
        self.assertEqual(profile_res.status_code, 200)
        profile = profile_res.json()
        self.assertEqual(profile["elo_rating"], settings.DEFAULT_USER_ELO)
        self.assertEqual(profile["problems_solved"], 1)
        self.assertGreaterEqual(profile["total_stars"], 3)

    def test_elo_history_empty_fallback_is_truthful_not_mock_matches(self):
        """Fresh user with no war history receives single Initial snapshot at DEFAULT_USER_ELO."""
        uid = f"dev_fresh_{uuid.uuid4().hex[:8]}"
        res = self.client.get(f"/api/users/{uid}/elo-history")
        self.assertEqual(res.status_code, 200)
        data = res.json()
        self.assertEqual(data["current_elo"], settings.DEFAULT_USER_ELO)
        self.assertEqual(len(data["history"]), 1)
        self.assertEqual(data["history"][0]["elo"], settings.DEFAULT_USER_ELO)
        self.assertEqual(data["history"][0]["delta"], 0)
        self.assertIsNone(data["history"][0]["war_id"])

    def test_concluded_war_appends_real_elo_snapshots_idempotently(self):
        """Ending a war updates clan + participant ELO and appends real history once."""
        db = get_db()
        suffix = uuid.uuid4().hex[:6]
        clan_a_id = f"clan_a_{suffix}"
        clan_b_id = f"clan_b_{suffix}"
        user_a_id = f"dev_wa_{suffix}"
        user_b_id = f"dev_wb_{suffix}"
        war_id = f"war_end_{suffix}"

        # Seed users and clans
        db.collection("users").document(user_a_id).set({
            "uid": user_a_id,
            "username": "WinnerWarrior",
            "email": f"{user_a_id}@clashofcodes.dev",
            "avatar_url": "",
            "clan_id": clan_a_id,
            "clan_role": "leader",
            "trophies": 0,
            "elo_rating": 1200,
            "elo_history": [],
            "wars_participated": 0,
            "wars_won": 0,
            "problems_solved": 0,
            "total_stars": 0,
        })
        db.collection("clans").document(clan_a_id).set({
            "clan_id": clan_a_id,
            "name": "Alpha",
            "tag": "#ALP",
            "description": "",
            "badge_url": "",
            "leader_uid": user_a_id,
            "member_uids": [user_a_id],
            "member_count": 1,
            "clan_elo": 1000,
            "elo_history": [],
            "wars_won": 0,
            "wars_lost": 0,
            "wars_drawn": 0,
            "current_war_id": war_id,
        })
        db.collection("clans").document(clan_b_id).set({
            "clan_id": clan_b_id,
            "name": "Omega",
            "tag": "#OMG",
            "description": "",
            "badge_url": "",
            "leader_uid": user_b_id,
            "member_uids": [user_b_id],
            "member_count": 1,
            "clan_elo": 1000,
            "elo_history": [],
            "wars_won": 0,
            "wars_lost": 0,
            "wars_drawn": 0,
            "current_war_id": war_id,
        })

        past = (datetime.now(timezone.utc) - timedelta(minutes=5)).isoformat()
        db.collection("wars").document(war_id).set({
            "war_id": war_id,
            "clan_a_id": clan_a_id,
            "clan_b_id": clan_b_id,
            "clan_a_name": "Alpha",
            "clan_b_name": "Omega",
            "status": "battle",
            "war_size": 5,
            "preparation_start": past,
            "preparation_end": past,
            "battle_start": past,
            "battle_end": past,  # Expired -> triggers transition to ENDED on GET
            "clan_a_stars": 0,
            "clan_b_stars": 0,
            "clan_a_destruction": 0.0,
            "clan_b_destruction": 0.0,
            "problems": [],
            "attacks": [
                {
                    "attacker_uid": user_a_id,
                    "attacker_clan_id": clan_a_id,
                    "problem_id": "prob_two_sum",
                    "target_position": 1,
                    "stars_earned": 3,
                    "destruction_pct": 100.0,
                    "time_taken_ms": 50,
                }
            ],
            "spells": [],
        })
        # A second attack on that same base does not duplicate its scoring stars.
        war_ref = db.collection("wars").document(war_id)
        attacks = war_ref.get().to_dict()["attacks"]
        war_ref.update({"attacks": [*attacks, {**attacks[0], "stars_earned": 2}]})

        # First GET settles the war
        res1 = self.client.get(f"/api/wars/{war_id}")
        self.assertEqual(res1.status_code, 200)
        self.assertEqual(res1.json()["status"], "ended")
        self.assertEqual(res1.json()["winner_clan_id"], clan_a_id)
        self.assertEqual(res1.json()["clan_ratings"][clan_a_id], {"before": 1000, "after": 1016, "delta": 16})
        ledger = {row["uid"]: row for row in res1.json()["contributions"]}
        self.assertEqual(ledger[user_a_id]["attacks"], 2)
        self.assertEqual(ledger[user_a_id]["stars"], 3)
        self.assertEqual(ledger[user_a_id]["scoring_bases"], 1)
        self.assertEqual(ledger[user_b_id]["attacks"], 0)
        self.assertLess(ledger[user_b_id]["rating"]["delta"], 0)

        # Second GET must NOT apply ELO twice
        res2 = self.client.get(f"/api/wars/{war_id}")
        self.assertEqual(res2.status_code, 200)
        self.assertEqual(res2.json()["contributions"], res1.json()["contributions"])

        # Verify winning user history recorded real snapshot once
        hist_a = self.client.get(f"/api/users/{user_a_id}/elo-history").json()
        self.assertGreater(hist_a["current_elo"], 1200)
        self.assertEqual(len(hist_a["history"]), 1)
        snap_a = hist_a["history"][0]
        self.assertEqual(snap_a["war_id"], war_id)
        self.assertEqual(snap_a["elo"], hist_a["current_elo"])
        self.assertEqual(snap_a["delta"], hist_a["current_elo"] - 1200)

        # Losing member (auto-upserted) also got snapshot & clamped loss
        hist_b = self.client.get(f"/api/users/{user_b_id}/elo-history").json()
        self.assertLess(hist_b["current_elo"], 1200)
        self.assertEqual(len(hist_b["history"]), 1)
        self.assertEqual(hist_b["history"][0]["war_id"], war_id)

        # Verify both clans recorded snapshot history once
        clan_a_doc = db.collection("clans").document(clan_a_id).get().to_dict()
        clan_b_doc = db.collection("clans").document(clan_b_id).get().to_dict()
        self.assertEqual(len(clan_a_doc["elo_history"]), 1)
        self.assertEqual(clan_a_doc["elo_history"][0]["war_id"], war_id)
        self.assertEqual(clan_a_doc["clan_elo"], 1016)
        self.assertEqual(clan_b_doc["clan_elo"], 984)

        # Older records still have rating snapshots in their clan and player histories.
        archived = war_ref.get().to_dict()
        archived.pop("contributions")
        archived.pop("clan_ratings")
        war_ref.set(archived)
        legacy = self.client.get(f"/api/wars/{war_id}").json()
        self.assertEqual(legacy["clan_ratings"][clan_a_id]["delta"], 16)
        self.assertEqual(legacy["contributions"][0]["rating"]["delta"], snap_a["delta"])

        # The archive exposes replay availability and public action counts only.
        war_ref.update({"spells": [
            {"spell_id": "report-recon", "spell_type": "recon", "cast_by_clan": clan_a_id, "created_at": past},
            {"spell_id": "report-wall", "spell_type": "defensive_wall", "cast_by_clan": clan_b_id, "created_at": past},
        ]})
        history = self.client.get("/api/wars/history").json()
        entry = next(item for item in history if item["war_id"] == war_id)
        self.assertEqual(entry["clan_a_id"], clan_a_id)
        self.assertEqual(entry["winner_clan_id"], clan_a_id)
        self.assertEqual(entry["war_size"], 5)
        self.assertEqual(entry["spell_count"], 1)
        self.assertTrue(entry["can_replay"])


if __name__ == "__main__":
    unittest.main()

