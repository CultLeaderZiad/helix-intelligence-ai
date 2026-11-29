"""Competitor activity score: an explicit 0-100 number whose every point can be traced.

It measures how active and how committed a competitor's Meta ad program looks in what THIS monitor has seen:
five components, each worth up to 20 points, each with its thresholds written below and returned with the score.
It is not a prediction of profit or of ad quality. When a component cannot be measured (for example there are no
ads yet) it scores 0 and says so; nothing is guessed. Everything here is a pure function of the monitor's own
rows, so the same data always gives the same score.
"""
from __future__ import annotations

import datetime
import statistics
from collections import Counter
from typing import Any, Dict, Iterable, List, Optional, Sequence

MAX_PER_COMPONENT = 20
BANDS = ((75, "aggressive"), (50, "active"), (25, "light"), (0, "quiet"))

# (inclusive lower bound, points). The first row whose bound the value reaches wins, so list them high to low.
VOLUME = ((11, 20), (6, 15), (3, 10), (1, 5), (0, 0))               # ads running now
FRESHNESS = ((4, 20), (2, 14), (1, 8), (0, 0))                       # new ads in the last 30 days
LONGEVITY = ((30, 20), (15, 16), (8, 12), (3, 8), (0, 4))            # median days the running ads have been seen
VARIETY = ((7, 20), (4, 15), (2, 10), (1, 4), (0, 0))                # distinct headlines among running ads
FOCUS = ((0.8, 20), (0.5, 14), (0.2, 8), (0.0, 4))                   # share of ads pointing to the top landing site


def _points(table: Sequence[tuple], value: float) -> int:
    for bound, pts in table:
        if value >= bound:
            return pts
    return 0


def band_for(score: int) -> str:
    for bound, name in BANDS:
        if score >= bound:
            return name
    return "quiet"


def _aware(value: Optional[datetime.datetime]) -> Optional[datetime.datetime]:
    if value is not None and value.tzinfo is None:
        return value.replace(tzinfo=datetime.timezone.utc)
    return value


def _norm_domain(value: Optional[str]) -> str:
    d = (value or "").strip().lower().split("//")[-1].split("/")[0]
    return d[4:] if d.startswith("www.") else d


def snapshot(creatives: Iterable[Any], events: Iterable[Any], baseline_at: Optional[datetime.datetime],
             now: Optional[datetime.datetime] = None) -> Dict[str, Any]:
    """Counts the dashboard and the score are built from. ``creatives`` are MonitorCreative-like rows,
    ``events`` MonitorEvent-like rows (type, created_at)."""
    now = now or datetime.datetime.now(datetime.timezone.utc)
    rows = list(creatives)
    active = [c for c in rows if c.status == "active"]
    day30 = now - datetime.timedelta(days=30)
    week = now - datetime.timedelta(days=7)
    prev_week = now - datetime.timedelta(days=14)
    base = _aware(baseline_at)
    evs = list(events)

    def launched_since(cutoff: datetime.datetime) -> int:
        # An ad first seen at or before the baseline run was already running, so it is not a launch.
        return sum(1 for c in rows if _aware(c.first_seen_at) >= cutoff and not (base and _aware(c.first_seen_at) <= base + datetime.timedelta(minutes=5)))

    # The ad's own start date (from the ad library) when known; otherwise the day this monitor first saw it,
    # which understates the age of ads that were already running at the baseline.
    def start_of(c):
        return _aware(getattr(c, "ad_start", None) or c.first_seen_at)

    ages = [max(0, (now - start_of(c)).days) for c in active if start_of(c)]
    domains = Counter(d for d in (_norm_domain(c.landing_domain) for c in active) if d)
    heads = {" ".join((c.headline or "").lower().split()) for c in active if (c.headline or "").strip()}
    formats = Counter((c.format or "unknown") for c in active)
    top_domain, top_count = (domains.most_common(1)[0] if domains else (None, 0))
    killed = lambda cutoff: sum(1 for e in evs if e.type == "killed_ad" and _aware(e.created_at) >= cutoff)  # noqa: E731
    return {
        "active_ads": len(active),
        "ads_seen_total": len(rows),
        "launches_30d": launched_since(day30),
        "launches_7d": launched_since(week),
        "launches_prev_7d": launched_since(prev_week) - launched_since(week),
        "stopped_30d": killed(day30),
        "stopped_7d": killed(week),
        "stopped_prev_7d": killed(prev_week) - killed(week),
        "median_days_active": int(statistics.median(ages)) if ages else None,
        "longest_days_active": max(ages) if ages else None,
        "distinct_headlines": len(heads),
        "top_landing_domain": top_domain,
        "top_landing_share": round(top_count / len(active), 2) if active and top_count else None,
        "landing_domains": [{"domain": d, "ads": n} for d, n in domains.most_common(5)],
        "formats": dict(formats),
    }


