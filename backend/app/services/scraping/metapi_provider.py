import asyncio
import copy
import logging
import time
import unicodedata
import re
from typing import List, Optional, Tuple
from urllib.parse import parse_qs, urlsplit
from datetime import datetime, timedelta, timezone
from app.services.scraping.base import ScraperProvider, RawCreative
from app.services.scraping.search_filters import metapi_task_filters
from app.core.config import settings
from app.core.credentials import env_secret

logger = logging.getLogger(__name__)

_PAGE_ID = re.compile(r"^\d{5,20}$")
# Asked for explicitly: a live run on 2026-12-22 without it returned almost only
# ads started that day (small sellers), although Metapi documents this as its default.
MOST_SEEN_FIRST = {"mode": "total_impressions", "direction": "desc"}

# An advertiser keeps paying for an ad this long only when it works.
LONG_RUNNING_DAYS = 30

# Keeps an English search alive after its Discover search stopped needing it, so
# the records it really used are still counted.
_english_tasks: set = set()

_NAME_SUFFIXES = ("official", "inc", "llc", "ltd", "co", "store", "shop", "global", "com", "corp", "corporation",
                  "company", "limited", "gmbh", "plc", "الرسمية", "الرسمي")


_SOCIAL_HOSTS = ("facebook.com", "fb.com", "fb.me", "instagram.com", "tiktok.com", "youtube.com", "youtu.be",
                 "x.com", "twitter.com", "linkedin.com", "snapchat.com", "pinterest.com", "threads.net")
# First path words that are not an account name.
_NOT_A_HANDLE = {"ads", "watch", "pages", "profile.php", "groups", "events", "people", "public", "p", "reel", "reels",
                 "share", "sharer", "hashtag", "explore", "in", "company", "channel", "user", "c", "tr", "login", "home", "about"}


def _social_parts(query: str):
    """(host, path segments, query params) of a social-network link, or None for anything else."""
    text = (query or "").strip()
    if not text or " " in text:
        return None
    try:
        parts = urlsplit(text if "://" in text else "https://" + text)
    except ValueError:
        return None
    host = (parts.hostname or "").lower()
    host = host[4:] if host.startswith("www.") else host
    host = host[2:] if host.startswith("m.") else host
    if not any(host == h or host.endswith("." + h) for h in _SOCIAL_HOSTS):
        return None
    return host, [s for s in parts.path.split("/") if s], parse_qs(parts.query)


def page_id_from_query(query: str) -> Optional[str]:
    """A Facebook page id, the view_all_page_id of an Ad Library link, or the id inside a Facebook page link."""
    text = (query or "").strip()
    if _PAGE_ID.match(text):
        return text
    lowered = text.lower()
    if "facebook.com" in lowered and "/ads/library" in lowered:
        try:
            values = parse_qs(urlsplit(text).query).get("view_all_page_id") or []
        except ValueError:
            return None
        value = (values[0] if values else "").strip()
        return value if _PAGE_ID.match(value) else None
    social = _social_parts(text)
    if social and social[0].endswith(("facebook.com", "fb.com")):
        _, segments, params = social
        if segments[:1] == ["profile.php"]:  # facebook.com/profile.php?id=123
            value = (params.get("id") or [""])[0].strip()
            return value if _PAGE_ID.match(value) else None
        if segments[:1] == ["pages"] and segments and _PAGE_ID.match(segments[-1]):  # /pages/Name/123
            return segments[-1]
    return None


def social_term(query: str) -> Optional[str]:
    """The brand a social-network link points at, or the keyword of an Ad Library search link.

    'facebook.com/nike' -> 'nike', 'instagram.com/@nike/' -> 'nike', an Ad Library link with q=nike -> 'nike'.
    None when the text is not such a link."""
    social = _social_parts(query)
    if not social:
        return None
    host, segments, params = social
    if segments[:1] == ["ads"]:
        keyword = " ".join(((params.get("q") or [""])[0]).split())
        return keyword.lower() or None
    if segments[:1] in (["company"], ["in"], ["c"], ["channel"], ["user"]) and len(segments) > 1:
        return segments[1].lstrip("@").lower()
    if segments and segments[0].lower() not in _NOT_A_HANDLE:
        return segments[0].lstrip("@").lower()
    return None


