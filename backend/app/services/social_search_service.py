"""Public social and web search for Ask Helix (what people say about a brand; not ads).

Off until ``MONID_API_KEY`` is set. Only the zero-price endpoints below can be
called, and every request carries ``maxCost: 0``, so the provider refuses a
call that would cost money. There is no paid fallback.

The provider's free quota (50/hour, 200/day for social) is shared by all of
Helix, so each user has a daily limit, counted in ``usage_logs``:
``SOCIAL_SEARCH_PER_DAY`` unless a platform admin set another number for that
user. A platform admin can also switch the whole feature off for everyone.
Reading one result further (comments, transcript, page, an account's videos)
is not a search; those reads have their own allowance of READS_PER_SEARCH per
search. When the shared quota is used up the provider answers 429 and the user
is told to try later. Results are passed to the model for one answer and are
not stored.
"""
from __future__ import annotations

import asyncio
import datetime
import logging
import re
from typing import Any, Awaitable, Callable, Dict, List, NamedTuple, Optional
from urllib.parse import urlsplit

from sqlalchemy import delete, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.models.plan import Plan
from app.models.usage_log import UsageLog
from app.models.user import User

logger = logging.getLogger(__name__)

OPERATION = "social_search"
READ_OPERATION = "social_read"
READS_PER_SEARCH = 2
MAX_LIMIT = 200  # the provider's shared daily quota: a higher number could never be used
# Kept in users.signup_metadata (server-side only, copied by every writer), so no migration is needed.
LIMIT_KEY = "social_search_per_day"
# Set on every plan by the admin switch; the feature is off while any plan carries it.
OFF_FLAG = "social_search_off"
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


class Allowance(NamedTuple):
    limit: int
    used: int
    reads_used: int


def enabled() -> bool:
    return bool(settings.MONID_API_KEY)


def default_limit() -> int:
    return max(0, min(int(settings.SOCIAL_SEARCH_PER_DAY), MAX_LIMIT))


def custom_limit(user: User) -> Optional[int]:
    """The number a platform admin set for this user, or None for the default."""
    value = (getattr(user, "signup_metadata", None) or {}).get(LIMIT_KEY)
    return value if isinstance(value, int) and not isinstance(value, bool) and 0 <= value <= MAX_LIMIT else None


def user_limit(user: User) -> int:
    own = custom_limit(user)
    return default_limit() if own is None else own


async def switched_on(db: AsyncSession) -> bool:
    flags = (await db.execute(select(Plan.feature_flags))).scalars().all()
    return not any(isinstance(f, dict) and f.get(OFF_FLAG) is True for f in flags)


def _midnight() -> datetime.datetime:
    return datetime.datetime.now(datetime.timezone.utc).replace(hour=0, minute=0, second=0, microsecond=0)


async def used_today(db: AsyncSession, user_id: str, operation: str = OPERATION) -> int:
    return int(await db.scalar(select(func.count(UsageLog.id)).where(
        UsageLog.user_id == user_id, UsageLog.operation == operation, UsageLog.created_at >= _midnight())) or 0)


async def used_today_by_user(db: AsyncSession) -> Dict[str, int]:
    """Today's searches of every user who made one (admin list)."""
    rows = await db.execute(select(UsageLog.user_id, func.count(UsageLog.id)).where(
        UsageLog.operation == OPERATION, UsageLog.created_at >= _midnight()).group_by(UsageLog.user_id))
    return {user_id: int(count) for user_id, count in rows.all() if user_id}


async def allowance(db: AsyncSession, user: User) -> Optional[Allowance]:
    """What this user may do today; None when the feature is off for them."""
    limit = user_limit(user)
    if not enabled() or limit <= 0 or not await switched_on(db):
        return None
    return Allowance(limit, await used_today(db, user.id), await used_today(db, user.id, READ_OPERATION))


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


