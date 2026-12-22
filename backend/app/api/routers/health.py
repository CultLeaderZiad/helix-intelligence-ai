import functools
import pathlib
import time
from fastapi import APIRouter, Header, Response, status
from typing import Optional
from sqlalchemy import text, select
import asyncio
import os
import hmac
from app.db.session import async_session_maker
from app.core.config import settings
from app.core.credentials import env_secret
from app.models.user import User

import logging
from app.core.observability import log_event

logger = logging.getLogger(__name__)
router = APIRouter()

@router.api_route("/live", methods=["GET", "HEAD"])
async def liveness():
    """Liveness probe: verifies process is alive and accepting traffic."""
    return {"status": "ok"}


@router.get("/ready")
async def readiness(response: Response):
    """Readiness probe: verifies database connection and representative ORM query."""
    try:
        async def _check_db():
            async with async_session_maker() as session:
                await session.execute(text("SELECT 1"))
                await session.execute(select(User.id).limit(1))

        await asyncio.wait_for(_check_db(), timeout=3.0)
        return {"status": "ready", "database": "connected", "providers": "not_checked"}
    except (asyncio.TimeoutError, TimeoutError):
        response.status_code = status.HTTP_503_SERVICE_UNAVAILABLE
        return {"status": "unready", "database": "timeout", "providers": "not_checked", "detail": "Database ping timed out"}
    except Exception as exc:
        log_event(logger, "readiness_database_failed", error=exc)
        response.status_code = status.HTTP_503_SERVICE_UNAVAILABLE
        return {"status": "unready", "database": "disconnected", "providers": "not_checked", "code": "database_unavailable", "detail": "Database is unavailable"}


async def _database_revision(session):
    """The Alembic revision stored in the database, or None. Read only."""
    try:
        return (await session.execute(text("SELECT version_num FROM alembic_version LIMIT 1"))).scalar_one_or_none()
    except Exception:
        await session.rollback()
        return None


@functools.lru_cache(maxsize=1)
def code_alembic_head():
    """The single Alembic head this build ships, or None if it cannot be read."""
    try:
        from alembic.config import Config
        from alembic.script import ScriptDirectory

        backend_root = pathlib.Path(__file__).resolve().parents[3]
        cfg = Config(str(backend_root / "alembic.ini"))
        cfg.set_main_option("script_location", str(backend_root / "alembic"))
        heads = ScriptDirectory.from_config(cfg).get_heads()
        return heads[0] if len(heads) == 1 else None
    except Exception:
        return None


def _migration_status(db_revision) -> dict:
    """Migration state for post-deploy checks: revision ids only, no secrets."""
    head = code_alembic_head()
    return {
        "database_revision": db_revision,
        "code_head": head,
        "up_to_date": bool(db_revision and head and db_revision == head),
    }


def _search_status() -> str:
    """'ok' or 'failing' from this process's last ad search, 'unknown' before the first one.

    No provider is called and no key is named; a missing key is 'failing'."""
    from app.services.scraping import metapi_provider

    if not env_secret("METAPI_API_KEY", "METAPI_KEY", "METAPI_TOKEN", "Meta_Api", "META_API", "meta_api",
                      fallback=settings.METAPI_API_KEY):
        return "failing"
    if metapi_provider.last_task is None:
        return "unknown"
    return "ok" if metapi_provider.last_task[1] else "failing"


async def _worker_status() -> dict:
    try:
        from app.services import embedded_worker

        await embedded_worker.ensure_running()  # the keep-alive ping revives a worker that died
        return embedded_worker.status()
    except Exception:  # health must never fail because of this
        return {"mode": "unknown", "running": None, "last_poll_seconds_ago": None}


# Last successful database check: (monotonic time, alembic revision). Shared
# by every /api/health request in this process; failures are never stored.
_db_check_cache: Optional[tuple] = None


def _cached_db_revision(now: float):
    """(True, revision) while a successful check is younger than HEALTH_DB_CACHE_S."""
    ttl = float(getattr(settings, "HEALTH_DB_CACHE_S", 0) or 0)
    cached = _db_check_cache
    if ttl <= 0 or cached is None or now - cached[0] >= ttl:
        return False, None
    return True, cached[1]


def reset_db_check_cache() -> None:
    """Forget the cached database check (tests, and after a manual migration)."""
    global _db_check_cache
    _db_check_cache = None


