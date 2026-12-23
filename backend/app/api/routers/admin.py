from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from typing import List, Dict, Any, Optional
from pydantic import BaseModel

from app.schemas.admin import (
    AdminOverviewStats, AdminJobRow, AdminSystemHealth,
    PlanSchema, PlanCreate, PlanUpdate, AdminOrganizationRow, GrantCreditsRequest,
    SwitchPlanRequest, UpdateFeatureFlagsRequest, AdminUsageSummary,
    AdminUserRow, ImpersonateResponse, UserStatusUpdate, UserBanRequest,
    UserRoleRequest, UserPlanSwitchRequest, AdminBroadcastRequest,
    AdminUsageLogsFilterResponse, UserSocialLimitRequest, SocialSearchSwitchRequest
)
from app.services import admin_service, support_service
from app.services.billing_service import is_platform_admin
from app.core.deps import get_db, get_current_full_admin, require_admin_permission
from app.models.user import User
from datetime import datetime as _datetime

router = APIRouter()

# --- System & Overview ---
@router.get("/overview/stats", response_model=AdminOverviewStats)
async def get_overview(db: AsyncSession = Depends(get_db), current_admin: User = Depends(require_admin_permission("overview"))):
    return await admin_service.get_overview(db)

@router.get("/jobs", response_model=List[AdminJobRow])
async def list_jobs(db: AsyncSession = Depends(get_db), current_admin: User = Depends(require_admin_permission("jobs"))):
    return await admin_service.list_jobs(db)

@router.get("/system/health", response_model=AdminSystemHealth)
async def get_health(db: AsyncSession = Depends(get_db), current_admin: User = Depends(require_admin_permission("system"))):
    return await admin_service.get_health(db)

# --- Plans Management ---
@router.get("/plans", response_model=List[PlanSchema])
async def list_plans(db: AsyncSession = Depends(get_db), current_admin: User = Depends(require_admin_permission("plans"))):
    return await admin_service.list_plans(db)

@router.post("/plans", response_model=PlanSchema)
async def create_plan(
    plan_in: PlanCreate,
    db: AsyncSession = Depends(get_db),
    current_admin: User = Depends(get_current_full_admin)
):
    return await admin_service.create_plan(db, plan_in, current_admin.id)

@router.put("/plans/{plan_id}", response_model=PlanSchema)
async def update_plan(
    plan_id: str,
    plan_in: PlanUpdate,
    db: AsyncSession = Depends(get_db),
    current_admin: User = Depends(get_current_full_admin)
):
    return await admin_service.update_plan(db, plan_id, plan_in)

@router.delete("/plans/{plan_id}")
async def delete_plan(
    plan_id: str,
    db: AsyncSession = Depends(get_db),
    current_admin: User = Depends(get_current_full_admin)
):
    return await admin_service.delete_plan(db, plan_id)

# --- Organizations & Quota Controls ---
@router.get("/organizations", response_model=List[AdminOrganizationRow])
async def list_organizations(db: AsyncSession = Depends(get_db), current_admin: User = Depends(require_admin_permission("organizations"))):
    return await admin_service.list_organizations(db)

@router.post("/organizations/{org_id}/grant-credits")
async def grant_credits(
    org_id: str,
    grant_in: GrantCreditsRequest,
    db: AsyncSession = Depends(get_db),
    current_admin: User = Depends(get_current_full_admin)
):
    return await admin_service.grant_credits(db, org_id, grant_in, current_admin.id)

@router.post("/organizations/{org_id}/switch-plan")
async def switch_plan(
    org_id: str,
    switch_in: SwitchPlanRequest,
    db: AsyncSession = Depends(get_db),
    current_admin: User = Depends(get_current_full_admin)
):
    return await admin_service.switch_organization_plan(db, org_id, switch_in)

@router.post("/organizations/{org_id}/feature-flags")
async def update_feature_flags(
    org_id: str,
    flags_in: UpdateFeatureFlagsRequest,
    db: AsyncSession = Depends(get_db),
    current_admin: User = Depends(get_current_full_admin)
):
    return await admin_service.update_organization_feature_flags(db, org_id, flags_in)

