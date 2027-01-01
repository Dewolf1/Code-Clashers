"""Pydantic schemas for request/response validation."""

from __future__ import annotations

from datetime import datetime, timezone
from enum import Enum
from typing import Any, Literal
from pydantic import BaseModel, Field, model_validator

from app.config import settings


class ReviewAssignmentCreate(BaseModel):
    event: str = Field(min_length=1, max_length=256)
    author: str = Field(min_length=1, max_length=128)
    assignee: str = Field(min_length=1, max_length=128)
    goal: str = Field(min_length=1, max_length=200)


class ReviewAssignmentRef(BaseModel):
    war: str = Field(min_length=1, max_length=128, pattern=r"^[^/]+$")
    clan: str = Field(min_length=1, max_length=128, pattern=r"^[^/]+$")
    id: str = Field(pattern=r"^[a-f0-9]{32}$")


class ReviewPin(BaseModel):
    event: str = Field(min_length=1, max_length=256)
    note: str | None = Field(max_length=280)


class ErrorEnvelope(BaseModel):
    """Consistent shape returned for API errors."""

    status: int
    code: str
    message: str
    details: Any | None = None
    timestamp: datetime = Field(
        default_factory=lambda: datetime.now(timezone.utc)
    )


# ── Enums ──────────────────────────────────────────────


class ClanRole(str, Enum):
    LEADER = "leader"
    ELDER = "elder"
    MEMBER = "member"


class WarStatus(str, Enum):
    SEARCHING = "searching"
    PREPARATION = "preparation"
    BATTLE = "battle"
    ENDED = "ended"


class Difficulty(str, Enum):
    EASY = "easy"
    MEDIUM = "medium"
    HARD = "hard"


class SubmissionStatus(str, Enum):
    PENDING = "pending"
    RUNNING = "running"
    ACCEPTED = "accepted"
    WRONG_ANSWER = "wrong_answer"
    TLE = "time_limit_exceeded"
    MLE = "memory_limit_exceeded"
    RUNTIME_ERROR = "runtime_error"
    COMPILATION_ERROR = "compilation_error"


# ── User ───────────────────────────────────────────────


class UserCreate(BaseModel):
    uid: str
    username: str
    email: str
    avatar_url: str = ""


class UserProfile(BaseModel):
    uid: str
    username: str
    email: str
    avatar_url: str
    clan_id: str | None = None
    clan_role: ClanRole | None = None
    trophies: int = 0
    elo_rating: int = Field(default_factory=lambda: settings.DEFAULT_USER_ELO)
    elo_history: list[dict[str, Any]] = Field(default_factory=list)
    wars_participated: int = 0
    wars_won: int = 0
    problems_solved: int = 0
    total_stars: int = 0


class UserUpdate(BaseModel):
    username: str | None = None
    avatar_url: str | None = None


# ── Clan ───────────────────────────────────────────────


class ClanCreate(BaseModel):
    name: str = Field(..., min_length=3, max_length=30)
    description: str = Field("", max_length=200)
    badge_url: str = ""


class ClanResponse(BaseModel):
    tournament_id: str | None = None
    clan_id: str
    name: str
    tag: str
    description: str
    badge_url: str
    leader_uid: str
    member_uids: list[str]
    member_count: int
    max_members: int = 15
    clan_trophies: int = 0
    clan_elo: int = Field(default_factory=lambda: settings.DEFAULT_CLAN_ELO)
    elo_history: list[dict[str, Any]] = Field(default_factory=list)
    wars_won: int = 0
    wars_lost: int = 0
    wars_drawn: int = 0
    war_win_streak: int = 0
    is_war_searching: bool = False
    current_war_id: str | None = None


# ── War ────────────────────────────────────────────────


class DefenseTrap(BaseModel):
    trap_id: str
    trap_name: str
    input: str
    expected_output: str
    slot_position: int
    created_by: str = ""
    is_hidden: bool = True


class DefenseTrapCreate(BaseModel):
    trap_name: str = Field(min_length=1, max_length=60)
    slot_position: int = Field(ge=1)
    input: str = Field(max_length=1000)
    expected_output: str = Field(max_length=1000)


