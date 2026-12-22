"""Hard stops for paid provider calls, independent of credits.

* ``DISCOVER_ENABLED=false`` pauses Discover: no new searches, no monitor
  runs, and queued jobs stop before their first provider call (refunded).
* ``DISCOVER_DAILY_PROVIDER_CALL_CAP`` caps paid provider calls (ad-library
  providers and query translation) across all workspaces per UTC day.
* ``DISCOVER_DAILY_PROVIDER_CALLS_PER_WORKSPACE`` caps one workspace's share,
  so a single workspace cannot use up the global budget.
* ``DISCOVER_MAX_SEARCHES_PER_WORKSPACE_PER_DAY`` caps searches a workspace
  starts per UTC day (cache hits do not count).
* A workspace's plan can override both per-workspace caps (``plans.limits``:
  ``searches_per_day``; its provider-call cap becomes twice that). The global
  daily cap still applies on top.

Counters live in ``provider_call_budget`` (global) and
``workspace_daily_usage`` (per workspace). Each reservation is an atomic upsert
in its own short transaction; a refused reservation is rolled back so it does
not count. Refunds never touch these counters: a refunded search still counts
toward every cap. Any error reaching a counter refuses the call (fails closed).
"""
from __future__ import annotations

import logging
from typing import Optional

from sqlalchemy import text

from app.core.config import settings

logger = logging.getLogger(__name__)

PAUSED = "paused"
BUDGET = "budget"
WORKSPACE_BUDGET = "workspace_budget"
RECORD_BUDGET = "record_budget"
WORKSPACE_RECORD_BUDGET = "workspace_record_budget"

_DAY = "(now() AT TIME ZONE 'utc')::date"
_RESERVE_SQL = text(
    "INSERT INTO provider_call_budget (day, calls, updated_at) "
    f"VALUES ({_DAY}, 1, now()) "
    "ON CONFLICT (day) DO UPDATE SET calls = provider_call_budget.calls + 1, updated_at = now() "
    "RETURNING calls"
)
_WORKSPACE_CALL_SQL = text(
    "INSERT INTO workspace_daily_usage (day, org_id, searches, provider_calls, updated_at) "
    f"VALUES ({_DAY}, :org_id, 0, 1, now()) "
    "ON CONFLICT (day, org_id) DO UPDATE SET "
    "provider_calls = workspace_daily_usage.provider_calls + 1, updated_at = now() "
    "RETURNING provider_calls"
)
_WORKSPACE_SEARCH_SQL = text(
    "INSERT INTO workspace_daily_usage (day, org_id, searches, provider_calls, updated_at) "
    f"VALUES ({_DAY}, :org_id, 1, 0, now()) "
    "ON CONFLICT (day, org_id) DO UPDATE SET "
    "searches = workspace_daily_usage.searches + 1, updated_at = now() "
    "RETURNING searches"
)


_PLAN_LIMITS_SQL = text(
    "SELECT p.limits, (u.is_platform_admin OR u.role = 'admin') AS owner_is_admin "
    "FROM organizations o LEFT JOIN plans p ON p.id = o.plan_id LEFT JOIN users u ON u.id = o.owner_id "
    "WHERE o.id = :org_id"
)

# A platform admin's own workspace runs without per-workspace caps (their testing and support work).
# The money guards stay: the global monthly provider record budget still stops paid calls.
ADMIN_LIMITS = {
    "_admin": True, "searches_per_day": 1000, "monitors": 500, "records_per_month": 100000,
    "alerts_per_day": 10000, "alert_telegram_chats": 20, "alert_webhooks": 20,
    "teardowns_per_day": 10000, "agent_messages_per_day": 10000, "agent_generations_per_day": 10000,
}


def resolve_limits(limits, owner_is_admin) -> dict:
    if owner_is_admin:
        return dict(ADMIN_LIMITS)
    return limits if isinstance(limits, dict) else {}


