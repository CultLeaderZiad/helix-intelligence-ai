"""W8: Metapi request shape, advertiser search, and unfinished tasks.

Found by the Discover proof: keyword results are mostly look-alike sellers, so
a brand query resolves the brand's own advertiser page and loads its ads.
No network: safe_request_async is stubbed.
"""
from __future__ import annotations

import httpx
import pytest

from app.core.config import settings
from app.services import provider_budget, safe_fetch
from app.services.scraping import metapi_provider as mp
from app.services.scraping.metapi_provider import MetapiProvider


def _ad(page_id: str, page_name: str, body: str = "Ad copy") -> dict:
    return {
        "provider_id": 1, "provider_page_id": page_id, "provider_page_name": page_name,
        "bodies": [body], "creative_link_titles": [], "captions": [], "original_image_url": ["https://x.fbcdn.net/a.jpg"],
        "creation_time": "2026-10-01T00:00:00Z",
    }


def _provider() -> MetapiProvider:
    provider = MetapiProvider(None, "", "")
    provider.metapi_api_key = "test-key-not-real"
    return provider


@pytest.fixture(autouse=True)
def no_sleep(monkeypatch):
    async def _instant(_s):
        return None

    monkeypatch.setattr(mp.asyncio, "sleep", _instant)


def _fake_metapi(monkeypatch, results_by_payload):
    """results_by_payload(payload) -> list of ads for that task."""
    tasks, posted = {}, []

    async def fake(method, url, **kw):
        if method == "POST":
            posted.append(kw["json"])
            task_id = f"t{len(posted)}"
            tasks[task_id] = results_by_payload(kw["json"])
            return httpx.Response(202, json={"task_id": task_id, "status": "running"})
        task_id = url.split("/tasks/")[1].split("/")[0]
        if url.endswith("/status"):
            return httpx.Response(200, json={"status": "succeeded"})
        return httpx.Response(200, json={"data": tasks[task_id], "pagination": {"total": len(tasks[task_id])}})

    monkeypatch.setattr(safe_fetch, "safe_request_async", fake)
    return posted


def test_page_ids_and_ad_library_links_are_recognised():
    assert mp.page_id_from_query("15087023444") == "15087023444"
    link = "https://www.facebook.com/ads/library/?active_status=all&ad_type=all&country=ALL&view_all_page_id=15087023444"
    assert mp.page_id_from_query(link) == "15087023444"
    assert mp.page_id_from_query("nike") is None
    assert mp.page_id_from_query("https://www.facebook.com/ads/library/?q=nike") is None
    assert mp.page_id_from_query("123") is None


def test_brand_terms_and_page_matching_never_take_a_reseller():
    assert mp.brand_term("https://www.Nike.com/shoes") == "nike"
    assert mp.brand_term("nike.com") == "nike"
    assert mp.brand_term("Real Madrid") == "real madrid"
    ads = [_ad("111111", "Nike Shoes PH"), _ad("222222", "Nike"), _ad("222222", "Nike"), _ad("333333", "Sneaker Hub")]
    assert mp.pick_brand_page(ads, "nike") == ("222222", "Nike")
    assert mp.pick_brand_page([_ad("444444", "Gymshark Official")], "gymshark") == ("444444", "Gymshark Official")
    assert mp.pick_brand_page([_ad("111111", "Nike Shoes PH")], "nike") is None


@pytest.mark.asyncio
async def test_a_brand_query_loads_the_brands_own_page(monkeypatch):
    def results(payload):
        if "advertiser_id" in payload:
            return [_ad("222222", "Nike", f"Own ad {i}") for i in range(3)]
        return [_ad("111111", "Nike Shoes PH"), _ad("222222", "Nike")]

    posted = _fake_metapi(monkeypatch, results)
    reserved = []

    async def _reserve(name, org_id=None):
        reserved.append(name)
        return None

    monkeypatch.setattr(provider_budget, "reserve_provider_call", _reserve)
    provider = _provider()
    ads = await provider.search("nike.com", max_records=15)

    assert posted[0] == {"q": "nike", "country": "ALL", "count": settings.METAPI_RESOLVE_COUNT, "search_type": "keyword_exact_phrase",
                         "sort_data": {"mode": "total_impressions", "direction": "desc"}}
    assert posted[1] == {"advertiser_id": "222222", "count": 15}
    assert reserved == ["Metapi advertiser"]
    assert provider.last_mode == "advertiser" and provider.resolved_page_name == "Nike"
    assert len(ads) == 3 and {a.brand_name for a in ads} == {"Nike"}