def brand_term(query: str) -> str:
    """'Acme', 'acme.example', 'https://www.acme.example/x', 'facebook.com/acme', '@acme' -> 'acme'."""
    handle = social_term(query)
    if handle:
        return handle
    text = (query or "").strip().lower().lstrip("@")
    if "://" in text:
        text = text.split("://", 1)[1].split("/", 1)[0]
    if text.startswith("www."):
        text = text[4:]
    if "." in text and " " not in text:
        text = text.split(".", 1)[0]
    return text


def domain_term(query: str) -> Optional[str]:
    """'https://www.acme.example/x' -> 'acme.example'; None when the query is not a web address."""
    if _social_parts(query):
        return None  # a profile link is searched by its account name, never as "facebook.com"
    text = (query or "").strip().lower()
    if "://" in text:
        text = text.split("://", 1)[1]
    text = text.split("/", 1)[0].split("?", 1)[0]
    if text.startswith("www."):
        text = text[4:]
    return text if "." in text and " " not in text and len(text) > 3 else None


def fold(text: str) -> str:
    """Lower case without accents or Arabic marks, in any script: 'Pokémon' -> 'pokemon', 'أمازون' -> 'امازون'."""
    decomposed = unicodedata.normalize("NFKD", text or "")
    return "".join(ch for ch in decomposed if unicodedata.category(ch) != "Mn").lower().replace("ة", "ه").replace("ى", "ي")


_FOLDED_SUFFIXES = frozenset(fold(s) for s in _NAME_SUFFIXES)


def _norm(name: str) -> str:
    words = re.findall(r"[^\W_]+", fold(name))
    while len(words) > 1 and words[-1] in _FOLDED_SUFFIXES:
        words.pop()
    return "".join(words)


def phrase_in(phrase: str, text: Optional[str]) -> bool:
    """Whole-word match in any script, ignoring case, accents and punctuation between words."""
    words = re.findall(r"[^\W_]+", fold(phrase))
    if not words:
        return False
    pattern = r"(?<![^\W_])" + r"[\W_]*".join(map(re.escape, words)) + r"(?![^\W_])"
    return bool(re.search(pattern, fold(text or "")))


def pick_brand_page(items: list, brand: str) -> Optional[Tuple[str, str]]:
    """The advertiser page whose name is the brand (most ads wins), else None.

    Only exact name matches count (ignoring case, spaces, punctuation and a
    trailing word like "Official" or "Store"), so a reseller called
    "Acme Shoes PH" is never taken for Acme.
    """
    target = _norm(brand)
    if not target:
        return None
    counts: dict = {}
    for item in items or []:
        page_id = str(item.get("provider_page_id") or "").strip()
        name = str(item.get("provider_page_name") or "").strip()
        if page_id and _PAGE_ID.match(page_id) and _norm(name) == target:
            key = (page_id, name)
            counts[key] = counts.get(key, 0) + 1
    if not counts:
        return None
    return max(counts.items(), key=lambda kv: kv[1])[0]


_PLACES = (
    "egypt", "ksa", "saudi", "saudi arabia", "uae", "emirates", "kuwait", "qatar", "bahrain", "oman", "jordan",
    "lebanon", "iraq", "morocco", "algeria", "tunisia", "libya", "sudan", "palestine", "yemen", "syria", "turkey",
    "arabia", "mena", "middle east", "gcc", "usa", "uk", "france", "germany", "spain", "italy", "india", "canada",
    "australia", "مصر", "السعودية", "الامارات", "الإمارات", "الكويت", "قطر", "البحرين", "عمان", "سلطنة عمان",
    "الاردن", "الأردن", "لبنان", "العراق", "المغرب", "الجزائر", "تونس", "ليبيا", "السودان", "فلسطين", "اليمن", "سوريا",
)