async def plan_limits(db, org_id: Optional[str]) -> dict:
    """The workspace plan's limits (plans.limits), or {} for global defaults; generous for an admin's own workspace."""
    workspace = _org(org_id)
    if not workspace:
        return {}
    row = (await db.execute(_PLAN_LIMITS_SQL, {"org_id": workspace})).first()
    return resolve_limits(row[0] if row else None, bool(row[1]) if row else False)


def search_cap(limits: dict) -> int:
    value = limits.get("searches_per_day")
    return int(settings.DISCOVER_MAX_SEARCHES_PER_WORKSPACE_PER_DAY) if value is None else int(value)


def workspace_call_cap(limits: dict) -> int:
    """A brand search can use two provider tasks, so a plan's cap is 2x its searches."""
    base = int(settings.DISCOVER_DAILY_PROVIDER_CALLS_PER_WORKSPACE)
    value = limits.get("searches_per_day")
    return base if value is None else max(base, 2 * int(value))


def discover_paused() -> bool:
    return not settings.DISCOVER_ENABLED


def _org(org_id: Optional[str]) -> Optional[str]:
    value = str(org_id or "").strip()
    return value if value and value.lower() != "none" else None


async def reserve_provider_call(provider: str, org_id: Optional[str] = None) -> str | None:
    """Reserve one paid call. Returns None when allowed, else PAUSED, BUDGET or WORKSPACE_BUDGET."""
    if discover_paused():
        return PAUSED
    cap = int(settings.DISCOVER_DAILY_PROVIDER_CALL_CAP)
    if cap <= 0:
        return BUDGET
    workspace = _org(org_id)
    from app.db.session import async_session_maker

    try:
        async with async_session_maker() as db:
            limits = await plan_limits(db, workspace) if workspace else {}
            admin_workspace = bool(limits.get("_admin"))
            calls = (await db.execute(_RESERVE_SQL)).scalar_one()
            if calls > cap and not admin_workspace:
                await db.rollback()
                logger.warning("Daily provider call cap reached (%s); refused %s call", cap, provider)
                return BUDGET
            if workspace:
                workspace_cap = workspace_call_cap(limits)
                used = (await db.execute(_WORKSPACE_CALL_SQL, {"org_id": workspace})).scalar_one()
                if workspace_cap <= 0 or used > workspace_cap:
                    await db.rollback()
                    logger.warning("Workspace provider call cap reached for %s; refused %s call", workspace, provider)
                    return WORKSPACE_BUDGET
            await db.commit()
            return None
    except Exception as exc:  # fail closed
        logger.error("Provider budget unavailable; refusing %s call: %s", provider, exc)
        return BUDGET


async def reserve_search_slot(org_id: str) -> bool:
    """Count one new search for the workspace today; False when over the daily cap.

    Committed on its own so it stays counted even if the search later fails
    or is refunded.
    """
    workspace = _org(org_id)
    if workspace is None:
        return False
    from app.db.session import async_session_maker

    try:
        async with async_session_maker() as db:
            cap = search_cap(await plan_limits(db, workspace))
            if cap <= 0:
                return False
            used = (await db.execute(_WORKSPACE_SEARCH_SQL, {"org_id": workspace})).scalar_one()
            if used > cap:
                await db.rollback()
                return False
            await db.commit()
            return True
    except Exception as exc:  # fail closed
        logger.error("Search counter unavailable; refusing search for %s: %s", workspace, exc)
        return False


_RECORDS_SQL = text(
    "INSERT INTO provider_record_budget (provider, period_start, records, updated_at) "
    "VALUES (:provider, date_trunc('month', now() AT TIME ZONE 'utc')::date, :n, now()) "
    "ON CONFLICT (provider, period_start) DO UPDATE SET "
    "records = provider_record_budget.records + :n, updated_at = now() "
    "RETURNING records"
)


