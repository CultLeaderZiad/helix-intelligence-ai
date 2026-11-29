"""Company check: who is this company, and is its own site ready to be found?

Input is whatever the user typed into Discover: a name, a website, or a profile link. What we can read:
- a website: its home page, robots.txt, sitemap and llms.txt, all public and fetched through the SSRF guard;
- a profile link or handle (X, Instagram, Facebook...): the account name only. Those pages cannot be read from a
  server, so we say so and ask for the website instead of guessing one.
Nothing is scored out of thin air: every line is a fact about a file or tag that is there or is not, with the fix.
Links to the other ad libraries are plain links the user opens; we fetch nothing from them.
"""
from __future__ import annotations

import asyncio
import datetime
import json
import re
import time
from typing import Any, Dict, List, Optional
from urllib.parse import quote, urlparse

from app.services.competitor_snapshot import parse_home, top_domain
from app.services.safe_fetch import UnsafeFetch, safe_http_get_async

CACHE_TTL_S = 7 * 24 * 3600
CACHE_MAX = 300
MAX_BYTES = 3_000_000   # real home pages are often 0.6 to 1.5 MB
PARSE_CHARS = 500_000    # only the start of the page is read for tags
SMALL_BYTES = 200_000
AI_CRAWLERS = ("GPTBot", "ClaudeBot", "PerplexityBot", "Google-Extended", "CCBot")
_cache: Dict[str, Any] = {}


def _check(key: str, ok: Optional[bool], detail: str, fix: str = "") -> Dict[str, Any]:
    """One checklist line. ok None = could not be determined."""
    return {"key": key, "status": "unknown" if ok is None else ("ok" if ok else "missing"), "detail": detail, "fix": "" if ok else fix}


def parse_signals(html: str) -> Dict[str, Any]:
    """Tags on the home page that search engines and AI assistants read. Pure function."""
    def tag(pattern: str) -> Optional[str]:
        m = re.search(pattern, html, re.I | re.S)
        return " ".join(m.group(1).split()) if m else None

    title = tag(r"<title[^>]*>(.*?)</title>")
    description = tag(r'<meta[^>]+name=["\']description["\'][^>]*content=["\']([^"\']*)["\']') or tag(
        r'<meta[^>]+content=["\']([^"\']*)["\'][^>]*name=["\']description["\']')
    types: List[str] = []
    for block in re.findall(r'<script[^>]+type=["\']application/ld\+json["\'][^>]*>(.*?)</script>', html, re.I | re.S):
        try:
            data = json.loads(block)
        except ValueError:
            continue
        for node in (data if isinstance(data, list) else [data]):
            if isinstance(node, dict):
                for t in ([node.get("@type")] if not isinstance(node.get("@type"), list) else node["@type"]):
                    if isinstance(t, str) and t not in types:
                        types.append(t)
                for sub in node.get("@graph") or []:
                    if isinstance(sub, dict) and isinstance(sub.get("@type"), str) and sub["@type"] not in types:
                        types.append(sub["@type"])
    return {
        "title": title, "description": description,
        "h1_count": len(re.findall(r"<h1[\s>]", html, re.I)),
        "canonical": bool(re.search(r'<link[^>]+rel=["\']canonical["\']', html, re.I)),
        "og_title": bool(re.search(r'property=["\']og:title["\']', html, re.I)),
        "og_image": bool(re.search(r'property=["\']og:image["\']', html, re.I)),
        "viewport": bool(re.search(r'<meta[^>]+name=["\']viewport["\']', html, re.I)),
        "lang": tag(r"<html[^>]+lang=[\"']([^\"']+)[\"']"),
        "hreflang": len(re.findall(r'<link[^>]+hreflang=', html, re.I)),
        "jsonld_types": types[:12],
    }


def parse_robots(text: str) -> Dict[str, Any]:
    """Sitemaps listed and which AI crawlers are told to stay out ("Disallow: /"). Pure function."""
    sitemaps: List[str] = []
    blocked: set = set()
    state = {"all": False}
    agents: List[str] = []
    state_rules = {"seen": False, "root": False}

    def flush() -> None:
        if state_rules["root"]:
            for agent in agents:
                if agent == "*":
                    state["all"] = True
                for bot in AI_CRAWLERS:
                    if agent.lower() == bot.lower():
                        blocked.add(bot)

    for raw in (text or "").splitlines():
        line = raw.split("#", 1)[0].strip()
        if not line or ":" not in line:
            continue
        field, _, value = line.partition(":")
        field, value = field.strip().lower(), value.strip()
        if field == "sitemap" and value:
            sitemaps.append(value[:200])
        elif field == "user-agent":
            if state_rules["seen"]:  # rules were already read for the previous group
                flush()
                agents.clear()
                state_rules.update(seen=False, root=False)
            agents.append(value)
        elif field in ("disallow", "allow"):
            state_rules["seen"] = True
            if field == "disallow" and value == "/":
                state_rules["root"] = True
    flush()
    return {"sitemaps": sitemaps[:5], "ai_blocked": sorted(blocked), "blocks_everyone": state["all"]}


