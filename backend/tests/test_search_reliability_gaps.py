"""No repeated empty search, the site's own Facebook page, the page picker, and health signals. Stubs only."""
import httpx
import pytest

from app.models.scrape_job import ScrapeJob
from app.services import competitor_snapshot, provider_budget, safe_fetch
from app.services.discover_service import _job_response, _with_page_candidates
from app.services.scraping import metapi_provider as mp


def _ad(i, page_id, name):
    return {"provider_id": i, "provider_page_id": page_id, "provider_page_name": name, "bodies": [f"text {i}"]}


@pytest.fixture
def run(monkeypatch):
    """run(query, answer, site) -> (provider, posted payloads, settled counts)."""
    async def go(query, answer, site=None, resolve_count=30):
        posted, settled = [], []

        async def reserve(*_a, **_k):
            return True

        async def allow(*_a, **_k):
            return None

        async def settle(_p, reserved, returned, org_id=None):
            settled.append((reserved, returned))

        async def identity(_domain):
            return site or {}

        async def sleep(_s):
            return None

        async def fake(method, url, **kw):
            if method == "POST":
                posted.append(kw["json"])
                return httpx.Response(202, json={"task_id": "t"})
            if url.endswith("/status"):
                return httpx.Response(200, json={"status": "succeeded"})
            return httpx.Response(200, json={"data": answer(posted[-1])})

        monkeypatch.setattr(provider_budget, "reserve_provider_records", reserve)
        monkeypatch.setattr(provider_budget, "reserve_provider_call", allow)
        monkeypatch.setattr(provider_budget, "settle_provider_records", settle)
        monkeypatch.setattr(competitor_snapshot, "site_identity", identity)
        monkeypatch.setattr(mp.asyncio, "sleep", sleep)
        monkeypatch.setattr(safe_fetch, "safe_request_async", fake)
        monkeypatch.setattr(mp, "last_task", None)
        provider = mp.MetapiProvider(None, "", "")
        provider.metapi_api_key = "test-key-not-real"
        provider.resolve_count = resolve_count
        await provider.search(query, max_records=15)
        return provider, posted, settled
    return go


@pytest.mark.asyncio
async def test_a_brand_without_ads_is_searched_twice_not_three_times(run):
    provider, posted, settled = await run("cyreax", lambda _p: [])
    assert len(posted) == 2 and posted[-1]["active_status"] == "all"
    assert provider.last_outcome == "empty" and provider.page_candidates == []
    assert settled == [(30, 0), (30, 0)]


@pytest.mark.asyncio
async def test_a_website_goes_straight_to_the_page_it_links_to(run):
    provider, posted, _ = await run(
        "acme.example", lambda p: [_ad(1, "123456789", "Acme Kitchens")],
        {"facebook": "https://www.facebook.com/profile.php?id=123456789"})
    assert [p.get("advertiser_id") for p in posted] == ["123456789"] * 2  # long-running ads, then the most seen
    assert provider.last_mode == "advertiser" and provider.resolved_page_name == "Acme Kitchens"


@pytest.mark.asyncio
@pytest.mark.parametrize("site", [
    {"facebook": "https://facebook.com/acmekitchens"}, {"site_name": "Acme Kitchens"},
    {"facebook": "https://facebook.com/profile.php?id=61595813917573", "site_name": "Acme Kitchens"},
])
async def test_the_sites_own_name_finds_a_page_named_differently_from_the_address(run, site):
    provider, posted, _ = await run("acme.example", lambda p: [_ad(1, "123456789", "Acme Kitchens")], site)
    assert "q" in posted[0], "a profile id is not an Ad Library page id"
    assert provider.resolved_page_id == "123456789"


@pytest.mark.asyncio
async def test_monitors_do_not_read_the_website(run):
    _, posted, _ = await run("acme.example", lambda p: [_ad(1, "123456789", "Acme Kitchens")],
                             {"facebook": "https://facebook.com/profile.php?id=123456789"}, resolve_count=None)
    assert "advertiser_id" not in posted[0]


@pytest.mark.asyncio
async def test_pages_to_pick_from_put_the_brands_name_first(run):
    ads = [_ad(1, "111111", "Fan Shop"), _ad(2, "111111", "Fan Shop"), _ad(3, "222222", "Real Madrid World")]
    provider, _, _ = await run("real madrid", lambda _p: ads)
    assert [(p["name"], p["ads"]) for p in provider.page_candidates] == [("Real Madrid World", 1), ("Fan Shop", 2)]


def test_candidates_are_returned_apart_from_the_profile():
    pages = [{"page_id": "222222", "name": "Real Madrid World", "ads": 1}]
    job = _job_response(ScrapeJob(id="j", query="q", entity_profile=_with_page_candidates(None, pages)))
    assert job.page_candidates == pages and job.entity_profile is None
    job = _job_response(ScrapeJob(id="j", query="q", entity_profile=_with_page_candidates({"a": 1}, pages)))
    assert job.page_candidates == pages and job.entity_profile == {"a": 1}
    assert _job_response(ScrapeJob(id="j", query="q")).page_candidates == []


@pytest.mark.asyncio
async def test_an_unreadable_site_never_breaks_a_search(monkeypatch):
    async def boom(*_a, **_k):
        raise OSError("down")

    monkeypatch.setattr(competitor_snapshot, "safe_http_get_async", boom)
    assert await competitor_snapshot.site_identity("down.example") == {}


def test_health_reports_the_last_search(monkeypatch):
    from app.api.routers import health

    monkeypatch.setattr(health, "env_secret", lambda *_a, **_k: "key")
    for last, expected in ((None, "unknown"), ((1.0, True), "ok"), ((1.0, False), "failing")):
        monkeypatch.setattr(mp, "last_task", last)
        assert health._search_status() == expected
    monkeypatch.setattr(health, "env_secret", lambda *_a, **_k: None)
    assert health._search_status() == "failing"


class _FakeSession:
    """Records what would be written; no database is touched."""

    def __init__(self, writes):
        self.writes = writes

    async def __aenter__(self):
        return self

    async def __aexit__(self, *_a):
        return False

    async def execute(self, statement, params):
        kind = "platform" if statement is provider_budget._RECORDS_SQL else "workspace"
        self.writes.append((kind, params["n"]))

    async def commit(self):
        return None


@pytest.mark.asyncio
async def test_settling_refunds_the_workspace_but_never_lowers_the_platform_total(monkeypatch):
    from app.db import session

    writes = []
    monkeypatch.setattr(session, "async_session_maker", lambda: _FakeSession(writes))
    await provider_budget.settle_provider_records("metapi", 30, 0, org_id="org-1")
    assert writes == [("workspace", -30)]
    writes.clear()
    await provider_budget.settle_provider_records("metapi", 15, 30, org_id="org-1")
    assert writes == [("platform", 15), ("workspace", 15)]
    writes.clear()
    await provider_budget.settle_provider_records("metapi", 15, 15, org_id="org-1")
    assert writes == []
