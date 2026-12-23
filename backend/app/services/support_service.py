from contextlib import asynccontextmanager
from app.core.state_machines import SUPPORT_TICKET_STATUSES
import re
from typing import List, Optional, Dict, Any
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, desc, func
from fastapi import HTTPException

from app.models.support_ticket import SupportTicket, SupportTicketReply
from app.models.user import User
from app.models.organization import Organization
from app.models.notification import Notification
from app.core.tenancy import (
    TenantContext,
    apply_tenant_context,
    bind_tenant,
    current_tenant,
    reset_tenant,
)


def _is_support_staff(user: User) -> bool:
    if user.role == "admin":
        return True
    if user.role != "assistant-admin":
        return False
    permissions = getattr(user, "admin_permissions", None)
    if not isinstance(permissions, dict) or permissions.get("support") is False:
        return False
    sections = permissions.get("sections")
    return permissions.get("support") is True or (
        isinstance(sections, (list, tuple)) and "support" in sections
    )


def _sanitize_context_data(value: Any) -> Any:
    sensitive_markers = ("apikey", "authentication", "authorization", "cookie", "credential", "jwt", "password", "secret", "token")
    if isinstance(value, dict):
        sanitized = {}
        for key, item in value.items():
            normalized_key = re.sub(r"[^a-z0-9]", "", str(key).lower())
            sensitive = normalized_key == "auth" or any(marker in normalized_key for marker in sensitive_markers)
            sanitized[key] = "[REDACTED]" if sensitive else _sanitize_context_data(item)
        return sanitized
    if isinstance(value, list):
        return [_sanitize_context_data(item) for item in value]
    return value


@asynccontextmanager
async def _support_staff_scope(db: AsyncSession, user: User):
    """Temporarily scope an authorized support action across tenant tickets."""
    token = bind_tenant(None, user.id, platform_admin=True, enforce=True)
    try:
        await apply_tenant_context(db)
        yield
    finally:
        reset_tenant(token)
        previous = current_tenant() or TenantContext([], user.id, platform_admin=False, enforce=True)
        await apply_tenant_context(db, previous)


async def create_ticket(
    db: AsyncSession,
    user: User,
    ticket_type: str,
    subject: str,
    message: str,
    tag: Optional[str] = None,
    context_data: Optional[Dict[str, Any]] = None
) -> SupportTicket:
    # Find user's org
    org = (await db.execute(select(Organization).where(Organization.owner_id == user.id).order_by(Organization.id))).scalars().first()
    org_id = org.id if org else None

    ticket = SupportTicket(
        user_id=user.id,
        org_id=org_id,
        type=ticket_type,
        subject=subject,
        message=message,
        status="open",
        tag=tag,
        context_data=_sanitize_context_data(context_data or {})
    )
    db.add(ticket)
    await db.commit()
    await db.refresh(ticket)

    # Generate admin-targeted notification for all admins
    for admin_id in await _support_staff_ids(db):
        notif = Notification(
            user_id=admin_id,
            org_id=org_id,
            type="support",
            title=f"New {ticket_type.capitalize()} Ticket: {subject[:40]}",
            message=f"From {user.email}: {message[:120]}...",
            link=f"/admin/support?ticket_id={ticket.id}",
            is_read=False
        )
        db.add(notif)

    await db.commit()
    return ticket

async def _support_staff_ids(db: AsyncSession) -> List[str]:
    """Ids of support staff, for notifying them about a ticket.

    Staff accounts are outside the customer's workspace, so the users policy
    hides them from the caller's scope. This one lookup reads ids only, in a
    short platform scope, and restores the caller's scope afterwards.
    """
    from app.core.tenancy import current_tenant, tenant_db_scope

    ctx = current_tenant()
    async with tenant_db_scope(db, None, ctx.user_id if ctx else "", platform_admin=True):
        rows = await db.execute(select(User.id).where(User.role.in_(["admin", "assistant-admin"])))
        return list(rows.scalars().all())


async def _emails_for(db: AsyncSession, user_ids: List[str]) -> Dict[str, str]:
    """Display emails for the authors of tickets or replies the caller may already see."""
    from app.core.tenancy import current_tenant, tenant_db_scope

    ctx = current_tenant()
    async with tenant_db_scope(db, None, ctx.user_id if ctx else "", platform_admin=True):
        rows = await db.execute(select(User.id, User.email).where(User.id.in_(list(user_ids))))
        return {row.id: row.email for row in rows.all()}


