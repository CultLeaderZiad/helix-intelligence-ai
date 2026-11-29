from typing import Any, Dict, List, Optional
import hmac

from fastapi import APIRouter, Depends, Header, HTTPException, Query, Request
from app.core import markdown
from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.core.deps import account_rate_limit, get_db, get_current_user, require_feature
from app.models.user import User
from app.services import monitor_service
from app.services.billing_service import get_or_create_default_org

router = APIRouter()
_monitor_access = [Depends(require_feature("monitors"))]
_monitor_spend = _monitor_access + [
    Depends(account_rate_limit("account-monitor", "ACCOUNT_MONITOR_LIMIT", "ACCOUNT_MONITOR_WINDOW_S"))
]


class MonitorCreate(BaseModel):
    query: str = Field(..., min_length=1, max_length=300)
    name: Optional[str] = Field(None, max_length=200)
    cadence: str = "daily"
    filters: Optional[Dict[str, Any]] = None
    notify_in_app: bool = True
    notify_email: bool = False


class BrandMonitorCreate(BaseModel):
    page_id: Optional[str] = Field(None, max_length=40)
    brand_name: Optional[str] = Field(None, max_length=200)
    cadence: str = "weekly"
    notify_in_app: bool = True
    notify_email: bool = False


class MonitorUpdate(BaseModel):
    name: Optional[str] = Field(None, max_length=200)
    cadence: Optional[str] = None
    status: Optional[str] = None
    notify_in_app: Optional[bool] = None
    notify_email: Optional[bool] = None


async def _org_id(db: AsyncSession, user: User) -> str:
    org = await get_or_create_default_org(db, user)
    return org.id