@router.api_route("", methods=["GET", "HEAD"])
@router.api_route("/", methods=["GET", "HEAD"])
async def health_check(
    response: Response,
    x_admin_secret: Optional[str] = Header(None, alias="X-Admin-Secret"),
):
    global _db_check_cache
    db_status = "unknown"
    db_error = None
    db_revision = None
    # Strictly protect internal API presence diagnostics: only return when authenticated with admin secret
    diagnostic_key = settings.HEALTH_DIAGNOSTIC_KEY
    is_admin_req = bool(
        diagnostic_key
        and diagnostic_key != settings.SECRET_KEY
        and x_admin_secret
        and hmac.compare_digest(x_admin_secret.encode(), diagnostic_key.encode())
    )
    # A platform probe every few seconds must not keep a scale-to-zero
    # database awake: reuse a recent successful check (HEALTH_DB_CACHE_S).
    # Diagnostic (admin) requests always check the database for real.
    fresh, cached_revision = (False, None) if is_admin_req else _cached_db_revision(time.monotonic())
    try:
        if fresh:
            db_revision = cached_revision
        else:
            async def _ping_db():
                nonlocal db_revision
                async with async_session_maker() as session:
                    await session.execute(text("SELECT 1"))
                    await session.execute(select(User.id).limit(1))
                    db_revision = await _database_revision(session)

            await asyncio.wait_for(_ping_db(), timeout=3.0)
            _db_check_cache = (time.monotonic(), db_revision)
        db_status = "connected"
    except (asyncio.TimeoutError, TimeoutError):
        db_status = "timeout"
        db_error = "Database ping timed out"
        response.status_code = status.HTTP_503_SERVICE_UNAVAILABLE
    except Exception as exc:
        log_event(logger, "health_database_failed", error=exc)
        db_status = "disconnected"
        db_error = "Database is unavailable"
        response.status_code = status.HTTP_503_SERVICE_UNAVAILABLE

    res = {
        "status": "ok" if db_status == "connected" else "degraded",
        "service": "helix-backend",
        "db": db_status,
        "providers": "not_checked",
        "search": _search_status(),
        # The deployed commit, so a release can be confirmed from outside.
        "version": (os.getenv("RENDER_GIT_COMMIT") or "unknown")[:7],
        "worker": await _worker_status(),
        "migration": _migration_status(db_revision),
    }
    if db_error and is_admin_req:
        res["db_detail"] = db_error
    if is_admin_req:
        res["env_vars"] = {
            "DATABASE_URL": bool(settings.DATABASE_URL or os.getenv("DATABASE_URL")),
            "GROQ_API_KEY": bool(env_secret("GROQ_API_KEY", fallback=settings.GROQ_API_KEY)),
            "OPENROUTER_API_KEY": bool(env_secret("OPENROUTER_API_KEY", fallback=settings.OPENROUTER_API_KEY)),
            "GEMINI_API_KEY": bool(env_secret("GEMINI_API_KEY", fallback=settings.GEMINI_API_KEY)),
            "SCRAPEGRAPH_API_KEY": bool(env_secret("SCRAPEGRAPH_API_KEY", fallback=settings.SCRAPEGRAPH_API_KEY)),
            "METAPI_API_KEY": bool(env_secret("METAPI_API_KEY", "METAPI_KEY", "METAPI_TOKEN", "Meta_Api", "META_API", "meta_api", fallback=settings.METAPI_API_KEY)),
            "ADYNTEL_API_KEY": bool(env_secret("ADYNTEL_API_KEY", fallback=settings.ADYNTEL_API_KEY)),
            "META_ACCESS_TOKEN": bool(env_secret("META_ACCESS_TOKEN", fallback=settings.META_ACCESS_TOKEN)),
            "BRIGHTDATA_API_KEY": bool(env_secret("BRIGHTDATA_API_KEY", fallback=settings.BRIGHTDATA_API_KEY)),
            "APIFY_API_TOKEN": bool(env_secret("APIFY_API_TOKEN", "APIFY_TOKEN", fallback=settings.APIFY_API_TOKEN)),
            "APIFY_ENABLED": bool(settings.APIFY_ENABLED),
            "JWT_SECRET": bool(settings.SECRET_KEY or os.getenv("SECRET_KEY") or os.getenv("JWT_SECRET")),
        }

    return res