# --- Usage & Provider Cost Breakdown ---
@router.get("/usage", response_model=AdminUsageSummary)
async def get_usage_summary(db: AsyncSession = Depends(get_db), current_admin: User = Depends(require_admin_permission("usage"))):
    return await admin_service.get_usage_summary(db)

@router.get("/usage/logs", response_model=AdminUsageLogsFilterResponse)
async def get_usage_logs_filtered(
    user_id: Optional[str] = Query(None),
    org_id: Optional[str] = Query(None),
    provider: Optional[str] = Query(None),
    operation: Optional[str] = Query(None),
    page: int = Query(1, ge=1),
    page_size: int = Query(50, ge=1, le=100),
    db: AsyncSession = Depends(get_db),
    current_admin: User = Depends(require_admin_permission("usage"))
):
    return await admin_service.get_usage_logs_filtered(
        db=db,
        user_id=user_id,
        org_id=org_id,
        provider=provider,
        operation=operation,
        page=page,
        page_size=page_size
    )

# --- User Management & Impersonation ---
@router.get("/users", response_model=List[AdminUserRow])
async def list_users(db: AsyncSession = Depends(get_db), current_admin: User = Depends(require_admin_permission("users"))):
    return await admin_service.list_users(db)

@router.post("/users/{user_id}/status", response_model=Dict[str, Any])
async def update_user_status(
    user_id: str,
    status_in: UserStatusUpdate,
    db: AsyncSession = Depends(get_db),
    current_admin: User = Depends(get_current_full_admin)
):
    return await admin_service.update_user_status(db, user_id, status_in.status, current_admin.id)

@router.post("/users/{user_id}/ban")
async def ban_user(
    user_id: str,
    ban_in: UserBanRequest,
    db: AsyncSession = Depends(get_db),
    current_admin: User = Depends(get_current_full_admin)
):
    return await admin_service.ban_user(db, user_id, ban_in.is_banned, current_admin.id)

@router.post("/users/{user_id}/social-limit")
async def set_user_social_limit(
    user_id: str,
    body: UserSocialLimitRequest,
    db: AsyncSession = Depends(get_db),
    current_admin: User = Depends(get_current_full_admin)
):
    return await admin_service.set_user_social_limit(db, user_id, body.limit, current_admin.id)

@router.get("/social-search")
async def get_social_search(
    db: AsyncSession = Depends(get_db),
    current_admin: User = Depends(require_admin_permission("users"))
):
    return await admin_service.social_search_settings(db)

@router.post("/social-search")
async def switch_social_search(
    body: SocialSearchSwitchRequest,
    db: AsyncSession = Depends(get_db),
    current_admin: User = Depends(get_current_full_admin)
):
    return await admin_service.set_social_search_enabled(db, body.enabled, current_admin.id)

@router.post("/users/{user_id}/role")
async def update_user_role(
    user_id: str,
    role_in: UserRoleRequest,
    db: AsyncSession = Depends(get_db),
    current_admin: User = Depends(get_current_full_admin)
):
    return await admin_service.update_user_role(
        db, user_id, role_in.role, role_in.admin_permissions, current_admin.id,
    )

@router.post("/users/{user_id}/plan")
async def switch_user_plan(
    user_id: str,
    plan_in: UserPlanSwitchRequest,
    db: AsyncSession = Depends(get_db),
    current_admin: User = Depends(get_current_full_admin)
):
    return await admin_service.switch_user_plan(db, user_id, plan_in.plan_id)

@router.post("/users/{user_id}/impersonate", response_model=ImpersonateResponse)
async def impersonate_user(
    user_id: str,
    db: AsyncSession = Depends(get_db),
    current_admin: User = Depends(get_current_full_admin)
):
    """Full-admin only. An assistant-admin used to reach this route and mint a
    token carrying the TARGET user's role - including full admin. The service
    layer refuses admin targets too, and every call is written to the audit log.
    """
    if user_id == current_admin.id:
        raise HTTPException(status_code=400, detail="Cannot impersonate yourself")
    target = (await db.execute(select(User).where(User.id == user_id))).scalar_one_or_none()
    if not target:
        raise HTTPException(status_code=404, detail="User not found")
    if is_platform_admin(target):
        raise HTTPException(status_code=403, detail="Impersonating an administrator is not permitted")
    return await admin_service.impersonate_user(db, user_id, actor=current_admin)

