import datetime
import math
import uuid
from typing import List, Optional, Dict, Any
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, func, text
from fastapi import HTTPException

from app.schemas.admin import (
    AdminOverviewStats, AdminJobRow, AdminSystemHealth, AdminServiceHealth,
    PlanSchema, PlanCreate, PlanUpdate, AdminOrganizationRow, GrantCreditsRequest,
    SwitchPlanRequest, UpdateFeatureFlagsRequest, AdminUsageSummary,
    ProviderUsageBreakdown, AdminUsageRow, AdminUserRow, ImpersonateResponse,
    AdminUsageLogsFilterResponse
)
from app.models.organization import Organization
from app.models.user import User
from app.models.plan import Plan
from app.models.usage_log import UsageLog
from app.models.scrape_job import ScrapeJob
from app.models.api_usage import ExternalApiUsage
from app.models.notification import Notification
from app.core.config import settings
from app.core.security import create_access_token
from app.services.billing_service import access_states_for_orgs, is_platform_admin
from app.services.query_bounds import ADMIN_LIST_CAP, pagination_bounds


async def _primary_org_id(db: AsyncSession, user_id: str) -> Optional[str]:
    result = await db.execute(
        select(Organization.id)
        .where(Organization.owner_id == user_id)
        .order_by(Organization.id)
        .limit(1)
    )
    return result.scalar_one_or_none()


async def record_admin_audit_event(
    db: AsyncSession,
    actor_id: str,
    operation: str,
    metadata: Dict[str, Any],
    *,
    org_id: Optional[str] = None,
) -> None:
    """Persist privileged actions in the existing tenant-scoped admin log."""
    audit_org_id = org_id or await _primary_org_id(db, actor_id)
    if audit_org_id is None:
        raise HTTPException(
            status_code=409,
            detail={
                "code": "admin_audit_context_missing",
                "message": "This admin action cannot be saved without an audit workspace.",
            },
        )
    db.add(UsageLog(
        org_id=audit_org_id,
        user_id=actor_id,
        provider="admin",
        operation=operation,
        units=1.0,
        cost_usd=0.0,
        credits_deducted=0.0,
        requests_used=0,
        metadata_json=metadata,
    ))


def _limit_or_fallback(value, fallback):
    """None means the column was never set. Zero is a real limit."""
    return fallback if value is None else value


