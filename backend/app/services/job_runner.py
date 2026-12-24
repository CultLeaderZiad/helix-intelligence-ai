"""The jobs worker loop, shared by the standalone worker and the API process.

``run_jobs(stop, worker_id)`` claims durable work items (Discover searches
and monitor runs) from the ``work_items`` outbox, executes them with lease
renewal and fencing, sweeps stale jobs, and ticks the monitor scheduler. It
returns when ``stop`` is set.

Two ways to run it:

* Standalone (``python workers/jobs/worker.py``): its own process, connected
  as the worker login.
* Embedded (``EMBEDDED_WORKER_ENABLED=true``): a background task inside the
  API process, for free hosting with a single service. The API's database
  login must then also be a member of ``helix_worker``
  (``GRANT helix_worker TO <api login>``). Worker-only rows stay protected:
  the claim policies also require the ``helix.worker_claim`` setting, which
  only this loop sets, never a request handler.

Durability is the same either way. A job whose process dies keeps an expired
lease; the next running loop requeues and reclaims it, and stale completions
from the old lease are fenced out. What the embedded mode cannot do is run
while the host is asleep: see docs/w8/free-worker.md.
"""
from __future__ import annotations

import asyncio
import logging
import time
from typing import Optional

logger = logging.getLogger("helix.worker")

# Monotonic time of the loop's last poll. /api/health reads it to prove the
# loop is cycling, not just started. With an idle queue the loop backs off
# (see next_poll_delay), so this grows up to WORKER_IDLE_MAX_S between polls.
last_poll_monotonic: Optional[float] = None
# Monotonic time the loop last claimed a work item (None = never).
last_work_monotonic: Optional[float] = None

# Set by wake() when this process queues work, so an idle loop polls now
# instead of finishing its backoff sleep. Bound to the running loop.
_wake: Optional[asyncio.Event] = None
# Fired after every idle poll. The reconciler and the monitor scheduler wait
# for it while the worker is idle, so every database query of an idle worker
# lands in one short burst and the database sees long quiet gaps.
_pulse: Optional[asyncio.Event] = None


def wake() -> None:
    """Ask an idle loop in this process to poll right away. Never raises."""
    event = _wake
    if event is not None:
        try:
            event.set()
        except Exception:  # pragma: no cover - a closed loop, nothing to wake
            pass


def _settings():
    from app.core.config import settings

    return settings


def is_idle(now: Optional[float] = None) -> bool:
    """True when no item was claimed within WORKER_ACTIVE_WINDOW_S."""
    now = time.monotonic() if now is None else now
    window = float(getattr(_settings(), "WORKER_ACTIVE_WINDOW_S", 600) or 0)
    return last_work_monotonic is None or now - last_work_monotonic > window


def next_poll_delay(current: float, base: float, now: Optional[float] = None) -> float:
    """Double the wait after an empty poll, capped by how recently work ran."""
    cfg = _settings()
    cap = float(getattr(cfg, "WORKER_IDLE_MAX_S", 1800) or base)
    if not is_idle(now):
        cap = min(cap, float(getattr(cfg, "WORKER_ACTIVE_MAX_S", 15) or base))
    cap = max(cap, base)
    return min(cap, max(base, current * 2 if current > 0 else base))


def _fire_pulse() -> None:
    global _pulse
    event = _pulse
    _pulse = asyncio.Event()
    if event is not None:
        event.set()


async def align_with_worker(stop: Optional[asyncio.Event] = None) -> None:
    """While the worker is idle, wait for its next poll before touching the
    database, so periodic sweeps share the worker's quiet gaps. Returns at
    once when the worker is busy or not running in this process."""
    if _pulse is None or not is_idle():
        return
    waiters = [asyncio.ensure_future(_pulse.wait())]
    if stop is not None:
        waiters.append(asyncio.ensure_future(stop.wait()))
    try:
        await asyncio.wait(waiters, return_when=asyncio.FIRST_COMPLETED)
    finally:
        for waiter in waiters:
            waiter.cancel()


def seconds_since_last_poll() -> Optional[int]:
    if last_poll_monotonic is None:
        return None
    return int(time.monotonic() - last_poll_monotonic)


def outer_cancel_requested() -> bool:
    """True only when something is cancelling THIS task (shutdown). A CancelledError that comes up
    from a search's own inner task (the user pressed Cancel) is not that, and must not stop the loop."""
    task = asyncio.current_task()
    return task is not None and getattr(task, "cancelling", lambda: 0)() > 0


async def _wait(stop: asyncio.Event, seconds: float) -> None:
    try:
        await asyncio.wait_for(stop.wait(), timeout=seconds)
    except asyncio.TimeoutError:
        pass


