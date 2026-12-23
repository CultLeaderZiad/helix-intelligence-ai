"""Public social and web search for Ask Helix (what people say about a brand; not ads).

Off until ``MONID_API_KEY`` is set. Only the zero-price endpoints below can be
called, and every request carries ``maxCost: 0``, so the provider refuses a
call that would cost money. There is no paid fallback.

The provider's free quota (50/hour, 200/day for social) is shared by all of
Helix. ``SOCIAL_SEARCH_PER_DAY`` limits one workspace, counted in
``usage_logs``; when the shared quota is used up the provider answers 429 and
the user is told to try later. Results are passed to the model for one answer
and are not stored.
"""
from __future__ import annotations

import datetime
import logging
from typing import Any, Dict, List, Optional
from urllib.parse import urlsplit

from sqlalchemy import delete, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.models.usage_log import UsageLog

logger = logging.getLogger(__name__)

OPERATION = "social_search"
RUN_URL = "https://api.monid.ai/v1/run"
ALLOWED_HOSTS = {"api.monid.ai"}
# The provider reports a 21s median and 28s p95 for X, so it gets longer than the rest.
TIMEOUT_S = 20.0
X_TIMEOUT_S = 35.0
MAX_ITEMS = 8

# channel -> (provider, endpoint, list key in the output)
CHANNELS = {
    "tiktok": ("sft", "/free/tiktok/search", "videos"),
    "youtube": ("sft", "/free/youtube/search", "videos"),
    "reddit": ("sft", "/free/reddit/search", "posts"),
    "x": ("sft", "/free/x/search", "posts"),
    "web": ("tinyfish", "/free/search", "results"),
}


class SocialSearchError(ValueError):
    """A message that is safe to show to the model and the user."""


def enabled() -> bool:
    return bool(settings.MONID_API_KEY) and int(settings.SOCIAL_SEARCH_PER_DAY) > 0


async def used_today(db: AsyncSession, org_id: str) -> int:
    midnight = datetime.datetime.now(datetime.timezone.utc).replace(hour=0, minute=0, second=0, microsecond=0)
    return int(await db.scalar(select(func.count(UsageLog.id)).where(
        UsageLog.org_id == org_id, UsageLog.operation == OPERATION, UsageLog.created_at >= midnight)) or 0)


def build_request(channel: str, query: str) -> Dict[str, Any]:
    provider, endpoint, _key = CHANNELS[channel]
    payload = {"queryParams": {"query": query}} if channel == "web" else {"body": {"query": query, "limit": MAX_ITEMS}}
    return {"provider": provider, "endpoint": endpoint, "input": payload, "maxCost": 0}


def _text(value: Any, limit: int) -> Optional[str]:
    return " ".join(value.split())[:limit] or None if isinstance(value, str) else None


def _count(value: Any) -> Optional[int]:
    return value if isinstance(value, int) and not isinstance(value, bool) and value >= 0 else None


def parse_items(channel: str, output: Any) -> List[Dict[str, Any]]:
    """Posts with a real https link. Unknown numbers stay None, never 0."""
    rows = output.get(CHANNELS[channel][2]) if isinstance(output, dict) else None
    if not isinstance(rows, list):
        raise SocialSearchError("The search returned something unreadable. Try again later.")
    items = []
    for row in rows:
        url = row.get("url") if isinstance(row, dict) else None
        if not isinstance(url, str) or len(url) > 1000 or urlsplit(url).scheme != "https":
            continue
        who = row.get("author") or row.get("channel")
        who = who if isinstance(who, dict) else {}
        items.append({
            "url": url, "source": channel,
            "author": _text(who.get("handle") or who.get("name") or row.get("site_name"), 80),
            "title": _text(row.get("title"), 200),
            "text": _text(row.get("text") or row.get("snippet"), 400),
            "posted_at": _text(row.get("postedAt") or row.get("date"), 40),
            **{k: _count(row.get(k)) for k in ("views", "likes", "comments")},
        })
        if len(items) >= MAX_ITEMS:
            break
    return items


async def _call(channel: str, query: str) -> List[Dict[str, Any]]:
    from app.services.safe_fetch import safe_request_async

    try:
        response = await safe_request_async(
            "POST", RUN_URL, timeout=X_TIMEOUT_S if channel == "x" else TIMEOUT_S, max_redirects=0, allowed_hosts=ALLOWED_HOSTS,
            headers={"Authorization": f"Bearer {settings.MONID_API_KEY}"}, json=build_request(channel, query))
        data = response.json()
    except Exception as exc:
        logger.warning("social search failed: channel=%s error=%s", channel, type(exc).__name__)
        raise SocialSearchError("This search is not available right now. Try again later.") from None
    data = data if isinstance(data, dict) else {}
    inner = data.get("providerResponse")
    status = (inner.get("httpStatus") if isinstance(inner, dict) else None) or response.status_code
    if status == 404 and data.get("status") == "COMPLETED":
        return []  # the provider's "no match"
    if 429 in (status, response.status_code):
        logger.warning("social search shared quota reached: channel=%s", channel)
        raise SocialSearchError("The shared search limit is reached for now. Try again later.")
    if status != 200 or data.get("status") != "COMPLETED":
        logger.warning("social search refused: channel=%s http=%s status=%s", channel, status, data.get("status"))
        raise SocialSearchError("This search is not available right now. Try again later.")
    return parse_items(channel, data.get("output"))


async def search(db: AsyncSession, org_id: str, user_id: str, channel: str, query: str) -> List[Dict[str, Any]]:
    """Run one search. A search that failed at the provider does not use the workspace's daily limit."""
    if not enabled():
        raise SocialSearchError("Social search is not available.")
    if channel not in CHANNELS:
        raise SocialSearchError(f"channel must be one of: {', '.join(CHANNELS)}")
    cap = int(settings.SOCIAL_SEARCH_PER_DAY)
    if await used_today(db, org_id) >= cap:
        raise SocialSearchError(f"This workspace used its {cap} social searches for today. Resets at 00:00 UTC.")
    log = UsageLog(org_id=org_id, user_id=user_id, provider="monid", operation=OPERATION, units=1.0, cost_usd=0.0,
                   credits_deducted=0.0, requests_used=1, metadata_json={"channel": channel})
    db.add(log)
    await db.flush()
    log_id = log.id
    # Counted first, and no transaction is held open while the provider answers.
    await db.commit()
    try:
        return await _call(channel, query)
    except SocialSearchError:
        await db.execute(delete(UsageLog).where(UsageLog.id == log_id, UsageLog.org_id == org_id))
        await db.commit()
        raise