def pick_regional_page(items: list, names: List[str]) -> Optional[Tuple[str, str]]:
    """A brand's local page ("noon Egypt") or one named in two scripts ("Noon نون").

    Used when no page is named exactly like the brand. Nothing but the brand's
    own names and a country may be in the page name, so "Noon Deals" and
    "نون للطاقة المتجددة" are not taken for noon. Most ads wins.
    """
    brands = {n for n in map(_norm, names) if n}
    extra = {n for n in map(_norm, _PLACES) if n} | {n for n in map(_norm, _NAME_SUFFIXES) if n}
    if not brands:
        return None

    def only_known_words(text: str, had_brand: bool = False) -> bool:
        if not text:
            return had_brand
        return any(
            text.startswith(word) and only_known_words(text[len(word):], had_brand or word in brands)
            for word in brands | extra
        )

    counts: dict = {}
    for item in items or []:
        page_id = str(item.get("provider_page_id") or "").strip()
        name = str(item.get("provider_page_name") or "").strip()
        words = [_norm(w) for w in name.split() if _norm(w)]
        if not (page_id and _PAGE_ID.match(page_id) and words and len(words) <= 6):
            continue
        if only_known_words("".join(words)):
            counts[(page_id, name)] = counts.get((page_id, name), 0) + 1
    return max(counts.items(), key=lambda kv: kv[1])[0] if counts else None


MAX_PAGE_CANDIDATES = 8


def page_candidates(items: list, brand: str, exclude: Optional[str] = None) -> List[dict]:
    """The advertiser pages behind keyword results, for the user to pick from:
    pages named after the brand first, then those with the most ads."""
    pages: dict = {}
    for item in items or []:
        page_id = str(item.get("provider_page_id") or "").strip()
        name = str(item.get("provider_page_name") or "").strip()
        if name and _PAGE_ID.match(page_id) and page_id != exclude:
            page = pages.setdefault(page_id, {"page_id": page_id, "name": name[:200], "ads": 0})
            page["ads"] += 1
    target = _norm(brand)

    def named(page: dict) -> bool:
        return phrase_in(brand, page["name"]) or bool(target and len(target) > 3 and target in _norm(page["name"]))

    return sorted(pages.values(), key=lambda p: (not named(p), -p["ads"]))[:MAX_PAGE_CANDIDATES]


# Facebook's newer profile-style pages link to a profile id (61 + 12 digits),
# which is not the page id the Ad Library knows them by.
_PROFILE_ID = re.compile(r"^61\d{12}$")


def ad_library_page_id(facebook_link: Optional[str]) -> Optional[str]:
    """The page id inside a Facebook link, when it is one the Ad Library can look up."""
    page_id = page_id_from_query(facebook_link or "")
    return None if page_id and _PROFILE_ID.match(page_id) else page_id


# Outcome of this process's last Metapi task: (monotonic time, ok). Read by /api/health.
last_task: Optional[Tuple[float, bool]] = None


def _text(value) -> str:
    return str(value).strip() if value is not None else ""


def _texts(value) -> List[str]:
    if isinstance(value, str):
        value = [value]
    return [_text(v) for v in (value or []) if _text(v)]


MAX_COPY_VARIANTS = 20


def metapi_copy_variants(item: dict) -> List[dict]:
    """Every distinct copy variant of one ad, in Metapi's order.

    Metapi returns parallel lists (bodies, creative_link_titles,
    creative_link_descriptions); dynamic-creative ads carry several. Keeping
    only the first one hid the advertiser's copy testing.
    """
    bodies = _texts(item.get("bodies"))
    titles = _texts(item.get("creative_link_titles"))
    descriptions = _texts(item.get("creative_link_descriptions"))
    variants, seen = [], set()
    for i in range(max(len(bodies), len(titles), len(descriptions))):
        variant = {
            "body": bodies[i] if i < len(bodies) else "",
            "title": titles[i] if i < len(titles) else "",
            "description": descriptions[i] if i < len(descriptions) else "",
        }
        key = tuple(v.lower() for v in variant.values())
        if key in seen:
            continue
        seen.add(key)
        variants.append(variant)
        if len(variants) >= MAX_COPY_VARIANTS:
            break
    return variants


def _first_page_name(items: list) -> Optional[str]:
    for item in items or []:
        name = str(item.get("provider_page_name") or "").strip()
        if name:
            return name
    return None