@router.get("", dependencies=_monitor_access)
@router.get("/", dependencies=_monitor_access)
async def list_monitors(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> List[Dict[str, Any]]:
    return await monitor_service.list_monitors(db, await _org_id(db, current_user))


@router.post("", status_code=201, dependencies=_monitor_spend)
@router.post("/", status_code=201, dependencies=_monitor_spend)
async def create_monitor(
    payload: MonitorCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> Dict[str, Any]:
    return await monitor_service.create_monitor(
        db,
        user=current_user,
        org_id=await _org_id(db, current_user),
        name=payload.name or "",
        query=payload.query,
        cadence=payload.cadence,
        filters=payload.filters,
        notify_in_app=payload.notify_in_app,
        notify_email=payload.notify_email,
    )


@router.get("/brand/preview", dependencies=_monitor_access)
async def preview_brand_monitor(
    page_id: Optional[str] = Query(None, max_length=40),
    brand_name: Optional[str] = Query(None, max_length=200),
    cadence: str = Query("weekly"),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> Dict[str, Any]:
    """W9-2: the monitor "Monitor this brand" would create, with its record cost. 0 records."""
    return await monitor_service.brand_monitor_preview(
        db, org_id=await _org_id(db, current_user), page_id=page_id, brand_name=brand_name, cadence=cadence
    )


@router.post("/brand", status_code=201, dependencies=_monitor_spend)
async def create_brand_monitor(
    payload: BrandMonitorCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> Dict[str, Any]:
    """W9-2 one-click "Monitor this brand". Same plan limits, record-cap check
    (429 workspace_record_budget_reached), account rate limit (429) and duplicate check (409) as POST /monitors."""
    target = monitor_service.brand_monitor_target(payload.page_id, payload.brand_name)
    return await monitor_service.create_monitor(
        db,
        user=current_user,
        org_id=await _org_id(db, current_user),
        name=target["name"],
        query=target["query"],
        cadence=payload.cadence,
        filters=None,
        notify_in_app=payload.notify_in_app,
        notify_email=payload.notify_email,
    )


@router.get("/events", dependencies=_monitor_access)
async def list_events(
    request: Request,
    monitor_id: Optional[str] = Query(None),
    limit: int = Query(50, ge=1, le=100),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> Any:
    events = await monitor_service.get_monitor_events(
        db, await _org_id(db, current_user), monitor_id=monitor_id, limit=limit
    )
    if markdown.wants_markdown(request):
        return markdown.response(markdown.events_document(events))
    return events


@router.get("/events.md", dependencies=_monitor_access, include_in_schema=False)
async def list_events_markdown(
    monitor_id: Optional[str] = Query(None),
    limit: int = Query(50, ge=1, le=100),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> Any:
    events = await monitor_service.get_monitor_events(
        db, await _org_id(db, current_user), monitor_id=monitor_id, limit=limit
    )
    return markdown.response(markdown.events_document(events))


@router.patch("/{monitor_id}", dependencies=_monitor_access)
async def update_monitor(
    monitor_id: str,
    payload: MonitorUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> Dict[str, Any]:
    return await monitor_service.update_monitor(
        db, monitor_id, await _org_id(db, current_user), payload.model_dump(exclude_unset=True)
    )


@router.delete("/{monitor_id}", dependencies=_monitor_access)
async def delete_monitor(
    monitor_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> Dict[str, Any]:
    return await monitor_service.delete_monitor(db, monitor_id, await _org_id(db, current_user))


async def _can_ask(db: AsyncSession, user: User) -> bool:
    """True when the caller's plan includes Ask Helix (the strategy note is an Ask Helix feature)."""
    from app.services.billing_service import assert_can_spend

    try:
        await assert_can_spend(db, user, required_credits=0.0, feature_name="ask_helix", lock_row=False)
        return True
    except HTTPException:
        return False


@router.get("/{monitor_id}/dashboard", dependencies=_monitor_access)
async def monitor_dashboard(
    monitor_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> Dict[str, Any]:
    """State, explicit 0-100 score with its parts, this week against last, weekly trend and the saved strategy note."""
    from app.services import monitor_dashboard as dashboard

    return await dashboard.build(db, await _org_id(db, current_user), monitor_id, await _can_ask(db, current_user))


@router.post("/{monitor_id}/strategy", dependencies=_monitor_access + [Depends(require_feature("ask_helix")),
                                                                         Depends(account_rate_limit("account-monitor", "ACCOUNT_MONITOR_LIMIT", "ACCOUNT_MONITOR_WINDOW_S"))])
async def monitor_strategy(
    monitor_id: str,
    lang: str = Query("en", pattern="^(en|ar)$"),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> Dict[str, Any]:
    """How to compete with this competitor, written from the dashboard facts, recent searches and the knowledge base."""
    from app.services import monitor_dashboard as dashboard

    return await dashboard.generate_strategy(db, current_user, await _org_id(db, current_user), monitor_id, lang)


@router.post("/{monitor_id}/run", dependencies=_monitor_spend)
async def run_monitor_now(
    monitor_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> Dict[str, Any]:
    return await monitor_service.run_now(db, monitor_id, await _org_id(db, current_user))


@router.post("/tick")
async def tick(
    x_cron_secret: Optional[str] = Header(None, alias="X-Cron-Secret"),
) -> Dict[str, Any]:
    """Dispatch every monitor that is due.

    Deliberately not tied to Render Cron Jobs, which are a paid service type.
    Any scheduler that can send an HTTP POST with a header works, including the
    free ones already used to keep the instance warm.

    Returns as soon as the runs are dispatched — a discovery run takes minutes,
    far longer than a cron provider will hold a request open.
    """
    if not settings.CRON_SECRET:
        # Closed by default: an unconfigured deployment must not expose a way
        # to spend an organisation's credits.
        raise HTTPException(
            status_code=503,
            detail="Monitor scheduling is not configured (CRON_SECRET is unset).",
        )
    if not x_cron_secret or not hmac.compare_digest(x_cron_secret, settings.CRON_SECRET):
        raise HTTPException(status_code=403, detail="Invalid cron secret.")


    return await monitor_service.tick()
