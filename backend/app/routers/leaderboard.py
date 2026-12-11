"""Global ELO standings and competitive profiles."""

from __future__ import annotations

from heapq import nsmallest

from fastapi import APIRouter, HTTPException, Query

from app.config import settings
from app.routers.shop import equipped
from app.models.schemas import CompetitiveProfile, CompetitiveWarResult, LeaderboardEntry
from app.utils.firebase_admin import get_db

router = APIRouter()


def _rating(data, clan):
    return data.get("clan_elo", settings.DEFAULT_CLAN_ELO) if clan else data.get("elo_rating", settings.DEFAULT_USER_ELO)


def _wars_played(data, clan):
    if clan:
        return sum(data.get(key, 0) for key in ("wars_won", "wars_lost", "wars_drawn"))
    return data.get("wars_participated", 0)


def _name(data, clan):
    return (data.get("name") if clan else data.get("username")) or ("Clan" if clan else "Anonymous")


def _standings(limit, clan):
    collection = get_db().collection("clans" if clan else "users")
    rows = nsmallest(
        limit,
        ((doc.id, doc.to_dict()) for doc in collection.stream()),
        key=lambda row: (-_rating(row[1], clan), _name(row[1], clan).casefold(), row[0]),
    )
    entries = []
    previous_rating = None
    rank = 0
    for position, (doc_id, data) in enumerate(rows, 1):
        rating = _rating(data, clan)
        if rating != previous_rating:
            rank = position
        previous_rating = rating
        history = data.get("elo_history") or []
        entries.append(LeaderboardEntry(
            rank=rank,
            uid=None if clan else doc_id,
            clan_id=doc_id if clan else data.get("clan_id"),
            name=_name(data, clan),
            avatar_url=data.get("badge_url" if clan else "avatar_url", ""),
            trophies=data.get("clan_trophies" if clan else "trophies", 0),
            elo_rating=rating,
            elo_delta=history[-1].get("delta") if history else None,
            wars_won=data.get("wars_won", 0),
            wars_played=_wars_played(data, clan),
            member_count=data.get("member_count") if clan else None,
        ))
    return entries


@router.get("/users", response_model=list[LeaderboardEntry])
async def get_user_leaderboard(limit: int = Query(50, ge=1, le=100)):
    return _standings(limit, clan=False)


@router.get("/clans", response_model=list[LeaderboardEntry])
async def get_clan_leaderboard(limit: int = Query(50, ge=1, le=100)):
    return _standings(limit, clan=True)


def _recent_wars(db, history, identity, clan):
    snapshots = {row["war_id"]: row for row in history if row.get("war_id") and row["war_id"] != "demo_war"}
    war_ids = list(snapshots)[-8:][::-1]
    if not war_ids:
        return []
    refs = [db.collection("wars").document(war_id) for war_id in war_ids]
    documents = db.get_all(refs) if hasattr(db, "get_all") else (ref.get() for ref in refs)
    wars = {doc.id: doc.to_dict() for doc in documents}
    results = []
    for war_id in war_ids:
        war = wars.get(war_id)
        if not war or war.get("status") != "ended":
            continue

        if clan:
            side = identity
        else:
            side = next((entry.get("clan_id") for entry in war.get("contributions", [])
                         if entry.get("uid") == identity), None)
            if not side:
                side = next((entry.get("attacker_clan_id") for entry in war.get("attacks", [])
                             if entry.get("attacker_uid") == identity), None)
        winner = war.get("winner_clan_id")
        outcome = "draw" if not winner else "unknown" if not side else "win" if winner == side else "loss"
        results.append(CompetitiveWarResult(
            war_id=war_id,
            can_view=bool(war.get("clan_a_id") and war.get("clan_b_id")),
            ended_at=war.get("battle_end"),
            clan_a_name=war.get("clan_a_name", "Clan Alpha"), clan_b_name=war.get("clan_b_name", "Clan Beta"),
            clan_a_stars=war.get("clan_a_stars", 0), clan_b_stars=war.get("clan_b_stars", 0),
            outcome=outcome,
            elo_delta=snapshots[war_id].get("delta", 0),
        ))
    return results


def _competitive_profile(identity, clan):
    db = get_db()
    data = db.collection("clans" if clan else "users").document(identity).get().to_dict()
    if data is None:
        raise HTTPException(404, "Clan not found" if clan else "Player not found")
    clan_id = identity if clan else data.get("clan_id")
    team = data if clan else db.collection("clans").document(clan_id).get().to_dict() if clan_id else None
    history = list(data.get("elo_history") or [])
    return CompetitiveProfile(
        cosmetics=None if clan else equipped(db.collection("progression").document(identity).get().to_dict() or {}),
        name=_name(data, clan),
        clan_id=clan_id if team else None,
        clan_name=team.get("name") if team else None,
        clan_tag=team.get("tag") if team else None,
        elo_rating=_rating(data, clan),
        elo_floor=settings.MIN_ELO_FLOOR,
        wars_played=_wars_played(data, clan),
        wars_won=data.get("wars_won", 0),
        total_stars=None if clan else data.get("total_stars", 0),
        member_count=data.get("member_count", 0) if clan else None,
        history=history[-40:],
        recent_wars=_recent_wars(db, history, identity, clan),
    )


@router.get("/users/{uid}", response_model=CompetitiveProfile)
async def get_competitive_player(uid: str):
    return _competitive_profile(uid, clan=False)


@router.get("/clans/{clan_id}", response_model=CompetitiveProfile)
async def get_competitive_clan(clan_id: str):
    return _competitive_profile(clan_id, clan=True)
