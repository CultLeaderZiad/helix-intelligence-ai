"""The expired-lease reaper must run as the worker role (no database needed).

Production log: "Work lease requeue failed ... InsufficientPrivilegeError ... work_items" on every start, because the
reaper used the API connection while the maintenance RLS policies on work_items only admit the worker role."""
import inspect

from app.services import work_outbox


def test_the_reaper_uses_the_worker_connection():
    source = inspect.getsource(work_outbox.requeue_expired_leases)
    assert "worker_session_maker()" in source
    assert "async_session_maker()" not in source.replace("worker_session_maker()", "")
