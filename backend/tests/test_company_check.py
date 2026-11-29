"""Company check: parsing and the checklist, with no network and no database."""
import asyncio

import pytest

from app.services import company_check as cc

HOME = """<html lang="en"><head><title>Acme Shoes: running shoes for flat feet</title>
<meta name="description" content="Acme makes running shoes for flat feet. Free returns for 60 days and sizes from 36 to 49.">
<link rel="canonical" href="https://acme.com/"><meta name="viewport" content="width=device-width">
<meta property="og:title" content="Acme"><meta property="og:image" content="/a.png">
<script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"Organization"},{"@type":"FAQPage"}]}</script>
</head><body><h1>Shoes for flat feet</h1><a href="https://instagram.com/acme">ig</a></body></html>"""

ROBOTS = """User-agent: GPTBot
Disallow: /

User-agent: *
Allow: /

Sitemap: https://acme.com/sitemap.xml
"""


def test_classify_tells_websites_profiles_and_names_apart():
    assert cc.classify("https://www.acme.com/shop")["kind"] == "website"
    assert cc.classify("https://x.com/treg_ai") == {"kind": "profile", "domain": None, "name": "treg_ai"}
    assert cc.classify("@nike")["kind"] == "profile"
    assert cc.classify("Acme Shoes") == {"kind": "name", "domain": None, "name": "Acme Shoes"}


def test_signals_and_robots_are_read_exactly():
    sig = cc.parse_signals(HOME)
    assert sig["h1_count"] == 1 and sig["canonical"] and sig["viewport"] and sig["og_image"] and sig["lang"] == "en"
    assert sig["jsonld_types"] == ["Organization", "FAQPage"]
    robots = cc.parse_robots(ROBOTS)
    assert robots["ai_blocked"] == ["GPTBot"] and robots["blocks_everyone"] is False and robots["sitemaps"] == ["https://acme.com/sitemap.xml"]
    assert cc.parse_robots("User-agent: *\nDisallow: /\n")["blocks_everyone"] is True
    assert cc.parse_robots("User-agent: *\nDisallow: /admin\n")["blocks_everyone"] is False


def test_checklist_names_what_is_missing_and_how_to_fix_it():
    sig = cc.parse_signals(HOME)
    lists = cc.checklist("acme.com", True, sig, cc.parse_robots(ROBOTS), False, True)
    by = {c["key"]: c for c in lists["seo"] + lists["geo"]}
    assert by["title"]["status"] == "ok" and by["h1"]["status"] == "ok" and by["structured"]["status"] == "ok" and by["faq"]["status"] == "ok"
    assert by["llms"]["status"] == "missing" and "llms.txt" in by["llms"]["fix"]
    assert by["ai_crawlers"]["status"] == "missing" and "GPTBot" in by["ai_crawlers"]["detail"]


def test_an_account_link_asks_for_the_website_instead_of_guessing():
    out = asyncio.run(cc.check("https://x.com/treg_ai"))
    assert out["status"] == "needs_website" and out["domain"] is None and "cannot be read" in out["message"]
    assert any(link["key"] == "tiktok" for link in out["links"])  # the manual links are still offered


def test_the_other_ad_libraries_are_plain_links():
    keys = {link["key"]: link["url"] for link in cc.other_libraries("acme.com", "acme")}
    assert keys["google"].startswith("https://adstransparency.google.com/") and "acme.com" in keys["google"]
    assert all(url.startswith("https://") for url in keys.values())


@pytest.mark.asyncio
async def test_a_site_check_uses_only_the_four_public_files(monkeypatch):
    seen = []

    async def fake_get(url, max_bytes):
        seen.append(url)
        return {"https://acme.com/": HOME, "https://acme.com/robots.txt": ROBOTS, "https://acme.com/sitemap.xml": "<urlset></urlset>"}.get(url)

    monkeypatch.setattr(cc, "_get", fake_get)
    cc._cache.clear()
    out = await cc.check("https://acme.com")
    assert out["status"] == "ok" and out["title"].startswith("Acme") and out["social"].get("Instagram")
    assert sorted(seen) == sorted(["https://acme.com/", "https://acme.com/robots.txt", "https://acme.com/llms.txt", "https://acme.com/sitemap.xml"])
    again = await cc.check("https://acme.com")
    assert again["cached"] is True and len(seen) == 4


def test_messaging_and_store_links_are_not_a_company_site():
    for d in ("api.whatsapp.com", "wa.me", "m.facebook.com", "linktr.ee", "play.google.com"):
        assert cc.is_platform_domain(d), d
    assert not cc.is_platform_domain("odoo.stream.sa") and not cc.is_platform_domain("acme.com")


def test_a_site_hint_must_carry_the_company_name_and_never_follows_an_account_link():
    assert cc.pick_site_hint("name", "odoo", ["api.whatsapp.com", "fikra3.odoo.com"]) == "fikra3.odoo.com"
    assert cc.pick_site_hint("name", "acme shoes", ["acmeshoes.com"]) == "acmeshoes.com"
    assert cc.pick_site_hint("name", "treg", ["ainowhow.beehiiv.com", "amazon.com"]) is None  # unrelated ads' sites
    assert cc.pick_site_hint("profile", "treg_ai", ["treg.to"]) is None
    assert cc.pick_site_hint("name", "ab", ["abc.com"]) is None
