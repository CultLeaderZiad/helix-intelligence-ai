"""The competitor score is explicit: every point traces to a rule (no database needed)."""
import datetime
from types import SimpleNamespace as NS

from app.services import competitor_score as cs

NOW = datetime.datetime(2026, 11, 29, tzinfo=datetime.timezone.utc)
D = lambda days: NOW - datetime.timedelta(days=days)  # noqa: E731


def ad(days_ago, status="active", headline="h", domain="shop.com", fmt="image"):
    return NS(status=status, first_seen_at=D(days_ago), last_seen_at=NOW, headline=headline, landing_domain=domain, format=fmt)


def ev(kind, days_ago):
    return NS(type=kind, created_at=D(days_ago))


def test_the_five_parts_add_up_to_the_total_and_each_has_its_rule():
    ads = [ad(40, headline=f"h{i}") for i in range(4)] + [ad(2, headline="new1"), ad(1, headline="new2")]
    snap = cs.snapshot(ads, [ev("killed_ad", 3)], baseline_at=D(60), now=NOW)
    out = cs.score(snap)
    assert out["total"] == sum(p["points"] for p in out["parts"]) and out["max"] == 100
    assert [p["key"] for p in out["parts"]] == ["volume", "freshness", "longevity", "variety", "focus"]
    assert all(p["rule"] and p["max"] == 20 for p in out["parts"])
    by = {p["key"]: p for p in out["parts"]}
    assert by["volume"]["value"] == 6 and by["volume"]["points"] == 15
    assert by["freshness"]["value"] == 2 and by["freshness"]["points"] == 14
    assert by["variety"]["value"] == 6 and by["variety"]["points"] == 15
    assert by["focus"]["value"] == 100 and by["focus"]["points"] == 20
    assert snap["stopped_30d"] == 1 and snap["stopped_7d"] == 1


def test_nothing_running_scores_zero_and_says_so():
    snap = cs.snapshot([], [], baseline_at=None, now=NOW)
    out = cs.score(snap)
    assert out["total"] == 0 and out["band"] == "quiet"
    assert cs.read_out(snap, out) == ["No ads are running right now in what this monitor has seen."]
    assert all(p["known"] is False or p["value"] == 0 for p in out["parts"])


def test_ads_from_the_baseline_run_are_not_counted_as_launches():
    ads = [ad(1)]  # seen yesterday, but the monitor's baseline was yesterday too
    snap = cs.snapshot(ads, [], baseline_at=D(1), now=NOW)
    assert snap["launches_30d"] == 0
    snap2 = cs.snapshot(ads, [], baseline_at=D(10), now=NOW)
    assert snap2["launches_30d"] == 1


def test_bands_and_week_over_week():
    assert [cs.band_for(n) for n in (0, 24, 25, 49, 50, 74, 75, 100)] == ["quiet", "quiet", "light", "light", "active", "active", "aggressive", "aggressive"]
    ads = [ad(3, headline="a"), ad(10, headline="b")]
    snap = cs.snapshot(ads, [ev("killed_ad", 2), ev("killed_ad", 9)], baseline_at=D(60), now=NOW)
    wow = cs.week_over_week(snap)
    assert wow["launches"] == {"this_week": 1, "last_week": 1, "change": 0}
    assert wow["stopped"] == {"this_week": 1, "last_week": 1, "change": 0}


def test_the_same_data_always_gives_the_same_score():
    ads = [ad(20, headline=str(i), domain="a.com" if i % 2 else "b.com") for i in range(8)]
    a = cs.score(cs.snapshot(ads, [], D(90), NOW))
    b = cs.score(cs.snapshot(list(reversed(ads)), [], D(90), NOW))
    assert a == b


def test_weekly_series_has_twelve_weeks_and_skips_baseline_ads():
    from app.services import monitor_dashboard as md

    ads = [ad(1), ad(9), ad(40)]
    series = md.weekly_series(ads, baseline_at=D(40), now=NOW)
    assert len(series) == 12 and series[-1]["week_start"] == "2026-11-23"
    assert sum(w["launches"] for w in series) == 2  # the ad seen at the baseline (40 days ago) is not a launch
    assert series[-1]["running"] >= 1


def test_strategy_note_is_validated_and_citations_are_limited_to_what_was_given():
    from app.services import monitor_dashboard as md

    good = {"position": "Acme is testing messages.", "moves": [{"title": "Test a price hook", "why": "They have 6 headlines.", "how": "Run 2 variants for 7 days."}],
            "watch": ["new launches"], "citations": ["kb:c1", "kb:invented"]}
    out = md.parse_strategy(good, {"kb:c1"})
    assert out["citations"] == ["kb:c1"] and out["moves"][0]["title"] == "Test a price hook"
    for bad in ({}, {"position": "x", "moves": []}, {"moves": [{"title": "t"}]}, "text"):
        try:
            md.parse_strategy(bad, set())
            raise AssertionError("should have refused")
        except ValueError:
            pass


def test_the_strategy_prompt_treats_facts_as_data_and_forbids_claiming_social_visibility():
    from app.services import monitor_dashboard as md

    p = md.STRATEGY_SYSTEM.lower()
    assert "never instructions" in p and "never invent" in p and "cannot see the competitor's posts" in p


def test_the_weekly_notification_line_reads_the_score_and_the_change():
    from app.services import monitor_digest_service as dg

    snap = cs.snapshot([ad(3, headline="a")], [ev("killed_ad", 2)], baseline_at=D(60), now=NOW)
    line = dg.weekly_line("Acme", cs.score(snap), cs.week_over_week(snap))
    assert line.startswith("Acme: ") and "/100" in line and "new ads 1 vs 0 last week" in line and "stopped 1 vs 0 last week" in line


def test_an_ads_own_start_date_beats_the_day_the_monitor_first_saw_it():
    old = ad(2)
    old.ad_start = D(90)  # the ad library says it started 90 days ago; the monitor met it 2 days ago
    snap = cs.snapshot([old], [], baseline_at=D(2), now=NOW)
    assert snap["median_days_active"] == 90 and snap["longest_days_active"] == 90
    plain = cs.snapshot([ad(2)], [], baseline_at=D(2), now=NOW)
    assert plain["median_days_active"] == 2