class _EnglishSearch:
    """The English form of an Arabic search, running beside it. Optional: it never fails the search."""

    def __init__(self, provider: "MetapiProvider", query: str, keyword_payload: dict, base_count: int):
        self.needed = True
        self._task = asyncio.create_task(self._run(provider, query, keyword_payload, base_count))
        _english_tasks.add(self._task)
        self._task.add_done_callback(_english_tasks.discard)

    async def _run(self, provider, query, keyword_payload, base_count) -> Tuple[Optional[str], Optional[list]]:
        from app.services import query_translator

        english = None
        try:
            english = await query_translator.english_form(query, org_id=provider.org_id)
            if not english or not self.needed:
                return english, None
            payload = {"active_status": "all", **keyword_payload, "q": english}
            items = await provider._run_task(payload)
            if items is None and provider.records_refused and payload["count"] > base_count:
                items = await provider._run_task({**payload, "count": base_count})
            return english, items
        except Exception as exc:
            logger.warning("English search failed; keeping the original results: %s", exc)
            return english, None

    async def result(self, progress_callback=None) -> Tuple[Optional[str], Optional[list]]:
        """Wait for it, reporting progress so the job is not taken for a stalled one."""
        started = time.monotonic()
        while not self._task.done():
            if progress_callback:
                await progress_callback(int(time.monotonic() - started), "Searching in English too...")
            await asyncio.wait({self._task}, timeout=5)
        return self._task.result()


