"""Scheduled monitors queue every run, the archive keeps text without R2, and
Discover ranks the searched brand's own pages before passing mentions."""
import datetime as dt
import uuid
from types import SimpleNamespace

import httpx
import pytest
from sqlalchemy import select, update

from app.core.config import settings
from app.db.session import async_session_maker
from app.models.creative import Creative
from app.models.monitor import Monitor
from app.models.organization import Organization
from app.models.scrape_job import ScrapeJob
from app.models.user import User
from app.models.work_item import WorkItem
from app.services import archive_service, creative_service, monitor_service, provider_budget, safe_fetch
from app.services import work_outbox
from app.services.discover_service import match_level
from app.services.scraping import metapi_provider as mp


def _ad(brand="", headline="", body="", domain=""):
    return SimpleNamespace(brand_name=brand, headline=headline, body=body, landing_domain=domain)


@pytest.mark.parametrize("ad, query, level", [
    (_ad(brand="Real Madrid World"), "Real madrid", "advertiser"),
    (_ad(brand="Retro Shop", headline="Real Madrid 2002 jersey"), "Real madrid", "headline"),
    (_ad(brand="Dev Course", headline="Learn to code", body="I watched Real Madrid play"), "Real madrid", "mention"),
    (_ad(brand="Shop", domain="cyreax.com"), "https://www.cyreax.com/x", "headline"),
    (_ad(brand="Kepner-Tregoe"), "treg", "mention"),
    (_ad(brand="ريال مدريد"), "ريال مدريد", "advertiser"),
])
def test_match_level(ad, query, level):
    assert match_level(ad, query) == level


def test_ads_loaded_from_the_brands_page_always_match():
    assert match_level(_ad(brand="X"), "123456789", advertiser_mode=True) == "advertiser"


@pytest.fixture
def metapi(monkeypatch):
    posted = []

    async def sleep(_s):
        return None

    async def fake(method, url, **kw):
        if method == "POST":
            posted.append(kw["json"])
            return httpx.Response(202, json={"task_id": "t"})
        if url.endswith("/status"):
            return httpx.Response(200, json={"status": "succeeded"})
        ads = [{"provider_id": i, "provider_page_id": "111111", "provider_page_name": "Fan Shop", "bodies": [f"b{i}"]}
               for i in range(posted[-1]["count"])]
        return httpx.Response(200, json={"data": ads})

    monkeypatch.setattr(mp.asyncio, "sleep", sleep)
    monkeypatch.setattr(safe_fetch, "safe_request_async", fake)
    provider = mp.MetapiProvider(None, "", "")
    provider.metapi_api_key = "test-key-not-real"
    return provider, posted


@pytest.mark.asyncio
async def test_discover_reads_and_keeps_more_keyword_ads(metapi):
    provider, posted = metapi
    provider.resolve_count = 30
    assert len(await provider.search("real madrid", max_records=15)) == 30
    # No page is named after the brand, so ended ads are checked once too.
    assert [(p["count"], p.get("active_status")) for p in posted] == [(30, None), (30, "all")]


@pytest.mark.asyncio
async def test_a_nearly_used_budget_falls_back_to_the_smaller_read(metapi, monkeypatch):
    provider, posted = metapi
    provider.resolve_count = 30

    async def only_15_left(_provider, records, _budget, org_id=None):
        return records <= 15

    monkeypatch.setattr(provider_budget, "reserve_provider_records", only_15_left)
    assert len(await provider.search("real madrid", max_records=15)) == 15
    assert [p["count"] for p in posted] == [15, 15] and provider.records_refused is False


@pytest.mark.asyncio
async def test_production_without_r2_keeps_text_and_downloads_nothing(monkeypatch):
    async def boom(*_a, **_k):
        raise AssertionError("fetched")

    monkeypatch.setattr(safe_fetch, "safe_http_get_async", boom)
    monkeypatch.setattr("app.services.storage_service.is_production", lambda: True)
    monkeypatch.setattr("app.services.storage_service.r2_fully_configured", lambda: False)
    assert await archive_service._copy_media("j", "https://x.fbcdn.net/a.jpg") == (None, "no_storage", 0)