async def _run(name: str, request: Dict[str, Any], timeout: float) -> Any:
    """One free provider call. Returns its output, or None when the provider found nothing."""
    from app.services.safe_fetch import safe_request_async

    try:
        response = await safe_request_async(
            "POST", RUN_URL, timeout=timeout, max_redirects=0, allowed_hosts=ALLOWED_HOSTS,
            headers={"Authorization": f"Bearer {settings.MONID_API_KEY}"}, json=request)
        data = response.json()
    except Exception as exc:
        logger.warning("social call failed: %s error=%s", name, type(exc).__name__)
        raise SocialSearchError("This search is not available right now. Try again later.") from None
    data = data if isinstance(data, dict) else {}
    inner = data.get("providerResponse")
    status = (inner.get("httpStatus") if isinstance(inner, dict) else None) or response.status_code
    if status == 404 and data.get("status") == "COMPLETED":
        return None  # the provider's "no match"
    if 429 in (status, response.status_code):
        logger.warning("social call shared quota reached: %s", name)
        raise SocialSearchError("The shared search limit is reached for now. Try again later.")
    if status != 200 or data.get("status") != "COMPLETED":
        logger.warning("social call refused: %s http=%s status=%s", name, status, data.get("status"))
        raise SocialSearchError("This search is not available right now. Try again later.")
    return data.get("output")


async def _call(channel: str, query: str, max_wait: Optional[float] = None) -> List[Dict[str, Any]]:
    timeout = X_TIMEOUT_S if channel == "x" else TIMEOUT_S
    output = await _run(channel, build_request(channel, query), min(timeout, max_wait or timeout))
    return [] if output is None else parse_items(channel, output)


async def refund(db: AsyncSession, org_id: str, log_ids: List[Any]) -> None:
    """Give back searches whose answer never reached the user."""
    if log_ids:
        await db.execute(delete(UsageLog).where(UsageLog.id.in_(log_ids), UsageLog.org_id == org_id))
        await db.commit()


async def _counted(db: AsyncSession, org_id: str, user: User, operation: str, meta: Dict[str, Any],
                   work: Callable[[], Awaitable[Any]], log_ids: Optional[List[Any]]) -> Any:
    """Count first, then call. A call that failed at the provider is not counted.

    ``log_ids`` collects what was counted, so the caller can refund it when the answer itself fails."""
    allowed = await allowance(db, user)
    if allowed is None:
        raise SocialSearchError("Social search is not available.")
    if operation == OPERATION and allowed.used >= allowed.limit:
        raise SocialSearchError(f"You used your {allowed.limit} social searches for today. Resets at 00:00 UTC.")
    if operation == READ_OPERATION and allowed.reads_used >= allowed.limit * READS_PER_SEARCH:
        raise SocialSearchError("You used today's page and comment reads. Resets at 00:00 UTC.")
    log = UsageLog(org_id=org_id, user_id=user.id, provider="monid", operation=operation, units=1.0, cost_usd=0.0,
                   credits_deducted=0.0, requests_used=1, metadata_json=meta)
    db.add(log)
    await db.flush()
    log_id = log.id
    if log_ids is not None:
        log_ids.append(log_id)
    # No transaction is held open while the provider answers.
    await db.commit()
    try:
        return await work()
    except SocialSearchError:
        await refund(db, org_id, [log_id])
        raise


def merge_posts(groups: List[List[Dict[str, Any]]], brand: List[str]) -> List[Dict[str, Any]]:
    """Results of the same search in two languages, taking turns, each link once.

    When some posts name the brand, the others are dropped: an Arabic brand name is often also an
    ordinary word ("نون", "طلبات") and most matches are then about something else."""
    from app.services.scraping.metapi_provider import phrase_in

    merged, seen = [], set()
    for i in range(max((len(g) for g in groups), default=0)):
        for group in groups:
            if i < len(group) and group[i]["url"] not in seen:
                seen.add(group[i]["url"])
                merged.append(group[i])
    if brand:
        named = [p for p in merged if any(
            phrase_in(b, " ".join(str(p.get(k) or "") for k in ("author", "title", "text"))) for b in brand)]
        merged = named or merged
    return merged[:MAX_ITEMS]


async def search(db: AsyncSession, org_id: str, user: User, channel: str, query: str, also_query: Optional[str] = None,
                 brand: Optional[List[str]] = None, max_wait: Optional[float] = None,
                 log_ids: Optional[List[Any]] = None) -> List[Dict[str, Any]]:
    """One search, counted once even when it also runs in a second language."""
    if channel not in CHANNELS:
        raise SocialSearchError(f"channel must be one of: {', '.join(CHANNELS)}")
    queries = list(dict.fromkeys(q for q in (query, also_query) if q))

    async def work() -> List[Dict[str, Any]]:
        results = await asyncio.gather(*(_call(channel, q, max_wait) for q in queries), return_exceptions=True)
        found = [r for r in results if not isinstance(r, BaseException)]
        if not found:
            raise results[0]
        return merge_posts(found, brand or [])

    return await _counted(db, org_id, user, OPERATION, {"channel": channel}, work, log_ids)


