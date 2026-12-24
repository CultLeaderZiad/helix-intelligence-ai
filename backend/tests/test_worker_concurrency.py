"""One slow search must not hold up the ones queued behind it."""
import asyncio

import pytest

from app.services import job_runner


async def _run(monkeypatch, slots, items, execute):
    import app.services.job_reconciliation as rec
    import app.services.work_outbox as ob

    async def nothing(*_):
        return None

    async def forever(*_):
        await asyncio.Event().wait()

    queue = list(items)

    async def claim(owner):
        return queue.pop(0) if queue else None

    monkeypatch.setattr(job_runner._settings(), "WORKER_CONCURRENCY", slots, raising=False)
    monkeypatch.setattr(rec, "reconcile_once", nothing)
    monkeypatch.setattr(rec, "reconciliation_loop", forever)
    monkeypatch.setattr(job_runner, "monitor_scheduler_loop", forever)
    monkeypatch.setattr(ob, "claim_next_work_item", claim)
    monkeypatch.setattr(ob, "execute_work_item", execute)
    stop = asyncio.Event()
    return stop, asyncio.create_task(job_runner.run_jobs(stop, "t", poll_interval_s=0.01)), queue


@pytest.mark.asyncio
async def test_items_run_side_by_side_up_to_the_limit(monkeypatch):
    release, active, peak, done = asyncio.Event(), set(), [0], []

    async def execute(work_id, owner):
        active.add(work_id)
        peak[0] = max(peak[0], len(active))
        if work_id == "slow":
            await release.wait()
        else:
            await asyncio.sleep(0.02)
        active.discard(work_id)
        done.append(work_id)

    stop, task, queue = await _run(monkeypatch, 2, ["slow", "a", "b", "c"], execute)
    await asyncio.sleep(0.4)
    assert done == ["a", "b", "c"]  # all finished while "slow" was still running
    assert peak[0] == 2 and not queue
    stop.set()
    await asyncio.sleep(0.05)
    assert not task.done()  # a normal stop waits for the claimed item
    release.set()
    await asyncio.wait_for(task, 2)
    assert done[-1] == "slow"


@pytest.mark.asyncio
async def test_a_forced_stop_cancels_running_items_and_a_failure_does_not_stop_the_loop(monkeypatch):
    cancelled = []

    async def execute(work_id, owner):
        if work_id == "bad":
            raise RuntimeError("boom")
        try:
            await asyncio.Event().wait()
        except asyncio.CancelledError:
            cancelled.append(work_id)
            raise

    stop, task, queue = await _run(monkeypatch, 2, ["bad", "x", "y"], execute)
    await asyncio.sleep(0.2)
    assert not task.done() and not queue
    task.cancel()
    with pytest.raises(asyncio.CancelledError):
        await task
    assert sorted(cancelled) == ["x", "y"]