async def _wait_or_wake(stop: asyncio.Event, seconds: float) -> bool:
    """Sleep until stop, wake() or the timeout. True when woken by wake()."""
    wake_event = _wake
    if wake_event is None:
        await _wait(stop, seconds)
        return False
    waiters = [asyncio.ensure_future(stop.wait()), asyncio.ensure_future(wake_event.wait())]
    try:
        await asyncio.wait(waiters, timeout=seconds, return_when=asyncio.FIRST_COMPLETED)
    finally:
        for waiter in waiters:
            waiter.cancel()
    woken = wake_event.is_set()
    wake_event.clear()
    return woken


async def monitor_scheduler_loop(stop: asyncio.Event) -> None:
    """Enqueue due monitors on a timer. The claim is SKIP LOCKED, so an external
    cron calling /api/monitors/tick at the same time is harmless."""
    from app.core.config import settings
    from app.services.monitor_service import tick

    interval = int(settings.MONITOR_SCHEDULER_INTERVAL_S)
    if interval <= 0:
        logger.info("in-worker monitor scheduler disabled")
        return
    while not stop.is_set():
        try:
            result = await tick()
            if result.get("dispatched"):
                logger.info("monitor scheduler dispatched %s", result["dispatched"])
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            logger.exception("monitor scheduler tick failed: %s", exc)
        await _wait(stop, interval)
        # An idle worker polls rarely; tick together with its next poll so the
        # database is not woken separately (monitors run daily or weekly).
        await align_with_worker(stop)


async def run_jobs(stop: asyncio.Event, worker_id: str, poll_interval_s: float = 2.0) -> None:
    global last_poll_monotonic, last_work_monotonic, _wake, _pulse
    from app.services.job_reconciliation import reconcile_once, reconciliation_loop
    from app.services.work_outbox import claim_next_work_item, execute_work_item

    try:
        await reconcile_once()
    except Exception as exc:  # a bad sweep must not stop job execution
        logger.exception("initial reconciliation failed: %s", exc)
    _wake = asyncio.Event()
    _pulse = asyncio.Event()
    reconciler = asyncio.create_task(reconciliation_loop())
    scheduler = asyncio.create_task(monitor_scheduler_loop(stop))
    delay = poll_interval_s
    slots = max(1, int(getattr(_settings(), "WORKER_CONCURRENCY", 1) or 1))
    running: set[asyncio.Task] = set()

    async def run_item(work_id: str) -> None:
        """One claimed item. Whatever happens to it, the loop keeps polling."""
        global last_work_monotonic
        try:
            await execute_work_item(work_id, worker_id)
        except asyncio.CancelledError:
            if outer_cancel_requested():
                raise
            logger.warning("a search was cancelled mid-run; the worker keeps polling")
        except Exception as exc:  # the item's lease handles retries
            logger.exception("work item %s failed: %s", work_id, exc)
        finally:
            last_work_monotonic = time.monotonic()

    try:
        while not stop.is_set():
            last_poll_monotonic = time.monotonic()
            if len(running) >= slots:
                # Full: claim the next item as soon as one finishes.
                stopping = asyncio.ensure_future(stop.wait())
                try:
                    await asyncio.wait({*running, stopping}, return_when=asyncio.FIRST_COMPLETED, timeout=poll_interval_s)
                finally:
                    stopping.cancel()
                continue
            try:
                work_id = await claim_next_work_item(worker_id)
                if work_id:
                    last_work_monotonic = time.monotonic()
                    delay = poll_interval_s
                    logger.info("claimed work item %s", work_id)
                    task = asyncio.create_task(run_item(work_id))
                    running.add(task)
                    task.add_done_callback(running.discard)
                    continue
                if running:
                    last_work_monotonic = time.monotonic()
                _fire_pulse()
                if await _wait_or_wake(stop, delay):
                    delay = poll_interval_s
                else:
                    delay = next_poll_delay(delay, poll_interval_s)
            except asyncio.CancelledError:
                if stop.is_set() or outer_cancel_requested():
                    raise
            except Exception as exc:  # keep the loop alive; the item's lease handles retries
                logger.exception("worker loop error: %s", exc)
                await _wait(stop, poll_interval_s)
        if running:  # a normal stop lets the claimed items finish
            await asyncio.gather(*running, return_exceptions=True)
    finally:
        # Forced shutdown: cancelled items keep their lease and are reclaimed.
        for task in list(running):
            task.cancel()
        if running:
            await asyncio.gather(*running, return_exceptions=True)
        _wake = None
        _fire_pulse()  # release anything waiting on the idle pulse
        _pulse = None
        reconciler.cancel()
        scheduler.cancel()
        await asyncio.gather(reconciler, scheduler, return_exceptions=True)