# ---------------------------------------------------------------------------
# Reading one result further
# ---------------------------------------------------------------------------

COMMENTS = {"tiktok": "video", "youtube": "video", "reddit": "post"}  # source -> name of the link field
TRANSCRIPTS = ("tiktok", "youtube")
LONG_TEXT = 4500  # fits the model's tool-result size
PAGE_WAIT_MS = 15000
_HANDLE = re.compile(r"^@?[A-Za-z0-9_.]{2,30}$")
_BOT_CHECK = re.compile(r"just a moment|attention required|access denied|verify (that )?you are (a )?human|captcha|are you a robot", re.I)


def _free(provider: str, endpoint: str, body: Dict[str, Any]) -> Dict[str, Any]:
    return {"provider": provider, "endpoint": endpoint, "input": {"body": body}, "maxCost": 0}


async def _read(db, org_id, user, kind: str, request: Dict[str, Any], max_wait, log_ids) -> Any:
    timeout = min(TIMEOUT_S, max_wait or TIMEOUT_S)
    output = await _counted(db, org_id, user, READ_OPERATION, {"kind": kind}, lambda: _run(kind, request, timeout), log_ids)
    return output if isinstance(output, dict) else {}


async def read_comments(db: AsyncSession, org_id: str, user: User, source: str, url: str,
                        max_wait: Optional[float] = None, log_ids: Optional[List[Any]] = None) -> List[Dict[str, Any]]:
    """Top public comments of one post. Commenter names are left out: the answer never needs them."""
    if source not in COMMENTS:
        raise SocialSearchError(f"Comments can be read only for: {', '.join(COMMENTS)}")
    out = await _read(db, org_id, user, "comments", _free("sft", f"/free/{source}/comments", {COMMENTS[source]: url, "limit": 20}),
                      max_wait, log_ids)
    rows = [r for r in out.get("comments") or [] if isinstance(r, dict)]
    return [{"text": text, "likes": _count(r.get("likes"))} for r in rows if (text := _text(r.get("text"), 200))][:20]


async def read_transcript(db: AsyncSession, org_id: str, user: User, source: str, url: str,
                          max_wait: Optional[float] = None, log_ids: Optional[List[Any]] = None) -> Optional[str]:
    if source not in TRANSCRIPTS:
        raise SocialSearchError(f"Spoken text can be read only for: {', '.join(TRANSCRIPTS)}")
    out = await _read(db, org_id, user, "transcript", _free("sft", f"/free/{source}/transcript", {"video": url}), max_wait, log_ids)
    return _text(out.get("text"), LONG_TEXT)


async def account_videos(db: AsyncSession, org_id: str, user: User, handle: str,
                         max_wait: Optional[float] = None, log_ids: Optional[List[Any]] = None) -> List[Dict[str, Any]]:
    """The latest public videos of one TikTok account."""
    if not _HANDLE.match(handle):
        raise SocialSearchError("handle must be a TikTok username")
    out = await _read(db, org_id, user, "videos", _free("sft", "/free/tiktok/videos", {"handle": handle.lstrip("@"), "limit": MAX_ITEMS}),
                      max_wait, log_ids)
    return parse_items("tiktok", out) if out else []


async def read_page(db: AsyncSession, org_id: str, user: User, url: str,
                    max_wait: Optional[float] = None, log_ids: Optional[List[Any]] = None) -> Dict[str, Any]:
    """The text of one public web page."""
    wait_ms = int(min(PAGE_WAIT_MS, max(1.0, (max_wait or TIMEOUT_S) - 2) * 1000))
    out = await _read(db, org_id, user, "page", _free("tinyfish", "/free/fetch", {
        "urls": [url], "format": "markdown", "per_url_timeout_ms": wait_ms}), max_wait, log_ids)
    rows = [r for r in out.get("results") or [] if isinstance(r, dict)]
    title = _text(rows[0].get("title"), 200) if rows else None
    text = _text(rows[0].get("text"), LONG_TEXT) if rows else None
    if not text or _BOT_CHECK.search(f"{title or ''} {text[:300]}"):
        raise SocialSearchError("This page could not be read (the site may block automated reading).")
    return {"title": title, "text": text}