def _own_plan_flags(incoming: Optional[Dict[str, bool]], current: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    """A plan form never changes the platform-wide social search switch, even when it was opened before the switch moved."""
    from app.services.social_search_service import OFF_FLAG

    flags = {k: v for k, v in (incoming or {}).items() if k != OFF_FLAG}
    if (current or {}).get(OFF_FLAG) is True:
        flags[OFF_FLAG] = True
    return flags


async def social_search_settings(db: AsyncSession) -> Dict[str, Any]:
    from app.services import social_search_service as social

    return {"available": social.enabled(), "enabled": await social.switched_on(db), "default_per_day": social.default_limit(),
            "max_per_day": social.MAX_LIMIT}


async def set_social_search_enabled(db: AsyncSession, enabled: bool, actor_id: str) -> Dict[str, Any]:
    """Switch social search in Ask Helix on or off for every user."""
    from app.services.social_search_service import OFF_FLAG

    for plan in (await db.execute(select(Plan).with_for_update())).scalars().all():
        flags = {k: v for k, v in (plan.feature_flags or {}).items() if k != OFF_FLAG}
        plan.feature_flags = flags if enabled else {**flags, OFF_FLAG: True}
    await record_admin_audit_event(db, actor_id, "admin_social_search_switched", {"enabled": enabled})
    await db.commit()
    return await social_search_settings(db)


async def set_user_social_limit(db: AsyncSession, target_user_id: str, limit: Optional[int], actor_id: str) -> Dict[str, Any]:
    """Searches a day for one user; None goes back to the default, 0 turns it off for them."""
    from app.services import social_search_service as social

    user = (await db.execute(select(User).where(User.id == target_user_id).with_for_update())).scalar_one_or_none()
    if user is None:
        raise HTTPException(status_code=404, detail="User not found")
    metadata = {k: v for k, v in (user.signup_metadata or {}).items() if k != social.LIMIT_KEY}
    user.signup_metadata = metadata if limit is None else {**metadata, social.LIMIT_KEY: limit}
    await record_admin_audit_event(db, actor_id, "admin_user_social_limit_updated", {"target_user_id": user.id, "limit": limit},
                                   org_id=await _primary_org_id(db, user.id))
    await db.commit()
    return {"user_id": user.id, "social_limit": social.user_limit(user), "social_limit_custom": limit is not None}


def _iso_utc(value: Optional[datetime.datetime]) -> Optional[str]:
    if value is None:
        return None
    if value.tzinfo is None:
        value = value.replace(tzinfo=datetime.timezone.utc)
    else:
        value = value.astimezone(datetime.timezone.utc)
    return value.isoformat().replace("+00:00", "Z")


GRANTABLE_FEATURES = frozenset({
    "discover",
    "swipe_files",
    "monitors",
    "team_accounts",
    "ask_helix",
})

# Credential-bearing keys live in organizations.custom_feature_flags (Hunter
# keys, LinkedIn cookies) and must never leave the server.
_CREDENTIAL_FLAG_MARKERS = ("api_key", "apikey", "cookie", "secret", "token", "password")


def _redact_flags(flags) -> dict:
    """Strip credential-bearing entries from a feature-flag mapping."""
    return {
        k: v
        for k, v in dict(flags or {}).items()
        if not any(marker in str(k).lower() for marker in _CREDENTIAL_FLAG_MARKERS)
    }

async def get_overview(db: AsyncSession) -> AdminOverviewStats:
    org_count = await db.scalar(select(func.count(Organization.id))) or 0
    active_jobs = await db.scalar(select(func.count(ScrapeJob.id)).where(ScrapeJob.status == "running")) or 0
    total_credits = await db.scalar(select(func.sum(UsageLog.credits_deducted))) or 0.0
    total_cost = await db.scalar(select(func.sum(UsageLog.cost_usd))) or 0.0

    now = datetime.datetime.now(datetime.timezone.utc)
    start_of_day = now.replace(hour=0, minute=0, second=0, microsecond=0)
    today_api_calls = await db.scalar(select(func.count(ExternalApiUsage.id)).where(ExternalApiUsage.created_at >= start_of_day)) or 0
    today_api_spend = await db.scalar(select(func.sum(ExternalApiUsage.estimated_cost_usd)).where(ExternalApiUsage.created_at >= start_of_day)) or 0.0

    async def outcomes(since) -> Dict[str, int]:
        rows = (await db.execute(
            select(ExternalApiUsage.status, func.count(ExternalApiUsage.id))
            .where(ExternalApiUsage.created_at >= since)
            .group_by(ExternalApiUsage.status)
        )).all()
        return {status: int(count) for status, count in rows}

    month = await outcomes(now - datetime.timedelta(days=30))
    day = await outcomes(now - datetime.timedelta(hours=24))
    finished = month.get("success", 0) + month.get("failed", 0)
    # Degraded: every search provider call that finished in the last day failed.
    degraded = bool(day.get("failed")) and not day.get("success")

    return AdminOverviewStats(
        organizations=org_count,
        active_scrape_jobs=active_jobs,
        system_health="degraded" if degraded else "operational",
        api_error_rate=round(100 * month.get("failed", 0) / finished, 2) if finished else 0.0,
        window_label="30 days",
        total_credits_consumed=round(float(total_credits), 2),
        total_provider_cost_usd=round(float(total_cost), 4),
        today_api_calls=today_api_calls,
        today_api_spend=round(float(today_api_spend), 4)
    )

async def list_jobs(db: AsyncSession) -> list[AdminJobRow]:
    query = select(ScrapeJob, Organization).outerjoin(Organization, ScrapeJob.org_id == Organization.id).order_by(ScrapeJob.created_at.desc()).limit(30)
    result = await db.execute(query)
    rows = result.all()
    
    jobs = []
    for job, org in rows:
        jobs.append(AdminJobRow(
            job_id=job.id,
            organization=org.name if org else job.org_id,
            query=job.query,
            status=job.status,
            records=job.record_count or 0,
            duration_ms=job.elapsed_ms or 0,
            created_at=_iso_utc(job.created_at) or ""
        ))
    return jobs

async def get_health(db: AsyncSession) -> AdminSystemHealth:
    """Real system health, derived from actual request outcomes in the
    last 24h. Nothing here is hardcoded: each provider row reports the
    successes/failures recorded in the database, and providers with no
    recorded traffic report "unknown" rather than "success"."""
    now = datetime.datetime.now(datetime.timezone.utc)
    window = now - datetime.timedelta(hours=24)
    checked_at = _iso_utc(now) or ""
    services: List[AdminServiceHealth] = []

    def _row_status(success: int, failed: int) -> str:
        if failed and not success:
            return "danger"
        if failed and success:
            return "warning"
        if success:
            return "success"
        return "unknown"

    # --- PostgreSQL: live probe ---
    db_status, db_detail, db_latency = "danger", "Disconnected", None
    try:
        start = datetime.datetime.now()
        await db.execute(text("SELECT 1"))
        db_latency = int((datetime.datetime.now() - start).total_seconds() * 1000)
        db_status = "success"
        db_detail = "Connected — live probe"
    except Exception as e:
        db_detail = f"Probe failed: {str(e)[:120]}"
    services.append(AdminServiceHealth(
        id="db-neon", name="PostgreSQL",
        status=db_status, detail=db_detail,
        latency_ms=db_latency, last_checked=checked_at,
    ))

    # --- AI text providers (insights / pattern synthesis): UsageLog outcomes ---
    ai_rows = (await db.execute(
        select(UsageLog.provider, UsageLog.metadata_json, UsageLog.id)
        .where(UsageLog.created_at >= window)
        .where(UsageLog.operation.in_(("ai_insight", "pattern_synthesis")))
    )).all()
    ai_stats: Dict[str, Dict[str, int]] = {}
    for provider, metadata, _id in ai_rows:
        stats = ai_stats.setdefault(provider or "unknown", {"success": 0, "failed": 0})
        if isinstance(metadata, dict) and metadata.get("status") == "failed":
            stats["failed"] += 1
        else:
            stats["success"] += 1
    if ai_stats:
        for provider, stats in sorted(ai_stats.items()):
            services.append(AdminServiceHealth(
                id=f"ai-{provider}",
                name=f"AI Analysis — {provider}",
                status=_row_status(stats["success"], stats["failed"]),
                detail=f"{stats['success']} succeeded, {stats['failed']} failed in last 24h",
                latency_ms=None, last_checked=checked_at,
            ))
    else:
        services.append(AdminServiceHealth(
            id="ai-analysis", name="AI Analysis Providers",
            status="unknown", detail="No AI analysis requests in the last 24h",
            latency_ms=None, last_checked=checked_at,
        ))

    # --- Scraping providers: ExternalApiUsage outcomes ---
    scrape_rows = (await db.execute(
        select(ExternalApiUsage.provider, ExternalApiUsage.status)
        .where(ExternalApiUsage.created_at >= window)
    )).all()
    scrape_stats: Dict[str, Dict[str, int]] = {}
    for provider, status in scrape_rows:
        stats = scrape_stats.setdefault(provider or "unknown", {"success": 0, "failed": 0, "attempted": 0})
        if status in ("success", "failed", "attempted"):
            stats[status] += 1
    if scrape_stats:
        for provider, stats in sorted(scrape_stats.items()):
            detail = (
                f"{stats['success']} succeeded, {stats['failed']} failed"
                + (f", {stats['attempted']} pending" if stats["attempted"] else "")
                + " in last 24h"
            )
            services.append(AdminServiceHealth(
                id=f"scraper-{provider}",
                name=f"Scraper — {provider}",
                status=_row_status(stats["success"], stats["failed"]),
                detail=detail,
                latency_ms=None, last_checked=checked_at,
            ))
    else:
        services.append(AdminServiceHealth(
            id="scrapers", name="Ad-Library Scrapers",
            status="unknown", detail="No scrape requests in the last 24h",
            latency_ms=None, last_checked=checked_at,
        ))

    has_danger = any(s.status == "danger" for s in services)
    state = "degraded" if has_danger else "operational"
    return AdminSystemHealth(state=state, services=services)

# --- Plans Management ---
def _pricing(plan):
    from app.schemas.pricing import PlanPricing

    raw = getattr(plan, "pricing", None)
    if not isinstance(raw, dict):
        return None
    try:
        return PlanPricing.model_validate(raw)
    except Exception:  # a hand-edited row must not break the admin list
        return None


def _limits(plan):
    from app.schemas.pricing import PlanLimits

    raw = getattr(plan, "limits", None)
    if not isinstance(raw, dict):
        return None
    try:
        return PlanLimits.model_validate(raw)
    except Exception:
        return None


def plan_grantable_features(plan) -> List[str]:
    """The grantable features this plan switches on, in a stable order."""
    flags = getattr(plan, "feature_flags", None) or {}
    return sorted(k for k, v in flags.items() if k in GRANTABLE_FEATURES and v is True)


def plan_trial_days(plan) -> int:
    """Free-trial days for a plan: its own setting, else SIGNUP_TRIAL_DAYS. 0 = no trial."""
    pricing = _pricing(plan)
    own = getattr(pricing, "trial_days", None) if pricing is not None else None
    return max(0, int(settings.SIGNUP_TRIAL_DAYS if own is None else own))


async def list_public_pricing(db: AsyncSession):
    """Listed plans for /pricing, plus the sign-up trial terms. No auth."""
    from app.schemas.pricing import PublicPlan, PublicPricing

    from app.services import whop_billing

    purchasable = whop_billing.configured_for_checkout()
    purchasable_plans = set(whop_billing.plan_map().values())
    plans = []
    for p in (await db.execute(select(Plan))).scalars().all():
        pricing = _pricing(p)
        if pricing is None or not pricing.listed:
            continue
        plans.append(PublicPlan(
            id=p.id, name=p.name, price_monthly=p.price_monthly, pricing=pricing,
            checkout=purchasable and p.id in purchasable_plans,
            limits=_limits(p),
            feature_flags=plan_grantable_features(p),
            trial_days=plan_trial_days(p),
        ))
    plans.sort(key=lambda item: (item.pricing.order, item.price_monthly or 0, item.name))
    return PublicPricing(
        trial_days=int(settings.SIGNUP_TRIAL_DAYS),
        trial_features=[f for f in settings.SIGNUP_TRIAL_FEATURES if f in GRANTABLE_FEATURES],
        plans=plans,
    )


async def list_plans(db: AsyncSession) -> List[PlanSchema]:
    result = await db.execute(select(Plan).order_by(Plan.created_at.asc()))
    plans = result.scalars().all()
    return [
        PlanSchema(
            id=p.id,
            name=p.name,
            type=p.type,
            credit_allowance=p.credit_allowance,
            daily_credit_limit=p.daily_credit_limit,
            daily_image_limit=_limit_or_fallback(getattr(p, "daily_image_limit", None), 5),
            daily_video_limit=_limit_or_fallback(getattr(p, "daily_video_limit", None), 3),
            price_monthly=getattr(p, "price_monthly", 0.0) or 0.0,
            price_per_credit=p.price_per_credit,
            feature_flags=p.feature_flags or {},
            pricing=_pricing(p),
            limits=_limits(p),
            created_by_admin_id=p.created_by_admin_id,
            created_at=_iso_utc(p.created_at)
        )
        for p in plans
    ]

async def create_plan(db: AsyncSession, plan_in: PlanCreate, admin_id: str) -> PlanSchema:
    plan_id = f"plan_{uuid.uuid4().hex[:8]}"
    new_plan = Plan(
        id=plan_id,
        name=plan_in.name,
        type=plan_in.type,
        credit_allowance=plan_in.credit_allowance,
        daily_credit_limit=plan_in.daily_credit_limit,
        daily_image_limit=_limit_or_fallback(plan_in.daily_image_limit, 5),
        daily_video_limit=_limit_or_fallback(plan_in.daily_video_limit, 3),
        price_monthly=plan_in.price_monthly or 0.0,
        price_per_credit=plan_in.price_per_credit,
        feature_flags=_own_plan_flags(plan_in.feature_flags),
        pricing=plan_in.pricing.model_dump() if plan_in.pricing else None,
        limits=plan_in.limits.model_dump() if plan_in.limits else None,
        created_by_admin_id=admin_id
    )
    db.add(new_plan)
    await db.commit()
    await db.refresh(new_plan)
    return PlanSchema(
        id=new_plan.id,
        name=new_plan.name,
        type=new_plan.type,
        credit_allowance=new_plan.credit_allowance,
        daily_credit_limit=new_plan.daily_credit_limit,
        daily_image_limit=new_plan.daily_image_limit,
        daily_video_limit=new_plan.daily_video_limit,
        price_monthly=new_plan.price_monthly,
        price_per_credit=new_plan.price_per_credit,
        feature_flags=new_plan.feature_flags or {},
        pricing=_pricing(new_plan),
            limits=_limits(new_plan),
        created_by_admin_id=new_plan.created_by_admin_id,
        created_at=_iso_utc(new_plan.created_at)
    )

async def update_plan(db: AsyncSession, plan_id: str, plan_update: PlanUpdate) -> PlanSchema:
    plan = (await db.execute(select(Plan).where(Plan.id == plan_id))).scalar_one_or_none()
    if not plan:
        raise HTTPException(status_code=404, detail="Plan not found")

    if plan_update.name is not None:
        plan.name = plan_update.name
    if plan_update.type is not None:
        plan.type = plan_update.type
    if plan_update.credit_allowance is not None:
        plan.credit_allowance = plan_update.credit_allowance
    if plan_update.daily_credit_limit is not None:
        plan.daily_credit_limit = plan_update.daily_credit_limit
    if plan_update.daily_image_limit is not None:
        plan.daily_image_limit = plan_update.daily_image_limit
    if plan_update.daily_video_limit is not None:
        plan.daily_video_limit = plan_update.daily_video_limit
    if plan_update.price_monthly is not None:
        plan.price_monthly = plan_update.price_monthly
    if plan_update.price_per_credit is not None:
        plan.price_per_credit = plan_update.price_per_credit
    if plan_update.feature_flags is not None:
        plan.feature_flags = _own_plan_flags(plan_update.feature_flags, plan.feature_flags)
    if plan_update.pricing is not None:
        plan.pricing = plan_update.pricing.model_dump()
    if plan_update.limits is not None:
        plan.limits = plan_update.limits.model_dump()

    await db.commit()
    await db.refresh(plan)

    return PlanSchema(
        id=plan.id,
        name=plan.name,
        type=plan.type,
        credit_allowance=plan.credit_allowance,
        daily_credit_limit=plan.daily_credit_limit,
        daily_image_limit=getattr(plan, "daily_image_limit", 5),
        daily_video_limit=getattr(plan, "daily_video_limit", 3),
        price_monthly=getattr(plan, "price_monthly", 0.0),
        price_per_credit=plan.price_per_credit,
        feature_flags=plan.feature_flags or {},
        pricing=_pricing(plan),
            limits=_limits(plan),
        created_by_admin_id=plan.created_by_admin_id,
        created_at=_iso_utc(plan.created_at)
    )

async def delete_plan(db: AsyncSession, plan_id: str) -> dict:
    # 1. Protect default system plans
    if plan_id in ("plan_trial_default", "plan_payg_default"):
        raise HTTPException(status_code=400, detail="Cannot delete default system plans")

    plan = (await db.execute(select(Plan).where(Plan.id == plan_id))).scalar_one_or_none()
    if not plan:
        raise HTTPException(status_code=404, detail="Plan not found")

    # 2. Check if any organization currently uses this plan
    org_count = (await db.execute(select(func.count(Organization.id)).where(Organization.plan_id == plan_id))).scalar() or 0
    if org_count > 0:
        raise HTTPException(
            status_code=409,
            detail=f"Cannot delete plan '{plan.name}' because {org_count} organization(s) are actively assigned to it. Switch their plan before deleting."
        )

    await db.delete(plan)
    await db.commit()
    return {"status": "success", "message": f"Plan '{plan.name}' deleted successfully."}

# --- Organization & Quota Controls ---
async def list_organizations(db: AsyncSession) -> List[AdminOrganizationRow]:
    query = (
        select(Organization, User, Plan)
        .outerjoin(User, Organization.owner_id == User.id)
        .outerjoin(Plan, Organization.plan_id == Plan.id)
        .order_by(Organization.name.asc())
        .limit(ADMIN_LIST_CAP)
    )
    result = await db.execute(query)
    rows = result.all()

    job_counts_result = await db.execute(
        select(ScrapeJob.org_id, func.count(ScrapeJob.id)).group_by(ScrapeJob.org_id)
    )
    job_counts = dict(job_counts_result.all())

    orgs = []
    access_by_org = await access_states_for_orgs(db, [org.id for org, _owner, _plan in rows])
    for org, owner, plan in rows:
        effective_flags = dict(plan.feature_flags or {}) if plan else {}
        if org.custom_feature_flags:
            effective_flags.update(org.custom_feature_flags)

        access = access_by_org.get(str(org.id)) or {"status": "pending"}
        orgs.append(AdminOrganizationRow(
            id=org.id,
            name=org.name,
            owner_id=owner.id if owner else org.owner_id,
            owner_email=owner.email if owner else "Unknown",
            plan_id=org.plan_id or "unknown",
            plan_name=plan.name if plan else (org.plan or "Custom"),
            plan_type=plan.type if plan else "custom",
            credit_balance=round(float(org.credit_balance or 0.0), 2),
            credits_used=round(float(org.credits_used or 0.0), 2),
            custom_feature_flags=_redact_flags(org.custom_feature_flags),
            effective_feature_flags=_redact_flags(effective_flags),
            status=org.status or "active",
            access_status=access["status"],
            access_expires_at=access.get("expires_at") if access["status"] == "approved" else None,
            access_features={
                k: v is True for k, v in (access.get("feature_flags") or {}).items()
            } if access["status"] == "approved" else {},
            total_jobs=job_counts.get(org.id, 0)
        ))
    return orgs

async def grant_credits(db: AsyncSession, org_id: str, grant_in: GrantCreditsRequest, admin_id: str) -> Dict[str, Any]:
    if not math.isfinite(grant_in.amount) or grant_in.amount <= 0:
        raise HTTPException(status_code=422, detail="Credit grants must be a finite positive amount")
    org = (await db.execute(select(Organization).where(Organization.id == org_id))).scalar_one_or_none()
    if not org:
        raise HTTPException(status_code=404, detail="Organization not found")

    old_bal = org.credit_balance or 0.0
    org.credit_balance = old_bal + grant_in.amount
    
    log = UsageLog(
        org_id=org.id,
        user_id=org.owner_id,
        provider="admin_manual",
        operation="grant_credits",
        units=grant_in.amount,
        cost_usd=0.0,
        credits_deducted=-grant_in.amount,
        metadata_json={"admin_id": admin_id, "reason": grant_in.reason}
    )
    db.add(log)
    await db.commit()
    await db.refresh(org)

    return {
        "success": True,
        "message": f"Successfully added {grant_in.amount} credits to {org.name}",
        "org_id": org.id,
        "new_balance": org.credit_balance
    }

async def switch_organization_plan(db: AsyncSession, org_id: str, switch_in: SwitchPlanRequest) -> Dict[str, Any]:
    org = (await db.execute(select(Organization).where(Organization.id == org_id))).scalar_one_or_none()
    if not org:
        raise HTTPException(status_code=404, detail="Organization not found")

    plan = (await db.execute(select(Plan).where(Plan.id == switch_in.plan_id))).scalar_one_or_none()
    if not plan:
        raise HTTPException(status_code=404, detail="Target Plan not found")

    org.plan_id = plan.id
    org.plan = plan.type
    if switch_in.reset_credits:
        org.credit_balance = float(plan.credit_allowance)

    await db.commit()
    await db.refresh(org)

    return {
        "success": True,
        "message": f"Updated organization plan to {plan.name}",
        "org_id": org.id,
        "plan_id": plan.id,
        "plan_name": plan.name,
        "credit_balance": org.credit_balance
    }

async def update_organization_feature_flags(db: AsyncSession, org_id: str, flags_in: UpdateFeatureFlagsRequest) -> Dict[str, Any]:
    org = (await db.execute(select(Organization).where(Organization.id == org_id))).scalar_one_or_none()
    if not org:
        raise HTTPException(status_code=404, detail="Organization not found")

    current_flags = dict(org.custom_feature_flags or {})
    current_flags.update(flags_in.feature_flags)
    org.custom_feature_flags = current_flags

    await db.commit()
    await db.refresh(org)

    return {
        "success": True,
        "org_id": org.id,
        "custom_feature_flags": _redact_flags(org.custom_feature_flags)
    }

# --- Usage & Metering Analytics ---
async def get_usage_summary(db: AsyncSession) -> AdminUsageSummary:
    total_cost = await db.scalar(select(func.sum(UsageLog.cost_usd))) or 0.0
    total_credits = await db.scalar(select(func.sum(UsageLog.credits_deducted))) or 0.0
    total_reqs = await db.scalar(select(func.count(UsageLog.id))) or 0

    stmt = (
        select(
            UsageLog.provider,
            UsageLog.operation,
            func.sum(UsageLog.units).label("total_units"),
            func.sum(UsageLog.cost_usd).label("total_cost"),
            func.sum(UsageLog.credits_deducted).label("total_credits"),
            func.count(UsageLog.id).label("total_count")
        )
        .group_by(UsageLog.provider, UsageLog.operation)
    )
    res = await db.execute(stmt)
    by_provider = [
        ProviderUsageBreakdown(
            provider=row.provider,
            operation=row.operation,
            total_units=round(float(row.total_units or 0), 2),
            total_cost_usd=round(float(row.total_cost or 0), 4),
            total_credits_deducted=round(float(row.total_credits or 0), 2),
            total_requests=row.total_count
        )
        for row in res.all()
    ]

    recent_query = (
        select(UsageLog, Organization, User)
        .outerjoin(Organization, UsageLog.org_id == Organization.id)
        .outerjoin(User, UsageLog.user_id == User.id)
        .order_by(UsageLog.created_at.desc())
        .limit(50)
    )
    recent_res = await db.execute(recent_query)
    recent_logs = [
        AdminUsageRow(
            id=log.id,
            org_id=log.org_id,
            org_name=org.name if org else log.org_id,
            user_email=user.email if user else None,
            job_id=log.job_id,
            provider=log.provider,
            operation=log.operation,
            units=round(float(log.units), 2),
            cost_usd=round(float(log.cost_usd), 4),
            credits_deducted=round(float(log.credits_deducted), 2),
            created_at=_iso_utc(log.created_at) or ""
        )
        for log, org, user in recent_res.all()
    ]

    return AdminUsageSummary(
        total_cost_usd=round(float(total_cost), 4),
        total_credits_deducted=round(float(total_credits), 2),
        total_requests=total_reqs,
        by_provider=by_provider,
        recent_logs=recent_logs
    )

async def get_usage_logs_filtered(
    db: AsyncSession,
    user_id: Optional[str] = None,
    org_id: Optional[str] = None,
    provider: Optional[str] = None,
    operation: Optional[str] = None,
    page: int = 1,
    page_size: int = 50
) -> AdminUsageLogsFilterResponse:
    query = (
        select(UsageLog, Organization, User)
        .outerjoin(Organization, UsageLog.org_id == Organization.id)
        .outerjoin(User, UsageLog.user_id == User.id)
    )
    count_query = select(func.count(UsageLog.id))

    if user_id:
        query = query.where(UsageLog.user_id == user_id)
        count_query = count_query.where(UsageLog.user_id == user_id)
    if org_id:
        query = query.where(UsageLog.org_id == org_id)
        count_query = count_query.where(UsageLog.org_id == org_id)
    if provider and provider != "all":
        query = query.where(UsageLog.provider == provider)
        count_query = count_query.where(UsageLog.provider == provider)
    if operation and operation != "all":
        query = query.where(UsageLog.operation == operation)
        count_query = count_query.where(UsageLog.operation == operation)

    total_count = await db.scalar(count_query) or 0
    offset, page_size = pagination_bounds(page, page_size)
    query = query.order_by(UsageLog.created_at.desc()).offset(offset).limit(page_size)

    result = await db.execute(query)
    rows = result.all()

    items = [
        AdminUsageRow(
            id=log.id,
            org_id=log.org_id,
            org_name=org.name if org else log.org_id,
            user_email=user.email if user else None,
            job_id=log.job_id,
            provider=log.provider,
            operation=log.operation,
            units=round(float(log.units), 2),
            cost_usd=round(float(log.cost_usd), 4),
            credits_deducted=round(float(log.credits_deducted), 2),
            created_at=_iso_utc(log.created_at) or ""
        )
        for log, org, user in rows
    ]

    return AdminUsageLogsFilterResponse(
        total_count=total_count,
        page=page,
        page_size=page_size,
        items=items
    )

# --- User Management & Controls ---
async def list_users(db: AsyncSession) -> List[AdminUserRow]:
    query = (
        select(User, Organization, Plan)
        .outerjoin(Organization, User.id == Organization.owner_id)
        .outerjoin(Plan, Organization.plan_id == Plan.id)
        .order_by(User.created_at.desc())
        .limit(ADMIN_LIST_CAP)
    )
    result = await db.execute(query)
    rows = result.all()

    from app.services import social_search_service as social

    social_used = await social.used_today_by_user(db)
    users = []
    user_access = await access_states_for_orgs(db, [org.id for _u, org, _p in rows if org])
    for user, org, plan in rows:
        users.append(AdminUserRow(
            id=user.id,
            email=user.email,
            full_name=getattr(user, "full_name", None),
            avatar_url=getattr(user, "avatar_url", None),
            role=user.role,
            admin_permissions=getattr(user, "admin_permissions", {}) or {},
            organization_id=org.id if org else None,
            organization_name=org.name if org else None,
            plan_id=org.plan_id if org else None,
            plan_name=plan.name if plan else None,
            access_status=(user_access.get(str(org.id)) or {}).get("status") if org else None,
            created_at=_iso_utc(user.created_at) or "",
            social_limit=social.user_limit(user),
            social_limit_custom=social.custom_limit(user) is not None,
            social_used_today=social_used.get(user.id, 0),
            is_suspended=bool(getattr(user, "is_suspended", False) or False),
            is_banned=bool(getattr(user, "is_banned", False) or False),
            status="banned" if bool(getattr(user, "is_banned", False) or False) else ("suspended" if bool(getattr(user, "is_suspended", False) or False) else "active")
        ))
    return users


async def update_user_status(
    db: AsyncSession,
    target_user_id: str,
    status: str,
    actor_id: Optional[str] = None,
) -> Dict[str, Any]:
    if status not in {"active", "suspended"}:
        raise HTTPException(status_code=400, detail="Status must be active or suspended")
    user = (await db.execute(select(User).where(User.id == target_user_id))).scalar_one_or_none()
    if user is None:
        raise HTTPException(status_code=404, detail="User not found")

    user.is_suspended = status == "suspended"
    if status == "suspended":
        from app.services import auth_service
        await auth_service.revoke_user_sessions(db, user, commit=False)
    if actor_id:
        await record_admin_audit_event(
            db,
            actor_id,
            "admin_user_status_updated",
            {"target_user_id": user.id, "status": status},
            org_id=await _primary_org_id(db, user.id),
        )
    await db.commit()
    await db.refresh(user)
    effective_status = "banned" if user.is_banned else ("suspended" if user.is_suspended else "active")
    return {"success": True, "user_id": user.id, "status": effective_status}

async def ban_user(
    db: AsyncSession,
    target_user_id: str,
    is_banned: bool,
    actor_id: Optional[str] = None,
) -> Dict[str, Any]:
    user = (await db.execute(select(User).where(User.id == target_user_id))).scalar_one_or_none()
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
        
    user.is_banned = is_banned
    if is_banned:
        from app.services import auth_service
        await auth_service.revoke_user_sessions(db, user, commit=False)
    if actor_id:
        await record_admin_audit_event(
            db,
            actor_id,
            "admin_user_ban_updated",
            {"target_user_id": user.id, "is_banned": is_banned},
            org_id=await _primary_org_id(db, user.id),
        )
    await db.commit()
    await db.refresh(user)
    
    return {
        "success": True,
        "message": f"User {'banned' if is_banned else 'unbanned'} successfully",
        "user_id": user.id,
        "is_banned": user.is_banned
    }

async def update_user_role(
    db: AsyncSession,
    target_user_id: str,
    role: str,
    admin_permissions: Optional[Dict[str, Any]] = None,
    actor_id: Optional[str] = None,
) -> Dict[str, Any]:
    if role not in ["customer", "assistant-admin", "admin"]:
        raise HTTPException(status_code=400, detail="Invalid role. Choose customer, assistant-admin, or admin.")

    user = (await db.execute(select(User).where(User.id == target_user_id))).scalar_one_or_none()
    if not user:
        raise HTTPException(status_code=404, detail="User not found")

    previous_role = user.role
    user.role = role
    user.is_platform_admin = role == "admin"
    if role == "assistant-admin":
        if admin_permissions is not None:
            user.admin_permissions = admin_permissions
        elif previous_role != "assistant-admin":
            user.admin_permissions = {}
    else:
        user.admin_permissions = {}

    if actor_id:
        await record_admin_audit_event(
            db,
            actor_id,
            "admin_user_role_updated",
            {
                "target_user_id": user.id,
                "role": role,
                "is_platform_admin": user.is_platform_admin,
                "admin_permissions": user.admin_permissions or {},
            },
            org_id=await _primary_org_id(db, user.id),
        )
    await db.commit()
    await db.refresh(user)

    return {
        "success": True,
        "message": f"User role updated to {role}",
        "user_id": user.id,
        "role": user.role,
        "is_platform_admin": user.is_platform_admin,
        "admin_permissions": user.admin_permissions or {},
    }

async def switch_user_plan(db: AsyncSession, target_user_id: str, plan_id: str) -> Dict[str, Any]:
    user = (await db.execute(select(User).where(User.id == target_user_id))).scalar_one_or_none()
    if not user:
        raise HTTPException(status_code=404, detail="User not found")

    org = (await db.execute(select(Organization).where(Organization.owner_id == user.id))).scalar_one_or_none()
    if not org:
        raise HTTPException(status_code=404, detail="User organization not found")

    plan = (await db.execute(select(Plan).where(Plan.id == plan_id))).scalar_one_or_none()
    if not plan:
        raise HTTPException(status_code=404, detail="Target Plan not found")

    org.plan_id = plan.id
    org.plan = plan.type
    await db.commit()

    return {
        "success": True,
        "message": f"User switched to plan {plan.name}",
        "user_id": user.id,
        "plan_id": plan.id,
        "plan_name": plan.name
    }

async def broadcast_announcement(
    db: AsyncSession,
    title: str,
    message: str,
    notif_type: str = "system",
    link: Optional[str] = None
) -> Dict[str, Any]:
    # Select all active non-banned users
    users = (await db.execute(select(User).where(User.is_banned == False))).scalars().all()

    count = 0
    for user in users:
        notif = Notification(
            user_id=user.id,
            type=notif_type,
            title=title,
            message=message,
            link=link or "/updates",
            is_read=False
        )
        db.add(notif)
        count += 1

    await db.commit()
    return {
        "success": True,
        "message": f"Broadcast sent to {count} users",
        "recipients_count": count
    }

async def impersonate_user(db: AsyncSession, target_user_id: str, actor: Optional[User] = None) -> ImpersonateResponse:
    if actor is None or actor.role != "admin":
        raise HTTPException(status_code=403, detail="Full administrator access is required")

    user = (await db.execute(select(User).where(User.id == target_user_id))).scalar_one_or_none()
    if not user:
        raise HTTPException(status_code=404, detail="User not found")

    # SECURITY: never allow privilege escalation through impersonation. An
    # assistant-admin used to be able to mint a full-admin token by targeting an
    # admin user; block that at the service layer as well as the route.
    if is_platform_admin(user):
        raise HTTPException(status_code=403, detail="Impersonating an administrator is not permitted")

    metadata = getattr(user, "signup_metadata", None) or {}
    token_version = int(metadata.get("token_version", 1) or 1)
    expires = datetime.timedelta(minutes=int(getattr(settings, "IMPERSONATION_TOKEN_EXPIRE_MINUTES", 15)))
    token = create_access_token(
        subject=user.id,
        role=user.role,
        token_version=token_version,
        expires_delta=expires,
        extra_claims={
            "token_use": "impersonation",
            "scope": "impersonation",
            "act": actor.id if actor else None,
            "actor_role": actor.role if actor else None,
        },
    )

    # Audit trail: privileged action must be attributable (surfaces in the
    # admin Audit Log, which reads UsageLog).
    target_org = (await db.execute(
        select(Organization.id).where(Organization.owner_id == user.id)
    )).scalar_one_or_none()
    db.add(UsageLog(
        org_id=target_org,
        user_id=actor.id if actor else user.id,
        provider="admin",
        operation="admin_impersonation",
        units=1.0,
        cost_usd=0.0,
        credits_deducted=0.0,
        requests_used=0,
        metadata_json={
            "actor_id": actor.id if actor else None,
            "actor_email": actor.email if actor else None,
            "target_user_id": user.id,
            "target_email": user.email,
            "scope": "impersonation",
            "token_use": "impersonation",
            "target_token_version": token_version,
            "expires_in_seconds": int(expires.total_seconds()),
        },
    ))
    await db.commit()
    return ImpersonateResponse(
        access_token=token,
        user_id=user.id,
        email=user.email,
        role=user.role
    )


def _require_platform_admin(actor: User) -> None:
    if not is_platform_admin(actor):
        raise HTTPException(
            status_code=403,
            detail={
                "code": "self_grant_denied",
                "message": "Only a platform admin can grant, approve, or revoke workspace access.",
            },
        )


def _clean_flags(flags: Dict[str, Any]) -> Dict[str, bool]:
    if not isinstance(flags, dict) or not flags:
        raise HTTPException(status_code=422, detail={"code": "flags_required", "message": "Choose at least one feature flag."})
    cleaned = {}
    for key, value in flags.items():
        if key not in GRANTABLE_FEATURES:
            raise HTTPException(status_code=422, detail={"code": "unknown_feature", "message": f"Unknown feature '{key}'."})
        cleaned[key] = value is True
    if not any(cleaned.values()):
        raise HTTPException(status_code=422, detail={"code": "flags_required", "message": "Approve at least one feature."})
    return cleaned


def _request_payload(row) -> Dict[str, Any]:
    return {
        "id": row.id,
        "org_id": row.org_id,
        "user_id": row.user_id,
        "requested_features": row.requested_features or [],
        "note": row.note,
        "status": row.status,
        "created_at": row.created_at.isoformat() if row.created_at else None,
        "decided_by_user_id": row.decided_by_user_id,
        "decided_at": row.decided_at.isoformat() if row.decided_at else None,
        "decision_note": row.decision_note,
    }


async def submit_access_request(db: AsyncSession, user: User, org_id: str, features: List[str], note: Optional[str] = None) -> Dict[str, Any]:
    from app.models.access_grant import AccessRequest
    from app.models.organization_member import OrganizationMember

    org = (await db.execute(select(Organization).where(Organization.id == org_id))).scalar_one_or_none()
    if org is None:
        raise HTTPException(status_code=404, detail="Workspace not found")
    member = (
        await db.execute(
            select(OrganizationMember).where(
                OrganizationMember.org_id == org_id,
                OrganizationMember.user_id == user.id,
            )
        )
    ).scalar_one_or_none()
    if org.owner_id != user.id and member is None and not is_platform_admin(user):
        raise HTTPException(status_code=404, detail="Workspace not found")
    requested = []
    for feature in features or []:
        if feature not in GRANTABLE_FEATURES:
            raise HTTPException(status_code=422, detail={"code": "unknown_feature", "message": f"Unknown feature '{feature}'."})
        if feature not in requested:
            requested.append(feature)
    if not requested:
        raise HTTPException(status_code=422, detail={"code": "features_required", "message": "Choose at least one feature."})
    existing = (
        await db.execute(
            select(AccessRequest).where(
                AccessRequest.org_id == org_id,
                AccessRequest.user_id == user.id,
                AccessRequest.status == "pending",
            )
        )
    ).scalars().first()
    if existing is not None:
        existing.requested_features = requested
        existing.note = note
        await db.commit()
        await db.refresh(existing)
        return _request_payload(existing)
    row = AccessRequest(
        org_id=org_id,
        user_id=user.id,
        requested_features=requested,
        note=(note or "")[:500] or None,
        status="pending",
    )
    db.add(row)
    await db.commit()
    await db.refresh(row)
    return _request_payload(row)


async def list_access_requests(db: AsyncSession, status: Optional[str] = None) -> List[Dict[str, Any]]:
    from app.models.access_grant import AccessRequest

    stmt = select(AccessRequest).order_by(AccessRequest.created_at.desc())
    if status:
        stmt = stmt.where(AccessRequest.status == status)
    rows = (await db.execute(stmt)).scalars().all()
    return [_request_payload(row) for row in rows]


async def grant_organization_access(
    db: AsyncSession,
    actor: User,
    org_id: str,
    plan_id: str,
    feature_flags: Dict[str, Any],
    expires_at: Optional[datetime.datetime] = None,
    request_id: Optional[str] = None,
    *,
    _commit: bool = True,
) -> Dict[str, Any]:
    """Record who granted which flags. Does not delete workspace data."""
    from app.models.access_grant import OrganizationAccessGrant

    _require_platform_admin(actor)
    org = (await db.execute(select(Organization).where(Organization.id == org_id))).scalar_one_or_none()
    if org is None:
        raise HTTPException(status_code=404, detail="Workspace not found")
    plan = (await db.execute(select(Plan).where(Plan.id == plan_id))).scalar_one_or_none()
    if plan is None:
        raise HTTPException(status_code=404, detail={"code": "plan_unavailable", "message": "Plan not found."})
    flags = _clean_flags(feature_flags)
    if expires_at is not None and expires_at.tzinfo is None:
        expires_at = expires_at.replace(tzinfo=datetime.timezone.utc)
    grant = OrganizationAccessGrant(
        org_id=org.id,
        plan_id=plan.id,
        feature_flags=flags,
        granted_by_user_id=actor.id,
        expires_at=expires_at,
        request_id=request_id,
    )
    org.plan_id = plan.id
    org.plan = plan.type
    if org.status in ("suspended",):
        pass
    elif org.status != "active":
        org.status = "active"
    preserved = {
        key: value
        for key, value in (org.custom_feature_flags or {}).items()
        if key not in GRANTABLE_FEATURES
    }
    preserved.update(flags)
    org.custom_feature_flags = preserved
    db.add(grant)
    db.add(UsageLog(
        org_id=org.id,
        user_id=actor.id,
        provider="admin",
        operation="access_granted",
        units=1.0,
        cost_usd=0.0,
        credits_deducted=0.0,
        requests_used=0,
        metadata_json={
            "granted_by_user_id": actor.id,
            "plan_id": plan.id,
            "feature_flags": flags,
            "expires_at": expires_at.isoformat() if expires_at else None,
            "request_id": request_id,
        },
    ))
    if _commit:
        await db.commit()
    else:
        await db.flush()
    await db.refresh(grant)
    return {
        "id": grant.id,
        "org_id": org.id,
        "plan_id": plan.id,
        "feature_flags": flags,
        "granted_by_user_id": actor.id,
        "granted_at": grant.granted_at.isoformat() if grant.granted_at else None,
        "expires_at": expires_at.isoformat() if expires_at else None,
        "status": "approved",
    }


async def approve_access_request(
    db: AsyncSession,
    actor: User,
    request_id: str,
    plan_id: str,
    feature_flags: Dict[str, Any],
    expires_at: Optional[datetime.datetime] = None,
    note: Optional[str] = None,
) -> Dict[str, Any]:
    from app.models.access_grant import AccessRequest

    _require_platform_admin(actor)
    row = (await db.execute(
        select(AccessRequest).where(AccessRequest.id == request_id).with_for_update()
    )).scalar_one_or_none()
    if row is None or row.status != "pending":
        raise HTTPException(status_code=404, detail="Pending access request not found")
    granted = await grant_organization_access(
        db,
        actor,
        row.org_id,
        plan_id,
        feature_flags,
        expires_at=expires_at,
        request_id=row.id,
        _commit=False,
    )
    row.status = "approved"
    row.decided_by_user_id = actor.id
    row.decided_at = datetime.datetime.now(datetime.timezone.utc)
    row.decision_note = note
    await db.commit()
    await db.refresh(row)
    payload = _request_payload(row)
    payload["grant"] = granted
    return payload


async def reject_access_request(db: AsyncSession, actor: User, request_id: str, note: Optional[str] = None) -> Dict[str, Any]:
    from app.models.access_grant import AccessRequest

    _require_platform_admin(actor)
    row = (await db.execute(
        select(AccessRequest).where(AccessRequest.id == request_id).with_for_update()
    )).scalar_one_or_none()
    if row is None or row.status != "pending":
        raise HTTPException(status_code=404, detail="Pending access request not found")
    row.status = "rejected"
    row.decided_by_user_id = actor.id
    row.decided_at = datetime.datetime.now(datetime.timezone.utc)
    row.decision_note = note
    await record_admin_audit_event(
        db,
        actor.id,
        "access_request_rejected",
        {"request_id": row.id, "org_id": row.org_id, "note": note},
        org_id=row.org_id,
    )
    await db.commit()
    return _request_payload(row)


async def revoke_organization_access(db: AsyncSession, actor: User, org_id: str, note: Optional[str] = None) -> Dict[str, Any]:
    """Revoke the active grant. Workspace rows stay in the database."""
    from app.models.access_grant import OrganizationAccessGrant

    _require_platform_admin(actor)
    grant = (await db.execute(
        select(OrganizationAccessGrant)
        .where(OrganizationAccessGrant.org_id == org_id)
        .order_by(OrganizationAccessGrant.granted_at.desc())
        .with_for_update()
    )).scalars().first()
    if grant is None or grant.revoked_at is not None:
        raise HTTPException(status_code=404, detail={"code": "grant_not_found", "message": "No active grant to revoke."})
    now = datetime.datetime.now(datetime.timezone.utc)
    grant.revoked_at = now
    grant.revoked_by_user_id = actor.id
    db.add(UsageLog(
        org_id=org_id,
        user_id=actor.id,
        provider="admin",
        operation="access_revoked",
        units=1.0,
        cost_usd=0.0,
        credits_deducted=0.0,
        requests_used=0,
        metadata_json={"note": note, "grant_id": grant.id},
    ))
    await db.commit()
    return {
        "org_id": org_id,
        "grant_id": grant.id,
        "status": "revoked",
        "revoked_at": now.isoformat(),
        "revoked_by_user_id": actor.id,
        "data_retained": True,
    }