class MetapiProvider(ScraperProvider):
    """
    Metapi Domain Trace Scraper Provider.
    Queries the Metapi API (https://api.metapi.io).
    """

    def __init__(self, db, org_id: str, user_id: str):
        self.db = db
        self.org_id = org_id
        self.user_id = user_id
        # Keyword ads to read; None uses METAPI_RESOLVE_COUNT.
        self.resolve_count: Optional[int] = None
        # Advertiser pages seen in the keyword results (see page_candidates).
        self.page_candidates: List[dict] = []
        # The English form an Arabic search was also run with.
        self.also_searched: Optional[str] = None
        self.metapi_api_key = env_secret(
            "METAPI_API_KEY",
            "METAPI_KEY",
            "METAPI_TOKEN",
            "Meta_Api",
            "META_API",
            "meta_api",
            fallback=getattr(settings, "METAPI_API_KEY", None),
        )

    async def search(self, query: str, max_records: int, filters: dict = None, progress_callback=None) -> List[RawCreative]:
        """Return a brand's own ads when the advertiser can be identified.

        * A Facebook page id, or an Ad Library link with ``view_all_page_id``,
          goes straight to Metapi's advertiser search.
        * Otherwise an exact-phrase keyword task finds the advertiser page whose
          name is the brand, and a second task fetches that page's ads (the
          keyword results alone are mostly look-alike sellers).
        * If no page matches, the keyword results are returned as before and
          the relevance filter decides what to keep.
        """
        assert max_records and max_records > 0, "Safety Violation: max_records missing or invalid"

        self.last_outcome = "failure"
        self.last_mode = "keyword"
        self.records_refused = False
        self.resolved_page_id = None
        self.resolved_page_name = None
        self.page_candidates = []
        self.also_searched = None
        if not self.metapi_api_key:
            logger.warning("Metapi credentials missing. Skipping Metapi fallback.")
            return []

        if not query or not query.strip():
            self.last_outcome = "empty"
            return []

        if progress_callback:
            await progress_callback(0, "Starting the search...")

        try:
            page_id = page_id_from_query(query)
            if page_id:
                items = await self._advertiser_ads(page_id, int(max_records), filters, progress_callback)
                if items is None:
                    return []
                self.last_mode = "advertiser"
                self.resolved_page_id = page_id
                self.resolved_page_name = _first_page_name(items)
                return self._finish(items[:max_records], self.resolved_page_name or page_id)

            search_query = brand_term(query)
            # Names the brand's page may carry: what was typed, plus what its own site says.
            brand_names = [search_query]
            site = domain_term(query)
            if site and self.resolve_count:
                from app.services.competitor_snapshot import site_identity

                if progress_callback:
                    await progress_callback(0, "Reading the website for its Facebook page...")
                identity = await site_identity(site)
                site_page = ad_library_page_id(identity.get("facebook"))
                if site_page:
                    items = await self._advertiser_ads(site_page, int(max_records), filters, progress_callback)
                    if items:
                        self.last_mode = "advertiser"
                        self.resolved_page_id = site_page
                        self.resolved_page_name = _first_page_name(items)
                        return self._finish(items[:max_records], self.resolved_page_name or search_query)
                    if items is None and self.records_refused:
                        return []
                brand_names += [n for n in (social_term(identity.get("facebook") or ""), identity.get("site_name")) if n]

            def find_page(items: list) -> Optional[Tuple[str, str]]:
                exact = next((m for m in (pick_brand_page(items, n) for n in brand_names) if m), None)
                return exact or pick_regional_page(items, brand_names)

            base_count = max(int(max_records), int(settings.METAPI_RESOLVE_COUNT))
            resolve_count = max(base_count, int(self.resolve_count or 0))
            # count caps what Metapi collects (and bills as records). Exact
            # phrase cuts look-alike sellers that merely share a word.
            keyword_payload = {
                "q": search_query,
                "count": resolve_count,
                **metapi_task_filters(filters, advertiser=False),
                "search_type": "keyword_exact_phrase",
                "sort_data": MOST_SEEN_FIRST,
            }
            # An Arabic search is run in English at the same time: waiting for the first to end
            # before starting the second made these searches take up to twice as long.
            english_search = self._start_english_search(search_query, keyword_payload, base_count) if self.resolve_count else None
            keyword_items = await self._run_task(keyword_payload, progress_callback)
            if keyword_items is None and self.records_refused and resolve_count > base_count:
                # The larger read no longer fits this month's records; the normal one may.
                self.records_refused = False
                resolve_count = base_count
                keyword_items = await self._run_task({**keyword_payload, "count": base_count}, progress_callback)
            if keyword_items is None:
                return []
            searched_all = False
            match = find_page(keyword_items)
            page_term = search_query
            english, english_items = None, None
            if english_search:
                if match:
                    english_search.needed = False
                else:
                    english, english_items = await english_search.result(progress_callback)
                if english_items:
                    self.also_searched = page_term = english
                    brand_names.append(english)
                    known = {str(i.get("provider_id")) for i in english_items}
                    keyword_items = english_items + [i for i in keyword_items if str(i.get("provider_id")) not in known]
                    match = find_page(keyword_items)
            if not keyword_items:
                # Nothing contains the exact phrase (a lesser-known name, a typo, or word order):
                # one looser pass, so any search gets whatever Meta really has for those words.
                if progress_callback:
                    await progress_callback(0, "Widening the search...")
                # Metapi matches q against ad text, page name AND link URL, so a website address is
                # searched as the address itself. Without an explicit status filter its default is
                # active-only, which hides a brand whose ads just ended; this pass asks for all.
                loose_payload = {
                    "q": domain_term(query) or search_query,
                    "count": resolve_count,
                    **metapi_task_filters(filters, advertiser=False),
                    "search_type": "keyword_unordered",
                    "sort_data": MOST_SEEN_FIRST,
                }
                loose_payload.setdefault("active_status", "all")
                loose_items = await self._run_task(loose_payload, progress_callback)
                if loose_items is None:
                    return []
                keyword_items = loose_items
                searched_all = loose_payload["active_status"] == "all"
                match = find_page(keyword_items)
            # After an all-ads pass there is nothing more to find: asking again only costs time and records.
            # The English pass reads all ads too, so it takes the place of this one.
            if not match and not english and not searched_all and self.resolve_count and not (filters or {}).get("active_status"):
                # Without a status filter Metapi returns running ads only, which hides a brand
                # whose own ads have ended. Look once through all ads for the brand's page.
                if progress_callback:
                    await progress_callback(0, "Looking for the brand's own page...")
                all_items = await self._run_task(
                    {**keyword_payload, "count": resolve_count, "active_status": "all"}, progress_callback
                )
                self.records_refused = False  # optional step: what was already found still counts
                match = find_page(all_items or [])
                known = {str(i.get("provider_id")) for i in keyword_items}
                # Keep only pages named after the brand; ended ads that just mention it are noise.
                keyword_items = keyword_items + [
                    i for i in all_items or []
                    if str(i.get("provider_id")) not in known
                    and phrase_in(search_query, i.get("provider_page_name"))
                ]
            self.page_candidates = page_candidates(keyword_items, page_term)
            if match:
                from app.services import provider_budget

                refused = await provider_budget.reserve_provider_call("Metapi advertiser", org_id=self.org_id)
                if refused:
                    logger.warning("Metapi advertiser search skipped: %s", refused)
                else:
                    page_id, page_name = match
                    if progress_callback:
                        await progress_callback(0, "Found the advertiser page; loading its ads...")
                    advertiser_items = await self._advertiser_ads(page_id, int(max_records), filters, progress_callback)
                    if advertiser_items:
                        self.last_mode = "advertiser"
                        self.resolved_page_id = page_id
                        self.resolved_page_name = page_name
                        self.page_candidates = page_candidates(keyword_items, page_term, exclude=page_id)
                        return self._finish(advertiser_items[:max_records], page_name)

            # A Discover search ranks every ad it paid for; a monitor keeps
            # its usual number whatever the env says, so its diff stays stable.
            return self._finish(keyword_items if self.resolve_count else keyword_items[:max_records], search_query)

        except Exception as e:
            logger.error(f"Metapi API request failed: {e}")
            return []

    def _start_english_search(self, search_query: str, keyword_payload: dict, base_count: int) -> Optional["_EnglishSearch"]:
        """Start the English form of an Arabic search in the background; None for any other text."""
        from app.services import query_translator

        if not query_translator.is_arabic(search_query):
            return None
        # A copy, so a refusal here is never read as a refusal of the main search.
        return _EnglishSearch(copy.copy(self), search_query, keyword_payload, base_count)

    def _finish(self, items: list, label: str) -> List[RawCreative]:
        parsed = self._parse_metapi_ads(items, label)
        self.last_outcome = "success" if parsed else "empty"
        return parsed

    async def _advertiser_ads(self, page_id: str, count: int, filters=None, progress_callback=None) -> Optional[list]:
        """One page's ads. None when nothing could be read.

        Unsorted, Metapi returns the page's newest ads, so a busy brand showed
        only ads started yesterday. A Discover search therefore asks first for
        ads that have been running for a month or more, then fills the rest with
        the most seen ones. Both reads together never collect more than `count`.
        Monitors keep the plain read: they are there to notice new ads.
        """
        base = {"advertiser_id": page_id, **metapi_task_filters(filters, advertiser=True)}
        if not getattr(self, "resolve_count", None):
            return await self._run_task({**base, "count": count}, progress_callback)
        proven: Optional[list] = []
        if not {"active_status", "start_date"} & set(base):
            month_ago = (datetime.now(timezone.utc) - timedelta(days=LONG_RUNNING_DAYS)).date().isoformat()
            proven = await self._run_task({
                **base, "count": max(1, count * 2 // 3), "active_status": "active",
                "start_date": {"max": month_ago}, "sort_data": MOST_SEEN_FIRST,
            }, progress_callback)
            if proven is None and self.records_refused:
                return None
        rest_count = count - len(proven or [])
        rest = await self._run_task({**base, "count": rest_count, "sort_data": MOST_SEEN_FIRST}, progress_callback) if rest_count > 0 else []
        if rest is None:
            if not proven:
                return None
            self.records_refused = False  # what was already found still counts
        known = {str(i.get("provider_id")) for i in proven or []}
        return (proven or []) + [i for i in rest or [] if str(i.get("provider_id")) not in known]

    async def _run_task(self, payload: dict, progress_callback=None) -> Optional[list]:
        """One Metapi task: reserve its records, run it, then count what it really returned."""
        global last_task
        from app.services import provider_budget

        # Metapi bills records: reserve this task's count first.
        # Never ask for more than the per-task cap; that count is what is billed.
        payload = {**payload, "count": provider_budget.task_record_count(payload.get("count"))}
        if not await provider_budget.reserve_provider_records(
            "metapi", payload["count"], int(settings.METAPI_MONTHLY_RECORD_BUDGET), org_id=self.org_id
        ):
            self.records_refused = True
            return None
        try:
            items = await self._fetch_task(payload, progress_callback)
        except Exception:
            last_task = (time.monotonic(), False)
            raise
        last_task = (time.monotonic(), items is not None)
        if items is not None:
            await provider_budget.settle_provider_records("metapi", payload["count"], len(items), org_id=self.org_id)
        return items

    async def _fetch_task(self, payload: dict, progress_callback=None) -> Optional[list]:
        """Create a Metapi task, wait for it, and return its ads; None on failure.

        Results are fetched only for a finished task; an unfinished one is a
        provider failure the job may retry, never an empty result.
        """
        from app.services.safe_fetch import safe_request_async

        headers = {
            "Authorization": "Bearer " + self.metapi_api_key.strip().strip('"').strip("'"),
            "Content-Type": "application/json",
        }
        hosts = {"api.metapi.io"}
        task_resp = await safe_request_async(
            "POST", "https://api.metapi.io/v1/tasks", json=payload, headers=headers,
            timeout=45.0, allowed_hosts=hosts,
        )
        if task_resp.status_code not in (200, 202):
            logger.warning("Metapi task creation failed: %s", task_resp.status_code)
            return None
        task_id = (task_resp.json() or {}).get("task_id")
        if not task_id:
            logger.warning("Metapi did not return a task_id")
            return None

        poll_budget_s = float(getattr(settings, "METAPI_POLL_TIMEOUT_S", 150))
        started = time.monotonic()
        delay = 1.5
        finished = False
        while time.monotonic() - started < poll_budget_s:
            await asyncio.sleep(delay)
            delay = min(delay * 1.4, 6.0)
            if progress_callback:
                await progress_callback(int(time.monotonic() - started), "Searching the Meta Ad Library live...")
            status_resp = await safe_request_async(
                "GET", f"https://api.metapi.io/v1/tasks/{task_id}/status", headers=headers,
                timeout=45.0, allowed_hosts=hosts,
            )
            if status_resp.status_code == 200:
                status = (status_resp.json() or {}).get("status")
                if status == "succeeded":
                    finished = True
                    break
                if status in ("failed", "error", "timed_out", "aborted"):
                    logger.error("Metapi task failed: status=%s", status)
                    return None
        if not finished:
            logger.warning("Metapi task %s did not finish within %.0fs", task_id, poll_budget_s)
            return None

        results_resp = await safe_request_async(
            "GET", f"https://api.metapi.io/v1/tasks/{task_id}/results", headers=headers,
            timeout=45.0, allowed_hosts=hosts,
        )
        if results_resp.status_code != 200:
            logger.warning("Metapi results API returned status %s", results_resp.status_code)
            return None
        data = results_resp.json()
        if isinstance(data, dict):
            return list(data.get("data") or data.get("results") or [])
        return list(data) if isinstance(data, list) else []

    def _parse_metapi_ads(self, items: List[dict], domain: str) -> List[RawCreative]:
        creatives = []
        now = datetime.now(timezone.utc)
        brand_name = domain.split(".")[0].title()

        for item in items:
            page_name = item.get("provider_page_name") or brand_name
            
            video_hd = item.get("video_hd_url") or []
            video_sd = item.get("video_sd_url") or []
            video_previews = item.get("video_previews") or []
            orig_images = item.get("original_image_url") or []
            
            has_video = bool(video_hd or video_sd or video_previews)
            format_type = "video" if has_video else "image"
            
            bodies = item.get("bodies") or []
            body = bodies[0] if (bodies and len(bodies) > 0) else ""
            
            titles = item.get("creative_link_titles") or []
            captions = item.get("captions") or []
            
            # Extract first meaningful line from body copy as prime candidate for headline
            body_first_line = ""
            if body:
                lines = [l.strip() for l in body.splitlines() if l.strip()]
                if lines:
                    body_first_line = lines[0][:100]

            # Prioritize: 1) explicit link title, 2) ad copy first line, 3) caption/URL, 4) brand fallback
            if titles and len(titles) > 0 and titles[0].strip():
                headline = titles[0].strip()
            elif body_first_line:
                headline = body_first_line
            elif captions and len(captions) > 0 and captions[0].strip():
                headline = captions[0].strip()
            else:
                headline = None
            
            copy_variants = metapi_copy_variants(item)

            # link_url is Metapi's documented destination; query_params is a
            # legacy fallback.
            landing_url = item.get("link_url") or item.get("query_params")
            if not landing_url and captions and len(captions) > 0:
                cap = captions[0]
                landing_url = f"https://{cap}" if not cap.startswith("http") else cap
            
            cta = item.get("cta_text") or None
            
            start_date = item.get("creation_time") or item.get("delivery_start_time")
            end_date = item.get("delivery_stop_time")
            
            days_active = 1
            days_known = False
            if start_date:
                try:
                    dt_clean = start_date.replace("Z", "+00:00").split("+")[0]
                    dt_start = datetime.fromisoformat(dt_clean)
                    if dt_start.tzinfo is None:
                        dt_start = dt_start.replace(tzinfo=timezone.utc)
                    # An ad that ended stopped counting on its last day.
                    until = now
                    if end_date:
                        dt_end = datetime.fromisoformat(end_date.replace("Z", "+00:00").split("+")[0])
                        if dt_end.tzinfo is None:
                            dt_end = dt_end.replace(tzinfo=timezone.utc)
                        until = min(now, dt_end.astimezone(timezone.utc))
                    days_active = max(1, (until - dt_start.astimezone(timezone.utc)).days)
                    days_known = True
                except Exception:
                    days_active = 1

            # Pick best media URL
            media_url = None
            if video_hd and len(video_hd) > 0:
                media_url = video_hd[0]
            elif video_sd and len(video_sd) > 0:
                media_url = video_sd[0]
            elif orig_images and len(orig_images) > 0:
                media_url = orig_images[0]
            elif video_previews and len(video_previews) > 0:
                media_url = video_previews[0]

            thumbnail_url = video_previews[0] if (video_previews and len(video_previews) > 0) else (orig_images[0] if (orig_images and len(orig_images) > 0) else None)

            landing_domain = None
            if landing_url:
                try:
                    from urllib.parse import urlparse
                    netloc = urlparse(landing_url).netloc
                    if netloc:
                        landing_domain = netloc.lower().replace("www.", "")
                except Exception:
                    pass
            if not landing_domain and domain and "." in domain and " " not in domain:
                landing_domain = domain.lower().replace("www.", "")

            ad_id = _text(item.get("provider_id") or item.get("id") or item.get("ad_archive_id")) or None
            # snapshot_url is the documented field; the others are older names.
            # Live results (2026-11-08) carried none of them, so fall back to
            # the Ad Library's own link for the ad id.
            permalink = (
                item.get("snapshot_url") or item.get("ad_snapshot_url") or item.get("permalink")
                or (f"https://www.facebook.com/ads/library/?id={ad_id}" if ad_id and ad_id.isdigit() else None)
            )

            raw = RawCreative(
                    platform="meta",
                    format=format_type,
                    brand_name=page_name,
                    headline=headline,
                    body=body,
                    cta=cta,
                    landing_domain=landing_domain,
                    landing_url=landing_url,
                    first_seen=start_date,
                    last_seen=end_date,
                    days_active=days_active,
                    days_known=days_known,
                    variant_count=1,
                    impressions_est=None,
                    spend_band=None,
                    data_source="ad_library_scrape",
                    is_estimated=True,
                    media_url=media_url,
                    thumbnail_url=thumbnail_url,
                    source_ad_id=ad_id,
                    permalink=permalink,
                    fetched_at=datetime.now(timezone.utc).isoformat(),
                    provider="metapi",
                    raw={
                        "id": ad_id,
                        "permalink": permalink,
                        "copy_variants": copy_variants,
                        "countries": list(item.get("countries") or []),
                        "languages": list(item.get("languages") or []),
                        "page_id": _text(item.get("provider_page_id")) or None,
                        "metrics_observed": False,
                    },
                )
            creatives.append(raw)

        return creatives
