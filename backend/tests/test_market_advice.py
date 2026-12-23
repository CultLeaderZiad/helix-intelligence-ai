"""Local signals and weekly recommendations are plain rules over the monitor's own rows (no database needed)."""
import datetime
from types import SimpleNamespace as NS

import pytest

from app.services import competitor_advice as ca, competitor_score as cs, market_signals as ms, monitor_digest_service as dg
from app.services.ai.structured import parse_teardown

NOW = datetime.datetime(2026, 12, 23, tzinfo=datetime.timezone.utc)
D = lambda days: NOW - datetime.timedelta(days=days)  # noqa: E731


def ad(days_ago, text="Shoes", cid="c", status="active"):
    return NS(status=status, first_seen_at=D(days_ago), last_seen_at=NOW, headline=text, body=None, creative_id=cid,
              landing_domain="shop.com", format="image")


def ev(days_ago, kind="killed_ad"):
    return NS(type=kind, created_at=D(days_ago), headline="Old offer", body=None, creative_id="k")


@pytest.mark.parametrize("text,expected", [
    ("الدَّفْع عند الإستلام لكل المحافظات", ["cash_on_delivery"]),
    ("شحن مجانى والدفع عند الاستلام", ["cash_on_delivery", "free_delivery"]),
    ("قسّطها على 4 مع تابي", ["installments"]),
    ("عروض رمضان وعيد الفطر", ["ramadan", "eid"]),
    ("Free Shipping this White Friday", ["free_delivery", "white_friday"]),
    ("Great value for Reid and evaluate", []),
    ("سعيد بخدمتكم", []),
    ("", []),
])
def test_signals_are_whole_words_in_both_languages(text, expected):
    assert ms.detect(text) == expected


def test_no_ads_means_no_advice():
    assert ca.recommend([], [], None, NOW) == []
    assert ms.summarise([]) == []


def test_every_recommendation_has_its_ads_and_both_languages():
    ads = [ad(60, "شحن مجاني", "old"), ad(2, "عروض رمضان", "new"), ad(3, "Gone", "gone", status="killed")]
    out = {r["key"]: r for r in ca.recommend(ads, [ev(1)], D(90), NOW)}
    assert set(out) == {"season", "new", "kept", "offer"}  # at most four
    assert [a["creative_id"] for a in out["new"]["ads"]] == ["new"]
    assert out["kept"]["ads"] == [{"creative_id": "old", "text": "شحن مجاني", "days_seen": 60}]
    for r in out.values():
        assert r["ads"] and all(r[k][lang] for k in ("title", "why") for lang in ("en", "ar"))
    assert "not proof" in out["kept"]["why"]["en"]


def test_baseline_ads_are_not_called_new_and_old_stops_are_ignored():
    assert ca.recommend([ad(2)], [ev(20)], D(2), NOW) == []
    assert [r["key"] for r in ca.recommend([ad(2)], [ev(2)], D(2), NOW)] == ["stopped"]


def test_the_weekly_line_ends_with_the_first_action():
    ads = [ad(60)]
    snap = cs.snapshot(ads, [], D(90), NOW)
    line = dg.weekly_line("Acme", cs.score(snap), cs.week_over_week(snap), ca.recommend(ads, [], D(90), NOW))
    assert line.endswith("Next: Test your own version of their longest-running idea")


def test_teardown_keeps_a_known_dialect_for_arabic_only():
    base = {"hook": "h", "language": "ar"}
    assert parse_teardown({**base, "dialect": "Egyptian", "season": "رمضان"})["dialect"] == "egyptian"
    assert parse_teardown({**base, "dialect": "klingon"})["dialect"] is None
    assert parse_teardown({**base, "language": "en", "dialect": "gulf"})["dialect"] is None
    old = parse_teardown(base)
    assert old["local_offer"] is None and old["season"] is None
