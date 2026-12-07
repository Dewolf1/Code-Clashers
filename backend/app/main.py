"""Clash of Codes — FastAPI Application Entry Point."""

from contextlib import asynccontextmanager
import logging

from fastapi import FastAPI, Request
from fastapi.encoders import jsonable_encoder
from fastapi.middleware.cors import CORSMiddleware
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException

from app.config import settings
from app.models.schemas import ErrorEnvelope
from app.routers import auth, users, clans, wars, problems, submissions, leaderboard


logger = logging.getLogger(__name__)


@asynccontextmanager
async def lifespan(app: FastAPI):
    # Seed baseline problems & demo war automatically on startup
    problems.ensure_seeded_problems()
    wars.ensure_seeded_wars()
    logger.info(
        "Sandbox runtime configured: Judge0 at %s with local subprocess fallback",
        settings.JUDGE0_API_URL,
    )
    yield


app = FastAPI(
    title="Clash of Codes API",
    description="Competitive coding platform with Clan Wars — backend API",
    version="0.1.0",
    docs_url="/api/docs" if settings.DEBUG else None,
    redoc_url="/api/redoc" if settings.DEBUG else None,
    lifespan=lifespan,
)


@app.exception_handler(StarletteHTTPException)
async def http_exception_handler(
    request: Request, exc: StarletteHTTPException
) -> JSONResponse:
    """Return HTTP errors using the shared API error envelope."""
    detail = exc.detail
    message = detail if isinstance(detail, str) else "Request failed"
    details = None if isinstance(detail, str) else detail
    envelope = ErrorEnvelope(
        error="http_error",
        message=message,
        details=details,
    )
    return JSONResponse(
        status_code=exc.status_code,
        content=envelope.model_dump(exclude_none=True),
        headers=exc.headers,
    )


@app.exception_handler(RequestValidationError)
async def request_validation_exception_handler(
    request: Request, exc: RequestValidationError
) -> JSONResponse:
    """Return request validation issues in the shared API error envelope."""
    envelope = ErrorEnvelope(
        error="validation_error",
        message="Request validation failed",
        details=jsonable_encoder(exc.errors()),
    )
    return JSONResponse(
        status_code=422,
        content=envelope.model_dump(exclude_none=True),
    )


@app.exception_handler(Exception)
async def unhandled_exception_handler(request: Request, exc: Exception) -> JSONResponse:
    """Log unexpected failures and avoid exposing internals to API clients."""
    logger.error(
        "Unhandled API exception for %s %s",
        request.method,
        request.url.path,
        exc_info=(type(exc), exc, exc.__traceback__),
    )
    envelope = ErrorEnvelope(
        error="internal_server_error",
        message="An unexpected error occurred",
    )
    return JSONResponse(
        status_code=500,
        content=envelope.model_dump(exclude_none=True),
    )

# CORS
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.CORS_ORIGINS,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Routers
app.include_router(auth.router, prefix="/api/auth", tags=["Auth"])
app.include_router(users.router, prefix="/api/users", tags=["Users"])
app.include_router(clans.router, prefix="/api/clans", tags=["Clans"])
app.include_router(wars.router, prefix="/api/wars", tags=["Wars"])
app.include_router(problems.router, prefix="/api/problems", tags=["Problems"])
app.include_router(submissions.router, prefix="/api/submissions", tags=["Submissions"])
app.include_router(leaderboard.router, prefix="/api/leaderboard", tags=["Leaderboard"])


@app.get("/api/health")
async def health_check():
    """Health check endpoint."""
    return {"status": "ok", "version": "0.1.0"}
