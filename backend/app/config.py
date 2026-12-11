"""Clash of Codes — FastAPI backend configuration."""

from pathlib import Path
from typing import Annotated

from pydantic import AliasChoices, Field, field_validator, model_validator
from pydantic_settings import BaseSettings, NoDecode, SettingsConfigDict


class Settings(BaseSettings):
    """Application settings loaded and validated from environment variables."""

    model_config = SettingsConfigDict(
        env_file=Path(__file__).resolve().parent.parent / ".env",
        extra="ignore",
        populate_by_name=True,
    )

    # Firebase
    FIREBASE_PROJECT_ID: str = ""
    FIREBASE_SERVICE_ACCOUNT_KEY_PATH: str = ""

    MOCK_MEMORY_ONLY: bool = False
    SQLITE_PATH: Path = Path(__file__).resolve().parents[1] / "data" / "clash_arena.db"

    # Judge0
    JUDGE0_API_URL: str = "http://localhost:2358"
    JUDGE0_AUTH_TOKEN: str = ""

    # FastAPI
    SECRET_KEY: str = Field(
        default="dev-secret-change-me",
        validation_alias=AliasChoices("FASTAPI_SECRET_KEY", "SECRET_KEY"),
    )
    DEBUG: bool = Field(
        default=True,
        validation_alias=AliasChoices("FASTAPI_DEBUG", "DEBUG"),
    )
    PORT: int = Field(
        default=8000,
        gt=0,
        le=65535,
        validation_alias=AliasChoices("FASTAPI_PORT", "PORT"),
    )
    CORS_ORIGINS: Annotated[list[str], NoDecode] = ["http://localhost:3000"]

    # War settings
    PREPARATION_DURATION_MINUTES: int = Field(default=60, gt=0)
    BATTLE_DURATION_MINUTES: int = Field(default=60, gt=0)
    MAX_ATTACKS_PER_MEMBER: int = 2
    ELO_K_FACTOR: int = Field(default=32, gt=0)
    ELO_MATCH_RANGE: int = Field(default=200, gt=0)

    # Arena economy
    DEFAULT_USER_ELO: int = Field(default=1200, gt=0)
    DEFAULT_CLAN_ELO: int = Field(default=1000, gt=0)
    MIN_ELO_FLOOR: int = Field(default=100, ge=0)

    # Per-IP requests per minute for code execution
    MAX_SUBMISSIONS_PER_MINUTE: int = Field(default=15, gt=0)
    MAX_CUSTOM_RUNS_PER_MINUTE: int = Field(default=30, gt=0)

    @field_validator("CORS_ORIGINS", mode="before")
    @classmethod
    def _split_cors_origins(cls, value: object) -> object:
        if isinstance(value, str):
            return [origin.strip() for origin in value.split(",") if origin.strip()]
        return value

    @model_validator(mode="after")
    def _require_production_secret(self) -> "Settings":
        if not self.DEBUG and self.SECRET_KEY.strip() in ("", "dev-secret-change-me"):
            raise ValueError(
                "FASTAPI_SECRET_KEY must be set to a non-default value "
                "when FASTAPI_DEBUG is false"
            )
        return self


settings = Settings()