async def list_user_tickets(
    db: AsyncSession,
    user_id: str,
    limit: int = 50,
    offset: int = 0
) -> List[Dict[str, Any]]:
    result = await db.execute(
        select(SupportTicket)
        .where(SupportTicket.user_id == user_id)
        .order_by(desc(SupportTicket.created_at))
        .limit(limit)
        .offset(offset)
    )
    tickets = result.scalars().all()
    
    # Batch count replies to eliminate N+1 queries (F37)
    replies_count_map = {}
    if tickets:
        ticket_ids = [t.id for t in tickets]
        reply_counts = await db.execute(
            select(SupportTicketReply.ticket_id, func.count(SupportTicketReply.id))
            .where(SupportTicketReply.ticket_id.in_(ticket_ids))
            .group_by(SupportTicketReply.ticket_id)
        )
        replies_count_map = {row[0]: row[1] for row in reply_counts.all()}

    out = []
    for t in tickets:
        out.append({
            "id": t.id,
            "type": t.type,
            "subject": t.subject,
            "message": t.message,
            "status": t.status,
            "tag": t.tag,
            "replies_count": replies_count_map.get(t.id, 0),
            "context_data": t.context_data or {},
            "created_at": t.created_at.isoformat() if t.created_at else "",
            "updated_at": t.updated_at.isoformat() if t.updated_at else ""
        })
    return out

async def get_ticket_details(db: AsyncSession, ticket_id: str, current_user: User) -> Dict[str, Any]:
    if _is_support_staff(current_user):
        async with _support_staff_scope(db, current_user):
            return await _get_ticket_details_in_scope(db, ticket_id, current_user)
    return await _get_ticket_details_in_scope(db, ticket_id, current_user)


async def _get_ticket_details_in_scope(
    db: AsyncSession,
    ticket_id: str,
    current_user: User,
) -> Dict[str, Any]:
    ticket = (await db.execute(select(SupportTicket).where(SupportTicket.id == ticket_id))).scalar_one_or_none()
    if not ticket:
        raise HTTPException(status_code=404, detail="Ticket not found")

    is_staff = _is_support_staff(current_user)
    if not is_staff and ticket.user_id != current_user.id:
        raise HTTPException(status_code=403, detail="Not authorized to view this ticket")

    # Fetch user email & author
    author_email = (await _emails_for(db, [ticket.user_id])).get(ticket.user_id) if ticket.user_id else None

    # Fetch replies
    replies_res = await db.execute(
        select(SupportTicketReply)
        .where(SupportTicketReply.ticket_id == ticket_id)
        .order_by(SupportTicketReply.created_at.asc())
    )
    replies = replies_res.scalars().all()

    # Batch fetch sender emails to eliminate N+1 queries (F37)
    users_map = {}
    sender_ids = list({r.user_id for r in replies if r.user_id})
    if sender_ids:
        users_map = await _emails_for(db, sender_ids)

    formatted_replies = []
    for r in replies:
        sender_email = users_map.get(r.user_id, "Unknown")
        formatted_replies.append({
            "id": r.id,
            "ticket_id": r.ticket_id,
            "user_id": r.user_id,
            "user_email": sender_email,
            "message": r.message,
            "is_admin": r.is_admin,
            "created_at": r.created_at.isoformat() if r.created_at else ""
        })

    return {
        "id": ticket.id,
        "user_id": ticket.user_id,
        "user_email": author_email or "Unknown",
        "type": ticket.type,
        "subject": ticket.subject,
        "message": ticket.message,
        "status": ticket.status,
        "tag": ticket.tag,
        "context_data": ticket.context_data or {},
        "created_at": ticket.created_at.isoformat() if ticket.created_at else "",
        "updated_at": ticket.updated_at.isoformat() if ticket.updated_at else "",
        "replies": formatted_replies
    }

async def add_reply(
    db: AsyncSession,
    ticket_id: str,
    user: User,
    message: str
) -> Dict[str, Any]:
    if _is_support_staff(user):
        async with _support_staff_scope(db, user):
            return await _add_reply_in_scope(db, ticket_id, user, message)
    return await _add_reply_in_scope(db, ticket_id, user, message)