# --- Admin Broadcast Announcements ---
@router.post("/broadcast")
async def broadcast_announcement(
    broadcast_in: AdminBroadcastRequest,
    db: AsyncSession = Depends(get_db),
    current_admin: User = Depends(get_current_full_admin)
):
    return await admin_service.broadcast_announcement(
        db=db,
        title=broadcast_in.title,
        message=broadcast_in.message,
        notif_type=broadcast_in.type,
        link=broadcast_in.link
    )

# --- Admin Support Tickets Hub ---
@router.get("/support/tickets")
async def list_admin_tickets(
    status: Optional[str] = Query(None),
    type: Optional[str] = Query(None),
    db: AsyncSession = Depends(get_db),
    current_admin: User = Depends(require_admin_permission("support"))
):
    return await support_service.list_admin_tickets(
        db, status_filter=status, type_filter=type, actor=current_admin
    )

class TicketReplyBody(BaseModel):
    message: str

@router.post("/support/tickets/{ticket_id}/reply")
async def reply_admin_ticket(
    ticket_id: str,
    body: TicketReplyBody,
    db: AsyncSession = Depends(get_db),
    current_admin: User = Depends(require_admin_permission("support"))
):
    return await support_service.add_reply(db, ticket_id, current_admin, body.message)

class TicketStatusBody(BaseModel):
    status: str

@router.patch("/support/tickets/{ticket_id}/status")
async def update_admin_ticket_status(
    ticket_id: str,
    body: TicketStatusBody,
    db: AsyncSession = Depends(get_db),
    current_admin: User = Depends(require_admin_permission("support"))
):
    return await support_service.update_ticket_status(
        db, ticket_id, body.status, actor=current_admin
    )


class AccessDecisionBody(BaseModel):
    plan_id: str
    feature_flags: Dict[str, bool]
    expires_at: Optional[_datetime] = None
    note: Optional[str] = None


class AccessRejectBody(BaseModel):
    note: Optional[str] = None


@router.get("/access-requests")
async def list_access_requests(
    status: Optional[str] = Query(None),
    db: AsyncSession = Depends(get_db),
    current_admin: User = Depends(get_current_full_admin),
):
    del current_admin
    return await admin_service.list_access_requests(db, status)


@router.post("/access-requests/{request_id}/approve")
async def approve_access_request(
    request_id: str,
    body: AccessDecisionBody,
    db: AsyncSession = Depends(get_db),
    current_admin: User = Depends(get_current_full_admin),
):
    return await admin_service.approve_access_request(
        db, current_admin, request_id, body.plan_id, body.feature_flags, body.expires_at, body.note,
    )


@router.post("/access-requests/{request_id}/reject")
async def reject_access_request(
    request_id: str,
    body: AccessRejectBody,
    db: AsyncSession = Depends(get_db),
    current_admin: User = Depends(get_current_full_admin),
):
    return await admin_service.reject_access_request(db, current_admin, request_id, body.note)


@router.post("/organizations/{org_id}/access-grant")
async def grant_organization_access(
    org_id: str,
    body: AccessDecisionBody,
    db: AsyncSession = Depends(get_db),
    current_admin: User = Depends(get_current_full_admin),
):
    return await admin_service.grant_organization_access(
        db, current_admin, org_id, body.plan_id, body.feature_flags, body.expires_at,
    )


@router.post("/organizations/{org_id}/access-revoke")
async def revoke_organization_access(
    org_id: str,
    body: AccessRejectBody,
    db: AsyncSession = Depends(get_db),
    current_admin: User = Depends(get_current_full_admin),
):
    return await admin_service.revoke_organization_access(db, current_admin, org_id, body.note)
