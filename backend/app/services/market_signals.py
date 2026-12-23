"""Local buying signals written in ad copy (Arabic and English): offers people expect in the region, and seasons.

A plain word match on public ad text: it says an ad MENTIONS something, nothing about results. Pure functions,
no AI and no cost.
"""
from __future__ import annotations

import re
from typing import Dict, Iterable, List, Optional

_MARKS = re.compile(r"[\u0610-\u061a\u064b-\u065f\u0670\u0640]")
_FOLD = str.maketrans({"أ": "ا", "إ": "ا", "آ": "ا", "ى": "ي", "ة": "ه"})


def normalise(text: Optional[str]) -> str:
    """Lower case, no Arabic diacritics or tatweel, one spelling for alef, ya and ta marbuta."""
    return " ".join(_MARKS.sub("", str(text or "")).translate(_FOLD).lower().split())


# key -> (kind, English label, Arabic label, phrases)
SIGNALS = {
    "cash_on_delivery": ("offer", "cash on delivery", "الدفع عند الاستلام",
                         ("cash on delivery", "الدفع عند الاستلام", "دفع عند الاستلام", "الدفع عند التوصيل", "ادفع عند الاستلام")),
    "free_delivery": ("offer", "free delivery", "توصيل مجاني",
                      ("free delivery", "free shipping", "توصيل مجاني", "التوصيل مجاني", "شحن مجاني", "الشحن مجاني", "توصيل ببلاش", "شحن ببلاش")),
    "installments": ("offer", "pay in instalments", "الدفع بالتقسيط",
                     ("installments", "instalments", "tabby", "tamara", "valu", "تقسيط", "التقسيط", "بالتقسيط", "قسطها", "تابي", "تمارا", "فاليو")),
    "money_back": ("offer", "returns or money back", "استرجاع أو استبدال",
                   ("money back", "free returns", "استرجاع مجاني", "استرداد", "استرجاع", "استبدال واسترجاع")),
    "ramadan": ("season", "Ramadan", "رمضان", ("ramadan", "رمضان")),
    "eid": ("season", "Eid", "العيد", ("eid", "eid al fitr", "eid al adha", "عيد الفطر", "عيد الاضحي", "عرض العيد", "عروض العيد", "عيد مبارك")),
    "white_friday": ("season", "White or Black Friday", "الجمعة البيضاء",
                     ("white friday", "black friday", "yellow friday", "الجمعه البيضاء", "الجمعه الصفراء", "بلاك فرايدي", "البلاك فرايدي")),
    "back_to_school": ("season", "back to school", "العودة للمدارس", ("back to school", "العوده للمدارس", "العوده الي المدارس")),
    "national_day": ("season", "a national day", "اليوم الوطني", ("national day", "اليوم الوطني", "يوم التاسيس")),
}


def _pattern(phrases: Iterable[str]) -> re.Pattern:
    # Whole words only; Arabic joins short prefixes (و ف ب ل) to the next word.
    body = "|".join(re.escape(normalise(p)) for p in sorted(phrases, key=len, reverse=True))
    return re.compile(rf"(?<!\w)[وفبل]?(?:{body})(?!\w)")


_COMPILED = {key: _pattern(row[3]) for key, row in SIGNALS.items()}


def detect(*texts: Optional[str]) -> List[str]:
    """Keys of the signals the text mentions, in a fixed order."""
    text = normalise(" . ".join(str(t) for t in texts if t))
    return [key for key, pattern in _COMPILED.items() if pattern.search(text)]


def summarise(ads: Iterable) -> List[Dict]:
    """How many ads mention each signal, most common first. ``ads`` have headline and body."""
    rows = list(ads)
    counts: Dict[str, int] = {}
    for ad in rows:
        for key in detect(ad.headline, ad.body):
            counts[key] = counts.get(key, 0) + 1
    return [{"key": k, "kind": SIGNALS[k][0], "label": {"en": SIGNALS[k][1], "ar": SIGNALS[k][2]}, "ads": n, "of": len(rows)}
            for k, n in sorted(counts.items(), key=lambda kv: -kv[1])]