@pytest.mark.asyncio
async def test_no_matching_page_keeps_keyword_results_with_one_task(monkeypatch):
    posted = _fake_metapi(monkeypatch, lambda payload: [_ad("111111", "Nike Shoes PH")])
    provider = _provider()
    ads = await provider.search("nike", max_records=15)
    assert len(posted) == 1 and provider.last_mode == "keyword" and len(ads) == 1


@pytest.mark.asyncio
async def test_the_daily_cap_stops_the_second_task(monkeypatch):
    posted = _fake_metapi(monkeypatch, lambda payload: [_ad("222222", "Nike")])

    async def _refuse(_name, org_id=None):
        return provider_budget.BUDGET

    monkeypatch.setattr(provider_budget, "reserve_provider_call", _refuse)
    provider = _provider()
    await provider.search("nike", max_records=15)
    assert len(posted) == 1 and provider.last_mode == "keyword"


@pytest.mark.asyncio
async def test_a_page_link_goes_straight_to_the_advertiser_search(monkeypatch):
    posted = _fake_metapi(monkeypatch, lambda payload: [_ad("222222", "Nike")])
    provider = _provider()
    await provider.search("https://www.facebook.com/ads/library/?view_all_page_id=222222", max_records=15)
    assert posted == [{"advertiser_id": "222222", "count": 15}]
    assert provider.last_mode == "advertiser" and provider.resolved_page_name == "Nike"


@pytest.mark.asyncio
async def test_an_unfinished_task_is_a_failure_and_results_are_never_requested(monkeypatch):
    calls = []

    async def fake(method, url, **kw):
        calls.append(url)
        if method == "POST":
            return httpx.Response(202, json={"task_id": "t2", "status": "running"})
        if url.endswith("/status"):
            return httpx.Response(200, json={"status": "running"})
        raise AssertionError("results requested for an unfinished task")

    monkeypatch.setattr(safe_fetch, "safe_request_async", fake)
    monkeypatch.setattr(settings, "METAPI_POLL_TIMEOUT_S", 0.05)
    provider = _provider()
    assert await provider.search("gymshark", max_records=15) == []
    assert provider.last_outcome == "failure"
    assert not any(u.endswith("/results") for u in calls)


@pytest.mark.asyncio
async def test_an_empty_exact_phrase_gets_one_looser_pass(monkeypatch):
    def results(payload):
        return [_ad("333333", "Acme Dev Studio", "acme develop apps")] if payload.get("search_type") == "keyword_unordered" else []

    posted = _fake_metapi(monkeypatch, results)
    provider = _provider()
    ads = await provider.search("acme develop", max_records=15)
    assert [p["search_type"] for p in posted] == ["keyword_exact_phrase", "keyword_unordered"]
    assert len(ads) == 1 and provider.last_mode == "keyword"


@pytest.mark.asyncio
async def test_nothing_at_all_stops_after_the_looser_pass(monkeypatch):
    posted = _fake_metapi(monkeypatch, lambda payload: [])
    provider = _provider()
    assert await provider.search("zzzzqqq", max_records=15) == []
    assert len(posted) == 2 and provider.last_outcome == "empty"


def test_domain_term_reads_web_addresses_only():
    assert mp.domain_term("https://www.Acme.example/shop?x=1") == "acme.example"
    assert mp.domain_term("acme.example") == "acme.example"
    assert mp.domain_term("acme develop") is None and mp.domain_term("nike") is None