BattleOrder = Literal["Priority", "Hold", "Cleanup"]


class TargetReservation(BaseModel):
    uid: str
    name: str
    expires_at: float


class StrategyRoute(BaseModel):
    slot: int = Field(ge=1)
    uid: str = Field(min_length=1, max_length=128)
    version: int = Field(ge=0)


class StrategyUpdate(BaseModel):
    action: Literal["save", "publish", "acknowledge", "delete"]
    revision: int = Field(ge=0)
    draft_id: str = Field(default="", max_length=40)
    name: str = Field(default="", max_length=60)
    notes: str = Field(default="", max_length=1000)
    routes: list[StrategyRoute] = Field(default_factory=list, max_length=15)


class HandoffRequest(BaseModel):
    action: Literal["offer", "accept", "decline", "cancel"]
    territory: str
    slot_position: int = Field(ge=1)
    version: int = Field(ge=0)
    recipient: str | None = Field(default=None, max_length=128)
    offer_id: str | None = Field(default=None, max_length=64)


class TargetPlanRequest(BaseModel):
    territory: str
    slot_position: int = Field(ge=1)
    version: int = Field(ge=0)
    action: Literal["reserve", "release", "accept", "decline"]


class WarProblem(BaseModel):
    plan_version: int | None = None
    reservation: TargetReservation | None = None
    assignment_status: Literal["pending", "accepted", "declined"] | None = None
    battle_order: BattleOrder | None = None
    problem_id: str
    title: str = ""
    difficulty: Difficulty
    max_stars: int = 3
    assigned_to_clan: str
    slot_position: int = 1
    stars_earned: int = 0
    tag: str | None = None
    assigned_warrior_uid: str | None = None
    defense_traps: list[DefenseTrap] = []


class WarAttack(BaseModel):
    attacker_uid: str
    attacker_name: str | None = None
    war_stars_added: int | None = None
    attacker_clan_id: str
    problem_id: str
    target_position: int
    stars_earned: int = 0
    time_taken_ms: int = 0
    destruction_pct: float = 0.0
    submission_id: str = ""
    submitted_at: datetime | None = None


class WarSpell(BaseModel):
    spell_id: str
    spell_type: str  # "recon", "time_warp", "defensive_wall"
    cast_by_clan: str
    target_slot: int = 1
    effect_summary: str = ""
    revealed_data: dict[str, Any] | None = None
    created_at: datetime | None = None


class SpecializationRequest(BaseModel):
    role: str = Field(max_length=32)
    previous: str = Field(max_length=32)


class CastSpellRequest(BaseModel):
    revision: str | None = None
    spell_type: str
    target_slot: int = 1


class WarRatingChange(BaseModel):
    before: int
    after: int
    delta: int


class WarContribution(BaseModel):
    clan_id: str
    uid: str
    name: str
    attacks: int | None = None
    stars: int | None = None
    scoring_bases: int | None = None
    rating: WarRatingChange | None = None


class WarReadinessRequest(BaseModel):
    ready: bool


class ClanPresenceRequest(BaseModel):
    model_config = {"extra": "forbid"}
    session: str = Field(min_length=1, max_length=64)
    activity: Literal["online", "scouting", "coding", "leave"]
    target: str | None = Field(default=None, pattern=r"^[ab]-[1-9]\d{0,4}$")
    interacted: bool = False


class AttackPresenceRequest(BaseModel):
    session: str = Field(min_length=1, max_length=64)
    action: Literal["start", "renew", "leave"]
    target_slot: int
    attempts_used: int


class ActiveAttack(BaseModel):
    attacker_uid: str
    attacker_name: str
    attacker_clan_id: str
    target_position: int
    started_at: float
    expires_at: float


class PlannedHit(BaseModel):
    uid: str = Field(min_length=1, max_length=128)
    slot: int = Field(ge=1)
    stars: int = Field(ge=0, le=3)
    destruction: float = Field(ge=0, le=100)


class EndgameRequest(BaseModel):
    action: Literal["preview", "suggest", "share"]
    revision: str
    steps: list[PlannedHit] = Field(default_factory=list, max_length=200)


