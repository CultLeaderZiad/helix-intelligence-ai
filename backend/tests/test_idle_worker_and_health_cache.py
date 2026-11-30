"""An idle worker and the platform health probe must let the database scale
to zero (Neon suspends after 5 minutes without queries), without slowing
down work that is actually queued."""
import asyncio
import time

import pytest
from httpx import ASGITransport, AsyncClient

from app.api.routers import health
from app.core.config import settings
from app.services import job_runner


def test_backoff_doubles_to_the_idle_cap(monkeypatch):
    monkeypatch.setattr(settings, "WORKER_IDLE_MAX_S", 60)
    monkeypatch.setattr(settings, "WORKER_ACTIVE_MAX_S", 15)
    job_runner.last_work_monotonic = None
    delays, delay = [], 2.0
    for _ in range(8):
        delay = job_runner.next_poll_delay(delay, 2.0)
        delays.append(delay)
    assert delays == [4.0, 8.0, 16.0, 32.0, 60.0, 60.0, 60.0, 60.0]


def test_recent_work_keeps_polls_short(monkeypatch):
    monkeypatch.setattr(settings, "WORKER_IDLE_MAX_S", 1800)
    monkeypatch.setattr(settings, "WORKER_ACTIVE_MAX_S", 15)
    monkeypatch.setattr(settings, "WORKER_ACTIVE_WINDOW_S", 600)
    now = time.monotonic()
    job_runner.last_work_monotonic = now - 30
    assert not job_runner.is_idle(now)
    assert job_runner.next_poll_delay(8.0, 2.0, now) == 15.0
    job_runner.last_work_monotonic = now - 601
    assert job_runner.is_idle(now)
    assert job_runner.next_poll_delay(1024.0, 2.0, now) == 1800.0


def test_the_cap_never_drops_below_the_base_interval(monkeypatch):
    monkeypatch.setattr(settings, "WORKER_IDLE_MAX_S", 0.5)
    assert job_runner.next_poll_delay(2.0, 2.0) == 2.0


@pytest.mark.asyncio
async def test_idle_loop_backs_off_and_wake_polls_at_once(monkeypatch):
    import app.services.job_reconciliation as rec
    import app.services.work_outbox as outbox

    monkeypatch.setattr(settings, "WORKER_IDLE_MAX_S", 3600)
    monkeypatch.setattr(settings, "MONITOR_SCHEDULER_INTERVAL_S", 0)
    claims = []

    async def no_reconcile():
        return None

    async def idle_reconcile_loop():
        await asyncio.Event().wait()

    async def claim(owner):
        claims.append(time.monotonic())
        return None

    monkeypatch.setattr(rec, "reconcile_once", no_reconcile)
    monkeypatch.setattr(rec, "reconciliation_loop", idle_reconcile_loop)
    monkeypatch.setattr(outbox, "claim_next_work_item", claim)
    stop = asyncio.Event()
    task = asyncio.create_task(job_runner.run_jobs(stop, "idle-test", poll_interval_s=0.05))
    try:
        await asyncio.sleep(1.0)
        # 0.05, 0.1, 0.2, 0.4, 0.8 s waits: a handful of polls, not 20.
        idle_polls = len(claims)
        assert 3 <= idle_polls <= 7
        start = time.monotonic()
        job_runner.wake()
        for _ in range(50):
            if len(claims) > idle_polls:
                break
            await asyncio.sleep(0.01)
        assert len(claims) > idle_polls
        assert claims[idle_polls] - start < 0.3
    finally:
        stop.set()
        await asyncio.wait_for(task, timeout=5)
    assert job_runner._wake is None  # wake() after shutdown is a no-op
    job_runner.wake()


@pytest.mark.asyncio
async def test_align_with_worker_waits_for_the_next_idle_poll():
    job_runner.last_work_monotonic = None
    job_runner._pulse = asyncio.Event()
    try:
        waiter = asyncio.create_task(job_runner.align_with_worker())
        await asyncio.sleep(0.05)
        assert not waiter.done()
        job_runner._fire_pulse()
        await asyncio.wait_for(waiter, timeout=1)
        # A busy worker does not hold the sweep back.
        job_runner.last_work_monotonic = time.monotonic()
        await asyncio.wait_for(job_runner.align_with_worker(), timeout=0.2)
    finally:
        job_runner._pulse = None
    # Without a running worker in this process it returns at once.
    await asyncio.wait_for(job_runner.align_with_worker(), timeout=0.2)


class _CountingSession:
    calls = 0

    def __init__(self, fail=False):
        self.fail = fail

    async def __aenter__(self):
        return self

    async def __aexit__(self, *exc):
        return False

    async def execute(self, statement):
        type(self).calls += 1
        if self.fail:
            raise RuntimeError("database down")

        class _Result:
            def scalar_one_or_none(self_inner):
                return "rev123"

        return _Result()

    async def rollback(self):
        return None


async def _get(path, method="GET"):
    from app.main import app

    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        return await client.request(method, path)


@pytest.mark.asyncio
async def test_health_reuses_a_recent_successful_db_check(monkeypatch):
    monkeypatch.setattr(settings, "HEALTH_DB_CACHE_S", 900)
    _CountingSession.calls = 0
    monkeypatch.setattr(health, "async_session_maker", lambda: _CountingSession())
    first = await _get("/api/health")
    after_first = _CountingSession.calls
    second = await _get("/api/health")
    assert first.status_code == second.status_code == 200
    assert after_first == 3 and _CountingSession.calls == 3  # no queries the second time
    assert first.json()["db"] == second.json()["db"] == "connected"
    assert second.json()["migration"]["database_revision"] == "rev123"
    assert set(first.json()) == set(second.json())


@pytest.mark.asyncio
async def test_health_never_caches_a_failure(monkeypatch):
    monkeypatch.setattr(settings, "HEALTH_DB_CACHE_S", 900)
    monkeypatch.setattr(health, "async_session_maker", lambda: _CountingSession(fail=True))
    assert (await _get("/api/health")).status_code == 503
    monkeypatch.setattr(health, "async_session_maker", lambda: _CountingSession())
    ok = await _get("/api/health")
    assert ok.status_code == 200 and ok.json()["db"] == "connected"


@pytest.mark.asyncio
async def test_health_cache_expires(monkeypatch):
    monkeypatch.setattr(settings, "HEALTH_DB_CACHE_S", 0)
    _CountingSession.calls = 0
    monkeypatch.setattr(health, "async_session_maker", lambda: _CountingSession())
    await _get("/api/health")
    await _get("/api/health")
    assert _CountingSession.calls == 6


@pytest.mark.asyncio
async def test_head_is_allowed_on_health_and_live(monkeypatch):
    monkeypatch.setattr(health, "async_session_maker", lambda: _CountingSession())
    for path in ("/api/health", "/api/health/live"):
        response = await _get(path, method="HEAD")
        assert response.status_code == 200, path
        assert response.content == b""
