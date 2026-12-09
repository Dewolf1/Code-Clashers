"""
ELO rating service for Clan Wars and Competitive User Rankings.
Standard K-factor = 32 with expected score logistics, centralized config defaults,
and shared user profile / ELO snapshot helpers.
"""

from __future__ import annotations

from typing import Any

from app.config import settings

K_FACTOR = settings.ELO_K_FACTOR
INITIAL_ELO = settings.DEFAULT_USER_ELO
MIN_ELO_FLOOR = settings.MIN_ELO_FLOOR


def clamp_elo(rating: float | int) -> int:
    """Ensure ELO rating never drops below the configured MIN_ELO_FLOOR."""
    return max(settings.MIN_ELO_FLOOR, int(round(rating)))


def build_elo_snapshot(
    timestamp: str,
    elo: int,
    delta: int,
    war_id: str | None = None,
) -> dict[str, Any]:
    """Create a uniform ELO trajectory snapshot entry."""
    return {
        "timestamp": timestamp,
        "elo": int(elo),
        "delta": int(delta),
        "war_id": war_id,
    }


def build_default_user_profile(
    uid: str,
    username: str | None = None,
    email: str = "",
    avatar_url: str = "",
) -> dict[str, Any]:
    """Construct a complete default user document using centralized ELO constants."""
    return {
        "uid": uid,
        "username": username or f"Warrior_{uid[:6]}",
        "email": email,
        "avatar_url": avatar_url,
        "clan_id": None,
        "clan_role": None,
        "trophies": 0,
        "elo_rating": settings.DEFAULT_USER_ELO,
        "elo_history": [],
        "wars_participated": 0,
        "wars_won": 0,
        "problems_solved": 0,
        "total_stars": 0,
    }


def ensure_user_profile(
    db: Any,
    uid: str,
    current_user: dict[str, Any] | None = None,
) -> tuple[Any, dict[str, Any]]:
    """Fetch existing user document or create and persist a default profile."""
    user_ref = db.collection("users").document(uid)
    doc = user_ref.get()
    if doc.exists:
        return user_ref, doc.to_dict()

    default_profile = build_default_user_profile(
        uid=uid,
        username=(current_user or {}).get("name"),
        email=(current_user or {}).get("email", ""),
    )
    user_ref.set(default_profile)
    return user_ref, default_profile


def expected_score(rating_a: float, rating_b: float) -> float:
    """Calculate expected probability of rating_a defeating rating_b."""
    return 1.0 / (1.0 + 10.0 ** ((rating_b - rating_a) / 400.0))


def calculate_elo_change(
    winner_elo: float,
    loser_elo: float,
    k: int | None = None,
) -> tuple[int, int]:
    """
    Calculate new integer ELO ratings after a decisive duel/war, clamped at MIN_ELO_FLOOR.
    Returns: (new_winner_elo, new_loser_elo)
    """
    effective_k = settings.ELO_K_FACTOR if k is None else k
    ea = expected_score(winner_elo, loser_elo)
    eb = expected_score(loser_elo, winner_elo)

    new_winner = clamp_elo(winner_elo + effective_k * (1.0 - ea))
    new_loser = clamp_elo(loser_elo + effective_k * (0.0 - eb))
    return new_winner, new_loser