async def _workspace(db, suffix):
    user = User(id=f"u_{suffix}", email=f"sq-{suffix}@example.com", password_hash="x", role="member")
    db.add(user)
    await db.flush()
    org = Organization(id=f"o_{suffix}", name="SQ", owner_id=user.id, plan="pro")
    db.add(org)
    await db.flush()
    return user, org


@pytest.mark.asyncio
async def test_every_due_tick_queues_a_new_run_but_never_two_at_once(monkeypatch):
    monkeypatch.setattr(work_outbox, "inline_execution_enabled", lambda: False)
    suffix = uuid.uuid4().hex[:8]
    monitor_id = f"m_{suffix}"
    past = dt.datetime.now(dt.timezone.utc) - dt.timedelta(days=400)
    async with async_session_maker() as db:
        user, org = await _workspace(db, suffix)
        db.add(Monitor(id=monitor_id, org_id=org.id, user_id=user.id, name="M", query="q", cadence="daily", next_run_at=past))
        await db.commit()

    async def items():
        async with async_session_maker() as db:
            return (await db.execute(select(WorkItem).where(WorkItem.job_id == monitor_id))).scalars().all()

    async def due_tick():
        async with async_session_maker() as db:
            await db.execute(update(Monitor).where(Monitor.id == monitor_id).values(next_run_at=past))
            await db.commit()
        assert monitor_id in (await monitor_service.tick(max_monitors=1))["monitor_ids"]

    await due_tick()
    assert len(await items()) == 1
    await due_tick()  # the first run is still waiting
    assert len(await items()) == 1
    async with async_session_maker() as db:
        await db.execute(update(WorkItem).where(WorkItem.job_id == monitor_id).values(status="succeeded"))
        await db.commit()
    await due_tick()
    assert sorted(i.status for i in await items()) == ["queued", "succeeded"]

    async with async_session_maker() as db:  # leave nothing for another test's worker
        await db.execute(update(WorkItem).where(WorkItem.job_id == monitor_id).values(status="canceled"))
        await db.commit()
    async with async_session_maker() as db:
        await monitor_service.run_now(db, monitor_id, f"o_{suffix}")
    assert sorted(i.status for i in await items()) == ["canceled", "canceled", "queued"]
    async with async_session_maker() as db:
        await db.execute(update(WorkItem).where(WorkItem.job_id == monitor_id).values(status="canceled"))
        await db.execute(update(Monitor).where(Monitor.id == monitor_id).values(status="paused"))
        await db.commit()


@pytest.mark.asyncio
async def test_best_match_order_and_field():
    suffix = uuid.uuid4().hex[:8]
    async with async_session_maker() as db:
        _user, org = await _workspace(db, suffix)
        job = ScrapeJob(id=f"j_{suffix}", org_id=org.id, query="q", status="succeeded")
        db.add(job)
        await db.flush()
        for key, prov, days in [
            ("old", None, 900), ("mention", {"match": "mention", "match_rank": 2}, 300),
            ("own", {"match": "advertiser", "match_rank": 0}, 1), ("own2", {"match": "advertiser", "match_rank": 0}, 9),
        ]:
            db.add(Creative(id=f"c_{suffix}_{key}", job_id=job.id, brand_id="b", brand_name="B", platform="meta",
                            format="image", days_active=days, provenance_json=prov))
        await db.commit()
        page = await creative_service.list_creatives(db, job_id=job.id, sort="best_match", user_org_ids=[org.id])
        assert [i.id.rsplit("_", 1)[1] for i in page.items] == ["own2", "own", "mention", "old"]
        assert [i.match for i in page.items] == ["advertiser", "advertiser", "mention", None]