def score(snap: Dict[str, Any]) -> Dict[str, Any]:
    """The 0-100 score with its five parts. Each part carries what was measured, the points and the rule used."""
    active = snap["active_ads"]
    median = snap["median_days_active"]
    share = snap["top_landing_share"]
    parts: List[Dict[str, Any]] = [
        {"key": "volume", "label": "Ads running now", "value": active, "unit": "ads",
         "points": _points(VOLUME, active), "rule": "0 ads = 0, 1-2 = 5, 3-5 = 10, 6-10 = 15, 11 or more = 20"},
        {"key": "freshness", "label": "New ads, last 30 days", "value": snap["launches_30d"], "unit": "ads",
         "points": _points(FRESHNESS, snap["launches_30d"]), "rule": "0 = 0, 1 = 8, 2-3 = 14, 4 or more = 20"},
        {"key": "longevity", "label": "How long running ads have been seen", "value": median, "unit": "days (median)",
         "points": _points(LONGEVITY, median) if median is not None else 0,
         "rule": "under 3 days = 4, 3-7 = 8, 8-14 = 12, 15-29 = 16, 30 or more = 20; no ads = 0"},
        {"key": "variety", "label": "Different headlines in use", "value": snap["distinct_headlines"], "unit": "headlines",
         "points": _points(VARIETY, snap["distinct_headlines"]), "rule": "0 = 0, 1 = 4, 2-3 = 10, 4-6 = 15, 7 or more = 20"},
        {"key": "focus", "label": "Ads sent to the same landing site", "value": None if share is None else round(share * 100), "unit": "% to the top site",
         "points": _points(FOCUS, share) if share is not None else 0,
         "rule": "80% or more = 20, 50-79% = 14, 20-49% = 8, under 20% = 4; no landing sites = 0"},
    ]
    for p in parts:
        p["max"] = MAX_PER_COMPONENT
        p["known"] = p["value"] is not None
    total = sum(p["points"] for p in parts)
    return {"total": total, "max": MAX_PER_COMPONENT * len(parts), "band": band_for(total), "parts": parts,
            "what_it_means": "How active and committed this competitor's Meta ad program looks in what this monitor has seen. "
                             "It is not a forecast of results or a judgement of ad quality."}


def week_over_week(snap: Dict[str, Any]) -> Dict[str, Any]:
    """This week against last week, from the same counts."""
    def delta(now: int, before: int) -> Dict[str, int]:
        return {"this_week": now, "last_week": before, "change": now - before}

    return {"launches": delta(snap["launches_7d"], snap["launches_prev_7d"]),
            "stopped": delta(snap["stopped_7d"], snap["stopped_prev_7d"])}


def read_out(snap: Dict[str, Any], sc: Dict[str, Any]) -> List[str]:
    """Plain sentences about the competitor's state, each one a direct reading of a number above."""
    lines: List[str] = []
    if snap["active_ads"] == 0:
        return ["No ads are running right now in what this monitor has seen."]
    lines.append(f"{snap['active_ads']} ads running; {snap['launches_30d']} new in the last 30 days and {snap['stopped_30d']} stopped.")
    if snap["median_days_active"] is not None:
        lines.append(f"Running ads have been seen for {snap['median_days_active']} days at the median and {snap['longest_days_active']} days at the longest; ads that keep running are usually the ones that work.")
    if snap["distinct_headlines"] >= 4:
        lines.append(f"{snap['distinct_headlines']} different headlines are live, so they are testing messages.")
    elif snap["distinct_headlines"] == 1:
        lines.append("One headline across every running ad, so little message testing is visible.")
    if snap["top_landing_domain"]:
        lines.append(f"{round((snap['top_landing_share'] or 0) * 100)}% of ads go to {snap['top_landing_domain']}.")
    fmt = snap["formats"]
    if fmt:
        top = max(fmt, key=fmt.get)
        lines.append(f"Most ads are {top} ({fmt[top]} of {snap['active_ads']}).")
    return lines