def checklist(domain: str, home_ok: bool, signals: Dict[str, Any], robots: Optional[Dict[str, Any]],
              has_llms: Optional[bool], has_sitemap: Optional[bool]) -> Dict[str, List[Dict[str, Any]]]:
    """SEO and GEO lines for the panel. Each line says what was found and what to do if it is missing."""
    if not home_ok:
        return {"seo": [], "geo": []}
    title, desc = signals.get("title") or "", signals.get("description") or ""
    seo = [
        _check("https", True, "The site loads over HTTPS."),
        _check("title", 15 <= len(title) <= 65, f"Title: {len(title)} characters." if title else "No title found.",
               "Write a title of 15 to 65 characters that names the company and what it sells."),
        _check("description", 70 <= len(desc) <= 170, f"Meta description: {len(desc)} characters." if desc else "No meta description found.",
               "Add a 70 to 170 character description that says what the company does and for whom."),
        _check("h1", signals.get("h1_count") == 1, f"{signals.get('h1_count', 0)} H1 headings on the home page.",
               "Use exactly one H1 that states the main promise."),
        _check("canonical", bool(signals.get("canonical")), "Canonical link present." if signals.get("canonical") else "No canonical link.",
               "Add a canonical link so duplicate URLs do not split ranking."),
        _check("mobile", bool(signals.get("viewport")), "Mobile viewport set." if signals.get("viewport") else "No mobile viewport tag.",
               "Add a viewport meta tag; most ad traffic arrives on phones."),
        _check("sharing", bool(signals.get("og_title") and signals.get("og_image")), "Open Graph title and image present." if signals.get("og_title") and signals.get("og_image") else "Open Graph tags incomplete.",
               "Add og:title and og:image so links look right in social posts and ads."),
        _check("sitemap", has_sitemap, "A sitemap was found." if has_sitemap else ("No sitemap found." if has_sitemap is False else "Sitemap not checked."),
               "Publish /sitemap.xml and list it in robots.txt."),
    ]
    blocked = (robots or {}).get("ai_blocked") or []
    types = signals.get("jsonld_types") or []
    geo = [
        _check("entity", bool(title and desc), "Name and description are stated in plain text." if title and desc else "The site does not state what it is in its title and description.",
               "AI assistants quote the page's own words: say what the company is in the first sentence."),
        _check("structured", bool(types), "Structured data: " + ", ".join(types) if types else "No structured data (JSON-LD).",
               "Add JSON-LD (Organization, Product, FAQPage) so assistants can read facts without guessing."),
        _check("llms", has_llms, "An llms.txt file is published." if has_llms else ("No llms.txt file." if has_llms is False else "llms.txt not checked."),
               "Publish /llms.txt: a short plain-text summary of the company and its key pages for AI assistants."),
        _check("ai_crawlers", None if robots is None else not blocked and not (robots or {}).get("blocks_everyone"),
               ("robots.txt blocks: " + ", ".join(blocked)) if blocked else ("robots.txt blocks all crawlers." if (robots or {}).get("blocks_everyone") else "No AI crawler is blocked in robots.txt." if robots is not None else "robots.txt not found."),
               "Allow AI crawlers (GPTBot, ClaudeBot, PerplexityBot, Google-Extended) if you want to be cited."),
        _check("faq", "FAQPage" in types, "FAQ markup present." if "FAQPage" in types else "No FAQ markup.",
               "Answer the questions buyers ask, in a FAQ with FAQPage markup; assistants reuse these answers."),
    ]
    return {"seo": seo, "geo": geo}


def other_libraries(domain: Optional[str], name: Optional[str]) -> List[Dict[str, str]]:
    """Plain links to other public ad libraries. Helix reads nothing from them."""
    term = quote(name or (domain or ""))
    links = []
    if domain:
        links.append({"key": "google", "label": "Google Ads Transparency", "url": f"https://adstransparency.google.com/?region=anywhere&domain={quote(domain)}"})
    if term:
        links.append({"key": "tiktok", "label": "TikTok Creative Center", "url": f"https://ads.tiktok.com/business/creativecenter/inspiration/topads/pc/en?keyword={term}"})
        links.append({"key": "linkedin", "label": "LinkedIn Ad Library", "url": f"https://www.linkedin.com/ad-library/search?keyword={term}"})
        links.append({"key": "meta", "label": "Meta Ad Library", "url": f"https://www.facebook.com/ads/library/?active_status=all&ad_type=all&country=ALL&search_type=keyword_unordered&q={term}"})
    return links