_WORKSPACE_RECORDS_SQL = text(
    "INSERT INTO workspace_daily_usage (day, org_id, searches, provider_calls, records, updated_at) "
    f"VALUES ({_DAY}, :org_id, 0, 0, :n, now()) "
    "ON CONFLICT (day, org_id) DO UPDATE SET "
    "records = workspace_daily_usage.records + :n, updated_at = now()"
)
_WORKSPACE_MONTH_SQL = text(
    "SELECT COALESCE(SUM(records), 0) FROM workspace_daily_usage "
    "WHERE org_id = :org_id AND day >= date_trunc('month', now() AT TIME ZONE 'utc')::date"
)
_GLOBAL_MONTH_SQL = text(
    "SELECT COALESCE(SUM(records), 0) FROM provider_record_budget "
    "WHERE provider = :provider AND period_start = date_trunc('month', now() AT TIME ZONE 'utc')::date"
)


def global_record_cap(monthly_budget: int) -> int:
    """The paid budget, lowered to METAPI_GLOBAL_SAFETY_STOP when that is set."""
    stop = int(settings.METAPI_GLOBAL_SAFETY_STOP)
    return min(int(monthly_budget), stop) if stop > 0 else int(monthly_budget)


def workspace_record_cap(limits: dict) -> int:
    value = limits.get("records_per_month")
    return int(settings.METAPI_WORKSPACE_MONTHLY_RECORDS) if value is None else int(value)


# Monitor runs per month by cadence (worst case: a 31-day month). Sub-daily
# cadences only run that often when the scheduling floor allows it.
RUNS_PER_MONTH = {"every_6h": 124, "every_12h": 62, "daily": 31, "weekly": 5}


def search_record_estimate() -> int:
    """Worst-case records one monitor run reserves: the keyword step plus the
    page step, each clamped like the real tasks."""
    return task_record_count(settings.METAPI_RESOLVE_COUNT) + task_record_count(15)


def discover_record_estimate() -> int:
    """The same for a Discover search, which reads more keyword ads and looks
    a second time, through ended ads, when the brand's page is not found. A
    website whose own Facebook page id has no ads adds one empty page task,
    which is settled back to zero."""
    return 2 * task_record_count(settings.METAPI_DISCOVER_RESOLVE_COUNT) + task_record_count(15)


def page_search_record_estimate() -> int:
    """A page-id search or monitor runs only the advertiser task."""
    return task_record_count(15)


def monitor_month_estimate(cadence: str, per_run: int | None = None) -> int:
    runs = RUNS_PER_MONTH.get(cadence, 31)
    return runs * (search_record_estimate() if per_run is None else int(per_run))


def task_record_count(requested) -> int:
    """Records to ask Metapi for in one task: never above METAPI_MAX_RECORDS_PER_TASK."""
    try:
        n = int(requested or 0)
    except (TypeError, ValueError):
        n = 0
    cap = int(settings.METAPI_MAX_RECORDS_PER_TASK)
    return cap if n <= 0 else min(n, cap)


async def reserve_provider_records(
    provider: str, records: int, monthly_budget: int, org_id: Optional[str] = None
) -> bool:
    """Reserve ``records`` against the workspace's monthly cap and the global one.

    Metapi bills records, so each task reserves its ``count`` before it is
    created. Both counters move in one transaction: a refusal by either rolls
    back both. Errors refuse (fail closed). Refunds never lower the counters.
    """
    n = max(0, int(records))
    global_cap = global_record_cap(monthly_budget)
    if global_cap <= 0 or n == 0:
        return n == 0 and global_cap > 0
    workspace = _org(org_id)
    from app.db.session import async_session_maker

    try:
        async with async_session_maker() as db:
            if workspace:
                cap = workspace_record_cap(await plan_limits(db, workspace))
                await db.execute(_WORKSPACE_RECORDS_SQL, {"org_id": workspace, "n": n})
                used = int((await db.execute(_WORKSPACE_MONTH_SQL, {"org_id": workspace})).scalar_one())
                if cap <= 0 or used > cap:
                    await db.rollback()
                    logger.warning("Workspace %s monthly record cap reached (%s); refused %s records", workspace, cap, n)
                    return False
            used = (await db.execute(_RECORDS_SQL, {"provider": provider, "n": n})).scalar_one()
            if used > global_cap:
                await db.rollback()
                logger.warning("%s monthly record cap reached (%s); refused %s records", provider, global_cap, n)
                return False
            await db.commit()
            return True
    except Exception as exc:  # fail closed
        logger.error("Record budget unavailable; refusing %s task: %s", provider, exc)
        return False