def test_discover_estimate_counts_the_larger_read():
    assert provider_budget.discover_record_estimate() == (
        2 * provider_budget.task_record_count(settings.METAPI_DISCOVER_RESOLVE_COUNT) + provider_budget.task_record_count(15)
    )


@pytest.mark.asyncio
async def test_a_monitor_keeps_its_usual_number_of_ads_whatever_the_env_says(metapi, monkeypatch):
    provider, posted = metapi
    monkeypatch.setattr(settings, "METAPI_RESOLVE_COUNT", 30)
    assert len(await provider.search("real madrid", max_records=15)) == 15
    assert [p["count"] for p in posted] == [30]


@pytest.mark.parametrize("page, query", [
    ("Booking.com", "booking.com"), ("Pokémon", "pokemon"), ("طلبات", "طلبات"), ("أمازون الرسمية", "امازون"),
    ("L'Oréal", "loreal"), ("Müller GmbH", "muller"), ("The Shop", "the shop"),
])
def test_the_brand_page_is_found_in_any_script(page, query):
    ads = [{"provider_page_id": "222222", "provider_page_name": page}]
    assert mp.pick_brand_page(ads, mp.brand_term(query)) == ("222222", page)
    assert match_level(_ad(brand=page), query) == "advertiser"


@pytest.fixture
def ended_brand(monkeypatch):
    """The brand's own ads have ended: only a search through all ads shows its page."""
    posted, results = [], {}

    def rows(payload):
        if "advertiser_id" in payload:
            return [{"provider_id": 900, "provider_page_id": "222222", "provider_page_name": "Zeta", "bodies": ["own"]}]
        base = [{"provider_id": 1, "provider_page_id": "111111", "provider_page_name": "Other", "bodies": ["zeta tips"]}]
        if payload.get("active_status") == "all":
            base.append({"provider_id": 2, "provider_page_id": "222222", "provider_page_name": "Zeta", "bodies": ["own"]})
        return base

    async def sleep(_s):
        return None

    async def fake(method, url, **kw):
        if method == "POST":
            posted.append(kw["json"])
            results[f"t{len(posted)}"] = rows(kw["json"])
            return httpx.Response(202, json={"task_id": f"t{len(posted)}"})
        if url.endswith("/status"):
            return httpx.Response(200, json={"status": "succeeded"})
        return httpx.Response(200, json={"data": results[url.split("/tasks/")[1].split("/")[0]]})

    monkeypatch.setattr(mp.asyncio, "sleep", sleep)
    monkeypatch.setattr(safe_fetch, "safe_request_async", fake)
    provider = mp.MetapiProvider(None, "", "")
    provider.metapi_api_key = "test-key-not-real"
    return provider, posted


@pytest.mark.asyncio
async def test_a_brand_whose_ads_ended_is_still_found(ended_brand):
    provider, posted = ended_brand
    provider.resolve_count = 30
    ads = await provider.search("zeta", max_records=15)
    assert provider.last_mode == "advertiser" and [a.brand_name for a in ads] == ["Zeta"]
    assert len(posted) == 4  # the page is read twice: long-running ads, then the most seen


@pytest.mark.asyncio
async def test_a_chosen_status_filter_and_monitors_do_not_search_ended_ads(ended_brand):
    provider, posted = ended_brand
    await provider.search("zeta", max_records=15)  # a monitor
    provider.resolve_count = 30
    await provider.search("zeta", max_records=15, filters={"active_status": "active"})
    assert len(posted) == 2 and provider.last_mode == "keyword"


def test_a_website_search_does_not_keep_every_ad_without_a_landing_site():
    from app.services.discover_service import _is_creative_relevant

    assert not _is_creative_relevant(_ad(brand="Dentist", body="Book a visit"), "https://zeta.example")
    assert _is_creative_relevant(_ad(brand="Zeta"), "https://zeta.example")