async def _get(url: str, max_bytes: int) -> Optional[str]:
    try:
        resp = await safe_http_get_async(url, timeout=12.0 if max_bytes >= MAX_BYTES else 6.0, max_redirects=3, max_bytes=max_bytes,
                                         headers={"User-Agent": "HelixBot/1.0 (+public files, a few requests)", "Accept": "*/*"})
    except (UnsafeFetch, OSError, ValueError, Exception):
        return None
    if resp.status_code != 200:
        return None
    return resp.content[:max_bytes].decode(resp.encoding or "utf-8", errors="replace")[:PARSE_CHARS]


_PLATFORM_DOMAINS = ("facebook.com", "fb.com", "fb.me", "m.me", "messenger.com", "instagram.com", "whatsapp.com", "wa.me",
                     "linktr.ee", "tiktok.com", "youtube.com", "youtu.be", "play.google.com", "apps.apple.com", "bit.ly")


def is_platform_domain(domain: str) -> bool:
    """Links ads use that go to a messaging app or store, not to the advertiser's own site."""
    d = (domain or "").lower()
    return any(d == p or d.endswith("." + p) for p in _PLATFORM_DOMAINS)


def pick_site_hint(kind: str, name: Optional[str], domains: List[str]) -> Optional[str]:
    """The company site to check when the user typed only a name: an ad landing domain whose own name contains it.

    Never for an account link, and never a domain that merely appeared in unrelated ads, so another company's
    site is not shown as this one's."""
    token = re.sub(r"[^a-z0-9]", "", (name or "").lower())
    if kind != "name" or len(token) < 3:
        return None
    for domain in domains:
        d = (domain or "").lower()
        if d and not is_platform_domain(d) and token in re.sub(r"[^a-z0-9]", "", d):
            return d
    return None


def classify(query: str) -> Dict[str, Optional[str]]:
    """What the user typed: a website, a profile link or handle, or a plain name."""
    from app.services.scraping.metapi_provider import domain_term, social_term

    q = (query or "").strip()
    handle = social_term(q) or (q.lstrip("@").lower() if q.startswith("@") else None)
    if handle:
        return {"kind": "profile", "domain": None, "name": handle}
    domain = domain_term(q)
    if domain:
        return {"kind": "website", "domain": domain, "name": domain.split(".")[0]}
    return {"kind": "name", "domain": None, "name": " ".join(q.split())[:80] or None}


async def check(query: str, domain_hint: Optional[str] = None, user_id: Optional[str] = None, unlimited: bool = False) -> Dict[str, Any]:
    """The full company check for one query. ``domain_hint`` is the site the user's own ads point to, when known."""
    info = classify(query)
    domain = info["domain"] or (top_domain([domain_hint]) if domain_hint else None)
    out: Dict[str, Any] = {"query": query, "kind": info["kind"], "name": info["name"], "domain": domain,
                           "links": other_libraries(domain, info["name"]), "cached": False}
    if not domain:
        out["status"] = "needs_website"
        out["message"] = ("This is an account link, and account pages cannot be read from here. Paste the company's website to check its site, SEO and AI readiness."
                          if info["kind"] == "profile" else
                          "Paste the company's website to check its site, SEO and AI readiness.")
        return out
    hit = _cache.get(domain)
    if hit and time.monotonic() - hit["at"] < CACHE_TTL_S:
        return {**out, **hit["data"], "cached": True}
    if user_id and not unlimited:
        from app.services.competitor_snapshot import _check_allowance

        _check_allowance(user_id)  # cached answers are free; a live fetch costs one of the day's lookups
    base = f"https://{domain}"
    home, robots_txt, llms, sitemap = await asyncio.gather(
        _get(base + "/", MAX_BYTES), _get(base + "/robots.txt", SMALL_BYTES), _get(base + "/llms.txt", SMALL_BYTES), _get(base + "/sitemap.xml", SMALL_BYTES))
    if home is None:
        out["status"] = "unreachable"
        out["message"] = "The site could not be read (it may block automated visits or be offline)."
        return out
    page = parse_home(home, base + "/")
    signals = parse_signals(home)
    robots = parse_robots(robots_txt) if robots_txt is not None else None
    has_sitemap = True if (sitemap and "<urlset" in sitemap or sitemap and "<sitemapindex" in sitemap) else (True if robots and robots["sitemaps"] else False)
    has_llms = bool(llms and llms.strip() and "<html" not in llms[:200].lower())
    data = {
        "status": "ok", "url": base + "/", "title": page["title"], "description": page["description"], "site_name": page["site_name"],
        "social": page["social"], "pages": page["pages"], "language": signals.get("lang"),
        **checklist(domain, True, signals, robots, has_llms, has_sitemap),
        "fetched_at": datetime.datetime.now(datetime.timezone.utc).isoformat(),
    }
    if len(_cache) >= CACHE_MAX:
        _cache.pop(next(iter(_cache)))
    _cache[domain] = {"at": time.monotonic(), "data": data}
    return {**out, **data}