@pytest.mark.asyncio
async def test_the_looser_pass_searches_the_address_and_includes_ended_ads(monkeypatch):
    posted = _fake_metapi(monkeypatch, lambda payload: [])
    await _provider().search("https://softcodedevelop.com/", max_records=15)
    assert posted[0]["q"] == "softcodedevelop" and "active_status" not in posted[0]
    assert posted[1]["q"] == "softcodedevelop.com" and posted[1]["active_status"] == "all"
    assert posted[1]["search_type"] == "keyword_unordered"


@pytest.mark.asyncio
async def test_an_explicit_status_choice_is_kept_in_the_looser_pass(monkeypatch):
    posted = _fake_metapi(monkeypatch, lambda payload: [])
    await _provider().search("zzzz", max_records=15, filters={"active_status": "active"})
    assert posted[1]["active_status"] == "active"


def test_social_links_are_searched_by_account_name_not_by_the_network():
    for text, expected in [
        ("https://www.facebook.com/nike", "nike"), ("facebook.com/nike/", "nike"), ("https://m.facebook.com/Nike?ref=x", "nike"),
        ("https://www.instagram.com/@nike/", "nike"), ("https://www.tiktok.com/@nike", "nike"),
        ("https://www.linkedin.com/company/nike", "nike"), ("@nike", "nike"),
        ("https://www.facebook.com/ads/library/?active_status=all&q=gym%20shoes&country=ALL", "gym shoes"),
    ]:
        assert mp.brand_term(text) == expected, text
    assert mp.domain_term("https://www.facebook.com/nike") is None
    assert mp.social_term("https://www.whop.com/") is None and mp.social_term("nike") is None


def test_facebook_page_links_with_an_id_go_straight_to_the_advertiser():
    assert mp.page_id_from_query("https://www.facebook.com/profile.php?id=1234") is None  # too short to be a page id
    assert mp.page_id_from_query("https://www.facebook.com/profile.php?id=100064367211999") == "100064367211999"
    assert mp.page_id_from_query("https://www.facebook.com/pages/Nike/15087023444") == "15087023444"
    assert mp.page_id_from_query("https://www.facebook.com/nike") is None


@pytest.mark.asyncio
async def test_a_profile_link_searches_its_account_name(monkeypatch):
    posted = _fake_metapi(monkeypatch, lambda payload: [_ad("111111", "Nike Shoes PH")])
    await _provider().search("https://www.facebook.com/nike", max_records=15)
    assert posted[0]["q"] == "nike"


@pytest.mark.asyncio
async def test_any_kind_of_text_reaches_the_provider_and_gets_a_wider_pass_when_empty(monkeypatch):
    for text in ["عطور رجالي", "best running shoes for flat feet", "Acme & Sons Ltd.", "acme.co.uk/shop", "zzzzqqqq"]:
        posted = _fake_metapi(monkeypatch, lambda payload: [])
        ads = await _provider().search(text, max_records=15)
        assert ads == [] and len(posted) == 2, text  # exact phrase, then the wider pass; never an exception
        assert posted[0]["q"] and posted[1]["q"], text


@pytest.mark.asyncio
async def test_an_arabic_brand_name_is_also_searched_in_english(monkeypatch):
    from app.services import query_translator

    async def talabat(_query, org_id=None):
        return "Talabat"

    monkeypatch.setattr(query_translator, "english_form", talabat)

    def results(payload):
        if "advertiser_id" in payload:
            return [_ad("555555", "Talabat", "Own ad")]
        if payload["q"] == "Talabat":
            return [{**_ad("555555", "Talabat"), "provider_id": 2}]
        return [_ad("111111", "متجر الورد", "نستقبل طلبات العيد")]

    posted = _fake_metapi(monkeypatch, results)
    provider = _provider()
    provider.resolve_count = 30
    ads = await provider.search("طلبات", max_records=15)
    assert [p.get("q") or p["advertiser_id"] for p in posted] == ["طلبات", "Talabat", "555555", "555555"]
    assert provider.last_mode == "advertiser" and provider.also_searched == "Talabat" and len(ads) == 1