async def record_usage(db, org_id: Optional[str], provider: str = "metapi") -> dict:
    """This month's stored record counts for the usage meter (read only)."""
    workspace = _org(org_id)
    used = 0
    cap = int(settings.METAPI_WORKSPACE_MONTHLY_RECORDS)
    if workspace:
        cap = workspace_record_cap(await plan_limits(db, workspace))
        used = int((await db.execute(_WORKSPACE_MONTH_SQL, {"org_id": workspace})).scalar_one())
    global_used = int((await db.execute(_GLOBAL_MONTH_SQL, {"provider": provider})).scalar_one())
    return {
        "records_used_this_month": used,
        "records_cap_this_month": cap,
        "records_per_search_max": int(settings.METAPI_MAX_RECORDS_PER_TASK),
        "platform_records_paused": global_used >= global_record_cap(int(settings.METAPI_MONTHLY_RECORD_BUDGET)),
        # W9: what the UI shows before a paid run (estimates, never reservations).
        "records_remaining_this_month": max(0, cap - used),
        "records_warning": cap <= 0 or used >= 0.8 * cap,
        "records_estimates": {
            "discover_search": discover_record_estimate(),
            "monitor_run": search_record_estimate(),
            "monitor_month": {c: monitor_month_estimate(c) for c in RUNS_PER_MONTH},
        },
    }


async def settle_provider_records(provider: str, reserved: int, returned: int, org_id: Optional[str] = None) -> None:
    """Correct a finished task's reservation to the ads it returned. Never raises.

    The workspace pays for the ads it got, so a search that finds nothing costs
    none of its monthly allowance. The platform total guards real money and is
    only ever corrected upward: Metapi can return more than it was asked for.
    """
    delta = int(returned) - int(reserved)
    if not delta:
        return
    from app.db.session import async_session_maker

    try:
        async with async_session_maker() as db:
            if delta > 0:
                await db.execute(_RECORDS_SQL, {"provider": provider, "n": delta})
            workspace = _org(org_id)
            if workspace:
                await db.execute(_WORKSPACE_RECORDS_SQL, {"org_id": workspace, "n": delta})
            await db.commit()
    except Exception as exc:  # the reservation stands, which is the safe side
        logger.warning("Could not settle %s records: %s", provider, exc)


async def record_refusal(db, org_id: Optional[str], provider: str = "metapi") -> Optional[str]:
    """Why a new search would be refused before any provider call, else None.

    Refused when not even the first task of a search fits, so the user is
    told now instead of after a failed job. A larger second task is still
    checked by reserve_provider_records before it is sent.
    """
    # The smallest task a search can start with (a page-id search: 15),
    # clamped like _run_task; refusing on the per-task maximum would block
    # searches that still fit.
    need = task_record_count(15)
    usage = await record_usage(db, org_id, provider)
    if usage["platform_records_paused"]:
        return RECORD_BUDGET
    global_used = int((await db.execute(_GLOBAL_MONTH_SQL, {"provider": provider})).scalar_one())
    if global_used + need > global_record_cap(int(settings.METAPI_MONTHLY_RECORD_BUDGET)):
        return RECORD_BUDGET
    if usage["records_used_this_month"] + need > usage["records_cap_this_month"]:
        return WORKSPACE_RECORD_BUDGET
    return None


def record_refusal_detail(refusal: str) -> dict:
    """The 429 body for a record_refusal() result (Discover and monitors)."""
    platform = refusal == RECORD_BUDGET
    return {
        "code": "platform_record_budget_reached" if platform else "workspace_record_budget_reached",
        "message": (
            "Live searches are paused for everyone until the monthly data budget resets on the 1st (UTC). "
            "Saved searches and past results stay available."
            if platform else
            "This workspace has used its live-search data for this month. "
            "Saved searches and past results stay available. Resets on the 1st (UTC)."
        ),
    }
