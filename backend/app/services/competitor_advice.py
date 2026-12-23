"""What to do about a competitor this week: at most four recommendations, each with the ads behind it.

Rules, not AI: every recommendation is a direct reading of the monitor's own rows, so it is free, always the same
for the same data, and never appears without at least one ad as evidence. An ad that keeps running is a sign the
advertiser keeps paying for it, not proof that it sells, and the wording says so.
"""
from __future__ import annotations

import datetime
from typing import Any, Dict, List, Optional

from app.services import competitor_score as cs
from app.services import market_signals

KEPT_DAYS = 30
EVIDENCE = 3
WEEK = datetime.timedelta(days=7)


def _ad(row: Any, days: Optional[int] = None) -> Dict[str, Any]:
    text = " ".join(str(row.headline or row.body or "").split())[:140]
    return {"creative_id": row.creative_id, "text": text or None, "days_seen": days}


def _rec(key: str, ads: List[Dict[str, Any]], title: tuple, why: tuple) -> Dict[str, Any]:
    return {"key": key, "title": {"en": title[0], "ar": title[1]}, "why": {"en": why[0], "ar": why[1]}, "ads": ads[:EVIDENCE]}


def recommend(creatives, events, baseline_at, now: Optional[datetime.datetime] = None) -> List[Dict[str, Any]]:
    now = now or datetime.datetime.now(datetime.timezone.utc)
    base = cs._aware(baseline_at)
    active = [c for c in creatives if c.status == "active" and c.first_seen_at]
    out: List[Dict[str, Any]] = []

    def days(c) -> int:
        return max(0, (now - cs._aware(getattr(c, "ad_start", None) or c.first_seen_at)).days)

    # An ad found by the baseline run was already running, so it is not new.
    fresh = [c for c in active if cs._aware(c.first_seen_at) >= now - WEEK
             and not (base and cs._aware(c.first_seen_at) <= base + datetime.timedelta(minutes=5))]
    seasons = [s for s in market_signals.summarise(active) if s["kind"] == "season"]
    if seasons:
        s = seasons[0]
        ads = [c for c in active if s["key"] in market_signals.detect(c.headline, c.body)]
        out.append(_rec("season", [_ad(c, days(c)) for c in ads],
                        (f"Compare your offer with theirs for {s['label']['en']}", f"قارن عرضك بعرضهم في موسم {s['label']['ar']}"),
                        (f"{s['ads']} of {s['of']} running ads mention {s['label']['en']}.",
                         f"{s['ads']} من {s['of']} إعلان يعمل الآن يذكر {s['label']['ar']}.")))
    if fresh:
        fresh.sort(key=lambda c: cs._aware(c.first_seen_at), reverse=True)
        out.append(_rec("new", [_ad(c, days(c)) for c in fresh],
                        ("Read their new message before you plan this week's ads", "اقرأ رسالتهم الجديدة قبل أن تخطط لإعلانات هذا الأسبوع"),
                        (f"New ads in the last 7 days: {len(fresh)}. Too new to know whether they will keep them.",
                         f"إعلانات جديدة في آخر 7 أيام: {len(fresh)}. ما زالت جديدة، ولا نعرف هل سيستمرون فيها.")))
    kept = sorted((c for c in active if days(c) >= KEPT_DAYS), key=days, reverse=True)
    if kept:
        out.append(_rec("kept", [_ad(c, days(c)) for c in kept],
                        ("Test your own version of their longest-running idea", "جرّب نسختك الخاصة من فكرتهم الأطول تشغيلاً"),
                        (f"Ads running for {KEPT_DAYS} days or more: {len(kept)}. They keep paying for these; that is a sign, not proof, that they work.",
                         f"إعلانات تعمل منذ {KEPT_DAYS} يوماً أو أكثر: {len(kept)}. ما زالوا يدفعون عليها، وهذه إشارة إلى نجاحها وليست دليلاً.")))
    offers = [s for s in market_signals.summarise(active) if s["kind"] == "offer"]
    if offers:
        s = offers[0]
        ads = [c for c in active if s["key"] in market_signals.detect(c.headline, c.body)]
        out.append(_rec("offer", [_ad(c, days(c)) for c in ads],
                        (f"If you offer {s['label']['en']}, say it in your ad", f"إذا كنت تقدّم {s['label']['ar']} فاذكره في إعلانك"),
                        (f"{s['ads']} of {s['of']} running ads mention it.", f"{s['ads']} من {s['of']} إعلان يعمل الآن يذكره.")))
    stopped = [e for e in events if e.type == "killed_ad" and cs._aware(e.created_at) >= now - WEEK]
    if stopped:
        out.append(_rec("stopped", [_ad(e) for e in stopped],
                        ("Do not copy the ads they just stopped", "لا تقلّد الإعلانات التي أوقفوها للتو"),
                        (f"Ads that stopped appearing in the last 7 days: {len(stopped)}. We cannot see the reason.",
                         f"إعلانات توقفت عن الظهور في آخر 7 أيام: {len(stopped)}. لا يمكننا معرفة السبب.")))
    return out[:4]