class MatchupBanner(BaseModel):
    badge: str | None = None
    elo: int | None = None
    streak: int | None = None
    names: list[str] = Field(default_factory=list)
    count: int = 0


class WarResponse(BaseModel):
    server_now: datetime | None = None
    matchup: dict[str, MatchupBanner] | None = None
    defense_review: dict[str, Any] | None = None
    spell_version: int | None = None
    opening_briefing: dict[str, Any] | None = None
    arsenal: dict[str, Any] | None = None
    handoffs: list[dict[str, Any]] = Field(default_factory=list)
    planning_members: list[str] = Field(default_factory=list)
    planning_revision: str | None = None
    unused_attacks: dict[str, int] = Field(default_factory=dict)
    active_attacks: list[ActiveAttack] = Field(default_factory=list)
    ready_warriors: list[str] = Field(default_factory=list)
    tournament_id: str | None = None
    war_id: str
    clan_a_id: str
    clan_b_id: str
    clan_a_name: str
    clan_b_name: str
    status: WarStatus
    war_size: int
    preparation_start: datetime | None = None
    preparation_end: datetime | None = None
    battle_start: datetime | None = None
    battle_end: datetime | None = None
    clan_a_stars: int = 0
    clan_b_stars: int = 0
    clan_a_destruction: float = 0.0
    clan_b_destruction: float = 0.0
    winner_clan_id: str | None = None
    problems: list[WarProblem] = []
    attacks: list[WarAttack] = []
    spells: list[WarSpell] = []
    trap_capacity: int = 6
    attacks_per_member: int = 2
    clan_ratings: dict[str, WarRatingChange] = Field(default_factory=dict)
    contributions: list[WarContribution] = Field(default_factory=list)


class WarSearchRequest(BaseModel):
    war_size: Literal[5, 10, 15] = 5


# ── Problem ────────────────────────────────────────────


class TestCase(BaseModel):
    input: str
    expected_output: str
    is_hidden: bool = False


class Example(BaseModel):
    input: str
    output: str
    explanation: str = ""


class ProblemCreate(BaseModel):
    title: str = Field(..., min_length=3, max_length=100)
    description: str
    difficulty: Difficulty
    category: str = ""
    constraints: str = ""
    examples: list[Example] = []
    test_cases: list[TestCase] = []
    time_limit_ms: int = 2000
    memory_limit_kb: int = 262144
    solution_code: str = ""
    tags: list[str] = []


class ProblemResponse(BaseModel):
    problem_id: str
    title: str
    description: str
    difficulty: Difficulty
    category: str
    constraints: str
    examples: list[Example]
    time_limit_ms: int
    memory_limit_kb: int
    tags: list[str]


# ── Submission ─────────────────────────────────────────


class KeystrokeTelemetry(BaseModel):
    paste_count: int = 0
    paste_chars: int = 0
    total_typing_ms: int = 0
    total_chars: int = 0


class EvidenceExcerpt(BaseModel):
    start_line: int
    start_column: int
    end_line: int
    end_column: int
    text: str
    truncated: bool = False


class SimilaritySpan(BaseModel):
    submission: EvidenceExcerpt
    reference: EvidenceExcerpt


class IntegrityReport(BaseModel):
    version: int = 1
    reference_count: int = 0
    highest_similarity_pct: float = 0
    matched_source: str | None = None
    spans: list[SimilaritySpan] = Field(default_factory=list)
    paste_count: int | None = None

    @model_validator(mode="before")
    @classmethod
    def read_versioned_report(cls, data):
        if isinstance(data, dict) and data.get("version") != 2:
            return {"version": 1}
        return data


class CustomRunRequest(BaseModel):
    source_code: str
    language: str = "python"
    custom_input: str = ""
    time_limit_ms: int = 2000


class CustomRunResponse(BaseModel):
    output: str = ""
    error: str = ""
    duration_ms: int = 0
    status: str = "success"  # "success", "error", "timeout"


class ProfileRequest(BaseModel):
    problem_id: str
    source_code: str
    language: str = "python"