async def _add_reply_in_scope(
    db: AsyncSession,
    ticket_id: str,
    user: User,
    message: str,
) -> Dict[str, Any]:
    ticket = (await db.execute(select(SupportTicket).where(SupportTicket.id == ticket_id))).scalar_one_or_none()
    if not ticket:
        raise HTTPException(status_code=404, detail="Ticket not found")

    is_staff = _is_support_staff(user)
    if not is_staff and ticket.user_id != user.id:
        raise HTTPException(status_code=403, detail="Not authorized to reply to this ticket")

    reply = SupportTicketReply(
        ticket_id=ticket.id,
        user_id=user.id,
        message=message,
        is_admin=is_staff
    )
    db.add(reply)

    # If ticket was resolved and user replied, reopen it
    if not is_staff and ticket.status == "resolved":
        ticket.status = "open"
    elif is_staff and ticket.status == "open":
        ticket.status = "in_progress"

    await db.commit()
    await db.refresh(reply)

    # Notify counterpart
    if is_staff:
        # Admin replied -> notify ticket creator
        notif = Notification(
            user_id=ticket.user_id,
            org_id=ticket.org_id,
            type="support_reply",
            title=f"Support Reply: {ticket.subject[:40]}",
            message=f"Helix Support replied: {message[:120]}...",
            link=f"/support?ticket_id={ticket.id}",
            is_read=False
        )
        db.add(notif)
    else:
        # User replied -> notify admins
        for admin_id in await _support_staff_ids(db):
            notif = Notification(
                user_id=admin_id,
                org_id=ticket.org_id,
                type="support_reply",
                title=f"User Reply on Ticket: {ticket.subject[:40]}",
                message=f"From {user.email}: {message[:120]}...",
                link=f"/admin/support?ticket_id={ticket.id}",
                is_read=False
            )
            db.add(notif)

    await db.commit()
    return {
        "id": reply.id,
        "ticket_id": reply.ticket_id,
        "user_id": reply.user_id,
        "user_email": user.email,
        "message": reply.message,
        "is_admin": reply.is_admin,
        "created_at": reply.created_at.isoformat() if reply.created_at else ""
    }

async def update_ticket_status(
    db: AsyncSession,
    ticket_id: str,
    new_status: str,
    actor: Optional[User] = None,
) -> Dict[str, Any]:
    if actor is not None:
        if not _is_support_staff(actor):
            raise HTTPException(status_code=403, detail="Not authorized to update support tickets")
        async with _support_staff_scope(db, actor):
            return await _update_ticket_status_in_scope(db, ticket_id, new_status)
    return await _update_ticket_status_in_scope(db, ticket_id, new_status)


async def _update_ticket_status_in_scope(
    db: AsyncSession,
    ticket_id: str,
    new_status: str,
) -> Dict[str, Any]:
    if new_status not in SUPPORT_TICKET_STATUSES:
        raise HTTPException(status_code=400, detail="Invalid status. Choose open, in_progress, or resolved.")

    ticket = (await db.execute(select(SupportTicket).where(SupportTicket.id == ticket_id))).scalar_one_or_none()
    if not ticket:
        raise HTTPException(status_code=404, detail="Ticket not found")

    ticket.status = new_status
    await db.commit()
    return {"status": "ok", "ticket_id": ticket_id, "new_status": new_status}

async def list_admin_tickets(
    db: AsyncSession,
    status_filter: Optional[str] = None,
    type_filter: Optional[str] = None,
    limit: int = 50,
    offset: int = 0,
    actor: Optional[User] = None,
) -> List[Dict[str, Any]]:
    if actor is not None:
        if not _is_support_staff(actor):
            raise HTTPException(status_code=403, detail="Not authorized to view support tickets")
        async with _support_staff_scope(db, actor):
            return await _list_admin_tickets_in_scope(
                db, status_filter=status_filter, type_filter=type_filter,
                limit=limit, offset=offset,
            )
    return await _list_admin_tickets_in_scope(
        db, status_filter=status_filter, type_filter=type_filter,
        limit=limit, offset=offset,
    )


async def _list_admin_tickets_in_scope(
    db: AsyncSession,
    status_filter: Optional[str] = None,
    type_filter: Optional[str] = None,
    limit: int = 50,
    offset: int = 0,
) -> List[Dict[str, Any]]:
    query = select(SupportTicket).order_by(desc(SupportTicket.created_at))
    if status_filter and status_filter != "all":
        query = query.where(SupportTicket.status == status_filter)
    if type_filter and type_filter != "all":
        query = query.where(SupportTicket.type == type_filter)

    query = query.limit(limit).offset(offset)
    result = await db.execute(query)
    tickets = result.scalars().all()

    # Batch fetch user emails to eliminate N+1 queries (F37)
    users_map = {}
    user_ids = list({t.user_id for t in tickets if t.user_id})
    if user_ids:
        users_map = await _emails_for(db, user_ids)

    out = []
    for t in tickets:
        user_email = users_map.get(t.user_id, "Unknown")
        out.append({
            "id": t.id,
            "user_id": t.user_id,
            "user_email": user_email,
            "type": t.type,
            "subject": t.subject,
            "message": t.message,
            "status": t.status,
            "tag": t.tag,
            "context_data": t.context_data or {},
            "created_at": t.created_at.isoformat() if t.created_at else "",
            "updated_at": t.updated_at.isoformat() if t.updated_at else ""
        })
    return out