def _parallel_searches(monkeypatch, english_page, arabic_page, english_waits_for=None):
    """Both searches need the other to have started before either can finish."""
    import asyncio
    from app.services import query_translator

    async def talabat(_query, org_id=None):
        return "Talabat"

    monkeypatch.setattr(query_translator, "english_form", talabat)
    started, both, release = [], asyncio.Event(), asyncio.Event()

    async def run_task(self, payload, progress_callback=None):
        if "advertiser_id" in payload:
            return [_ad(payload["advertiser_id"], "Talabat", "Own ad")]
        started.append(payload["q"])
        if len(started) == 2:
            both.set()
        await asyncio.wait_for(both.wait(), 2)
        if payload["q"] == "Talabat":
            if english_waits_for == "release":
                await release.wait()
            return english_page
        return arabic_page

    monkeypatch.setattr(MetapiProvider, "_run_task", run_task)
    provider = _provider()
    provider.resolve_count = 30
    return provider, started, release


@pytest.mark.asyncio
async def test_the_arabic_and_english_searches_run_at_the_same_time(monkeypatch):
    provider, started, _ = _parallel_searches(
        monkeypatch, [{**_ad("555555", "Talabat"), "provider_id": 2}], [_ad("111111", "متجر الورد")])
    ads = await provider.search("طلبات", max_records=15)
    assert sorted(started) == sorted(["طلبات", "Talabat"])
    assert provider.resolved_page_id == "555555" and ads


@pytest.mark.asyncio
async def test_a_brand_found_in_arabic_does_not_wait_for_english(monkeypatch):
    import asyncio

    provider, _, release = _parallel_searches(monkeypatch, [], [_ad("555555", "طلبات")], english_waits_for="release")
    ads = await asyncio.wait_for(provider.search("طلبات", max_records=15), 5)
    assert provider.resolved_page_id == "555555" and provider.also_searched is None and ads
    assert mp._english_tasks  # still finishing, so its records are counted
    release.set()
    await asyncio.gather(*mp._english_tasks)


@pytest.mark.asyncio
async def test_unrelated_english_ads_never_hide_the_brands_arabic_page(monkeypatch):
    from app.services import query_translator

    async def talabat(_query, org_id=None):
        return "Talabat"

    monkeypatch.setattr(query_translator, "english_form", talabat)

    def results(payload):
        if "advertiser_id" in payload:
            return [_ad("555555", "طلبات", "Own ad")]
        if payload["search_type"] == "keyword_unordered":
            return [_ad("555555", "طلبات")]
        return [] if payload["q"] == "طلبات" else [_ad("111111", "Pizza Place", "Order on Talabat")]

    _fake_metapi(monkeypatch, results)
    provider = _provider()
    provider.resolve_count = 30
    await provider.search("طلبات", max_records=15)
    assert provider.last_mode == "advertiser" and provider.resolved_page_id == "555555"


@pytest.mark.asyncio
async def test_a_failed_english_search_keeps_the_arabic_results(monkeypatch):
    from app.services import query_translator

    async def broken(_query, org_id=None):
        raise RuntimeError("down")

    monkeypatch.setattr(query_translator, "english_form", broken)
    _fake_metapi(monkeypatch, lambda payload: [_ad("111111", "متجر الورد", "طلبات العيد")])
    provider = _provider()
    provider.resolve_count = 30
    assert await provider.search("طلبات", max_records=15)


@pytest.mark.asyncio
async def test_english_form_is_none_unless_a_real_latin_answer_came_back(monkeypatch):
    from types import SimpleNamespace
    from app.services import query_translator as qt

    answers = {}

    async def fake(query, _target, org_id=None):
        return SimpleNamespace(text=answers.get(query, query))

    monkeypatch.setattr(qt, "translate_search_query_result", fake)
    answers["نون"] = "Noon"
    assert await qt.english_form("نون") == "Noon"
    assert await qt.english_form("طلبات") is None  # translation failed: the original came back
    assert await qt.english_form("nike") is None