class SubmissionCreate(BaseModel):
    review_assignment: ReviewAssignmentRef | None = None
    practice_retry: bool = False
    duel_id: str | None = Field(default=None, pattern="^duel_[a-f0-9]{16}$")
    problem_id: str
    language: str = "python"
    source_code: str
    war_id: str | None = None
    target_slot: int | None = Field(default=None, ge=1)
    telemetry: KeystrokeTelemetry | None = None


class TestResult(BaseModel):
    test_case_index: int
    passed: bool
    actual_output: str = ""
    time_ms: int = 0
    memory_kb: int = 0
    verdict: SubmissionStatus | None = None
    is_hidden: bool | None = None
    input: str | None = None
    expected_output: str | None = None


class SubmissionResponse(BaseModel):
    submission_id: str
    user_uid: str
    problem_id: str
    war_id: str | None
    language: str
    status: SubmissionStatus
    test_results: list[TestResult] = []
    stars_earned: int = 0
    destruction_pct: float = 0.0
    total_time_ms: int = 0
    total_memory_kb: int = 0
    submitted_at: datetime | None = None
    integrity: IntegrityReport | None = None
    war_stars_added: int | None = None
    third_star_time_ms: float | None = None
    diagnostic: str | None = None


class PracticeProgressEntry(BaseModel):
    problem_id: str
    attempts: int = 0
    solved: bool = False
    last_status: SubmissionStatus | None = None
    last_submitted_at: datetime | None = None


class PracticeProgress(BaseModel):
    entries: list[PracticeProgressEntry] = Field(default_factory=list)
    latest_result: SubmissionResponse | None = None


# ── Leaderboard ────────────────────────────────────────


class LeaderboardEntry(BaseModel):
    rank: int
    uid: str | None = None
    clan_id: str | None = None
    name: str
    avatar_url: str = ""
    trophies: int = 0
    elo_rating: int = 1000
    wars_won: int = 0
    wars_played: int = 0
    elo_delta: int | None = None
    member_count: int | None = None


class CompetitiveWarResult(BaseModel):
    war_id: str
    can_view: bool
    ended_at: datetime | None = None
    clan_a_name: str
    clan_b_name: str
    clan_a_stars: int
    clan_b_stars: int
    outcome: Literal["win", "loss", "draw", "unknown"]
    elo_delta: int


class CompetitiveRatingSnapshot(BaseModel):
    timestamp: str | datetime | None = None
    elo: int
    delta: int | None = None
    war_id: str | None = None


class CompetitiveProfile(BaseModel):
    cosmetics: dict[str, dict] | None = None
    name: str
    clan_id: str | None = None
    clan_name: str | None = None
    clan_tag: str | None = None
    elo_rating: int
    elo_floor: int
    wars_played: int = 0
    wars_won: int = 0
    total_stars: int | None = None
    member_count: int | None = None
    history: list[CompetitiveRatingSnapshot] = Field(default_factory=list)
    recent_wars: list[CompetitiveWarResult] = Field(default_factory=list)


# ── Demo & Clan Coordination ───────────────────────────


class DemoResetResponse(BaseModel):
    war_id: str
    message: str
    slots_reset: int


class TargetTagRequest(BaseModel):
    battle_order: BattleOrder | None = None
    slot_position: int = Field(default=1, ge=1)
    assigned_to: str | None = Field(default=None, max_length=128)


# ── Big-O Profiler ─────────────────────────────────────


class BenchmarkPoint(BaseModel):
    n: int
    time_ms: float


class ProfileResponse(BaseModel):
    benchmarks: list[BenchmarkPoint]
    estimated_complexity: str
    status: str
    baseline_quadratic: list[BenchmarkPoint] = []
    baseline_linear: list[BenchmarkPoint] = []
    error: str | None = None


# ── Tournaments ────────────────────────────────────────


class TournamentBracketSlot(BaseModel):
    round_number: int
    clan_a: str
    clan_b: str
    war_id: str | None = None
    winner: str | None = None


class Tournament(BaseModel):
    tournament_id: str
    name: str
    rounds: list[list[TournamentBracketSlot]]
    status: str = "pending"