@pytest.mark.asyncio
async def test_an_arabic_name_with_no_ads_stops_after_three_passes(monkeypatch):
    from app.services import query_translator

    async def noon(_query, org_id=None):
        return "Noon"

    monkeypatch.setattr(query_translator, "english_form", noon)
    posted = _fake_metapi(monkeypatch, lambda payload: [])
    provider = _provider()
    provider.resolve_count = 30
    assert await provider.search("نون", max_records=15) == []
    # The English pass runs beside the Arabic ones, so only which passes ran matters.
    assert sorted((p["q"], p["search_type"]) for p in posted) == sorted([
        ("نون", "keyword_exact_phrase"), ("نون", "keyword_unordered"), ("Noon", "keyword_exact_phrase")])
    assert provider.also_searched is None


@pytest.mark.asyncio
async def test_the_translation_asks_a_model_the_account_can_use(monkeypatch):
    from types import SimpleNamespace
    from app.services import provider_budget, query_translator as qt
    from app.services.ai import call_policy
    from app.services.ai.groq_provider import DEFAULT_MODELS
    import inspect

    asked = {}
    accepted = inspect.signature(call_policy.complete_chat)

    async def fake_chat(**kwargs):
        accepted.bind(**kwargs)
        asked.update(kwargs)
        return SimpleNamespace(text='"Talabat"', model=kwargs["model"])

    async def allowed(*_a, **_k):
        return None

    monkeypatch.setattr(qt, "env_secret", lambda *_a, **_k: "stub")
    monkeypatch.setattr(provider_budget, "reserve_provider_call", allowed)
    monkeypatch.setattr(call_policy, "complete_chat", fake_chat)
    assert await qt.english_form("طلبات") == "Talabat"
    assert asked["model"] != "llama-3.1-8b-instant" and set(DEFAULT_MODELS) <= {asked["model"], *asked["fallback_models"]}


@pytest.mark.asyncio
async def test_a_discover_search_asks_for_long_running_ads_first(monkeypatch):
    def results(payload):
        if "start_date" in payload:
            return [{**_ad("222222", "Nike", f"Old {i}"), "provider_id": f"old{i}"} for i in range(4)]
        return [{**_ad("222222", "Nike", "Old 0"), "provider_id": "old0"},
                {**_ad("222222", "Nike", "Fresh"), "provider_id": "fresh"}]

    posted = _fake_metapi(monkeypatch, results)
    provider = _provider()
    provider.resolve_count = 30
    ads = await provider.search("222222", max_records=15)

    assert [p["count"] for p in posted] == [10, 11]  # 4 found, so 11 are left of 15
    assert posted[0]["active_status"] == "active" and posted[0]["start_date"]["max"]
    assert all(p["sort_data"] == mp.MOST_SEEN_FIRST for p in posted)
    assert len(ads) == 5  # the ad in both reads is kept once


@pytest.mark.asyncio
async def test_a_chosen_date_or_status_is_not_overridden(monkeypatch):
    posted = _fake_metapi(monkeypatch, lambda payload: [_ad("222222", "Nike")])
    provider = _provider()
    provider.resolve_count = 30
    await provider.search("222222", max_records=15, filters={"active_status": "inactive"})
    assert len(posted) == 1 and posted[0]["active_status"] == "inactive" and posted[0]["count"] == 15


def test_an_ended_ad_counts_only_the_days_it_ran():
    item = {**_ad("222222", "Nike"), "creation_time": "2024-01-01T08:00:00.000Z", "delivery_stop_time": "2024-01-21T08:00:00.000Z"}
    assert _provider()._parse_metapi_ads([item], "nike")[0].days_active == 20


@pytest.mark.parametrize("page, names, found", [
    ("noon Egypt", ["نون", "Noon"], True), ("Noon نون", ["نون", "Noon"], True), ("نون السعودية", ["نون"], True),
    ("Vodafone Saudi Arabia", ["vodafone"], True), ("نون للطاقة المتجددة - العراق", ["نون"], False),
    ("Noon Deals", ["noon"], False), ("Nike Shoes PH", ["nike"], False), ("Egypt", ["noon"], False),
])
def test_a_brands_local_page_is_recognised(page, names, found):
    match = mp.pick_regional_page([{"provider_page_id": "222222", "provider_page_name": page}], names)
    assert match == (("222222", page) if found else None)
