"""Reject incomplete model output before it is stored or charged."""

from __future__ import annotations

import uuid
from typing import Any, Iterable

from app.schemas.analysis import Pattern

_INSIGHT_KINDS = {"opportunity", "warning", "observation"}
_PATTERN_FAMILIES = {"visual", "copy", "structural"}
_ENTITY_TYPES = {
    "creator_streamer",
    "ecommerce_brand",
    "saas_tech",
    "public_figure",
    "general",
}


class InvalidModelOutput(ValueError):
    """The provider returned JSON that does not satisfy the contract."""


def _require_text(data: dict, key: str) -> str:
    value = data.get(key)
    if not isinstance(value, str) or not value.strip():
        raise InvalidModelOutput(f"missing {key}")
    return value.strip()


def _confidence(value: Any) -> float:
    try:
        number = float(value)
    except (TypeError, ValueError) as exc:
        raise InvalidModelOutput("confidence is not a number") from exc
    if number < 0 or number > 1:
        raise InvalidModelOutput("confidence is outside 0..1")
    return number




def parse_patterns(data: Any, *, allowed_ids: Iterable[str], model_version: str) -> list:
    allowed = set(allowed_ids)
    if isinstance(data, dict):
        items = data.get("patterns")
    elif isinstance(data, list):
        items = data
    else:
        raise InvalidModelOutput("pattern response is not an object")
    if not isinstance(items, list) or not items:
        raise InvalidModelOutput("patterns are missing")
    parsed = []
    total = len(allowed) or 1
    for item in items:
        if not isinstance(item, dict):
            raise InvalidModelOutput("pattern entry is not an object")
        family = _require_text(item, "family")
        if family not in _PATTERN_FAMILIES:
            raise InvalidModelOutput("pattern family is not allowed")
        evidence = item.get("evidence_creative_ids")
        if not isinstance(evidence, list) or not evidence:
            raise InvalidModelOutput("pattern evidence_creative_ids is missing")
        if any(not isinstance(eid, str) or eid not in allowed for eid in evidence):
            raise InvalidModelOutput("pattern evidence id is not in the supplied creatives")
        prevalence = len(set(evidence)) / total
        parsed.append(Pattern(
            id=f"pattern_{uuid.uuid4().hex}",
            label=_require_text(item, "label"),
            family=family,
            prevalence=prevalence,
            lift_index=None,
            model_version=model_version,
            evidence_creative_ids=list(dict.fromkeys(evidence)),
        ))
    return parsed






def parse_entity(data: Any) -> dict:
    if not isinstance(data, dict):
        raise InvalidModelOutput("entity response is not an object")
    entity_type = _require_text(data, "entity_type")
    if entity_type not in _ENTITY_TYPES:
        raise InvalidModelOutput("entity_type is not allowed")
    summary = _require_text(data, "summary")
    return {
        "entity_name": _require_text(data, "entity_name"),
        "entity_type": entity_type,
        "category_label": data.get("category_label") if isinstance(data.get("category_label"), str) else entity_type,
        "summary": summary,
        "runs_direct_meta_ads": bool(data.get("runs_direct_meta_ads")) if isinstance(data.get("runs_direct_meta_ads"), bool) else None,
        "disambiguation": data.get("disambiguation") if isinstance(data.get("disambiguation"), dict) else {},
        "playbook_and_takeaways": data.get("playbook_and_takeaways") if isinstance(data.get("playbook_and_takeaways"), list) else [],
        "evidence_status": "model_hypothesis",
        "evidence_label": "Unverified model hypothesis. Not fetched from the ad library.",
        "social_links": {},
    }


def parse_outreach(data: Any) -> dict:
    if not isinstance(data, dict):
        raise InvalidModelOutput("outreach response is not an object")
    return {
        "subject": _require_text(data, "subject")[:200],
        "body": _require_text(data, "body")[:2000],
        "dm": (data.get("dm") if isinstance(data.get("dm"), str) else "")[:500],
        "personalization_points": [str(x) for x in (data.get("personalization_points") or [])[:6] if str(x).strip()],
        "sent": False,
    }




_TEARDOWN_FIELDS = ("hook", "angle", "offer", "cta", "format", "target_audience_guess", "local_offer", "season")
_TEARDOWN_DIALECTS = {"egyptian", "gulf", "levantine", "maghrebi", "msa"}
_TEARDOWN_LANGS = {"ar", "en", "fr", "other"}


def parse_teardown(data: Any) -> dict:
    """Validate an ad teardown. Every field is model output about public ad copy."""
    if not isinstance(data, dict):
        raise InvalidModelOutput("teardown response is not an object")
    out = {}
    for key in _TEARDOWN_FIELDS:
        value = data.get(key)
        if value is None or (isinstance(value, str) and not value.strip()):
            out[key] = None  # the model could not tell; never invent
            continue
        if not isinstance(value, str):
            raise InvalidModelOutput(f"{key} must be text")
        out[key] = " ".join(value.split())[:300]
    lang = str(data.get("language") or "other").strip().lower()[:5]
    out["language"] = lang if lang in _TEARDOWN_LANGS else "other"
    dialect = str(data.get("dialect") or "").strip().lower()
    out["dialect"] = dialect if out["language"] == "ar" and dialect in _TEARDOWN_DIALECTS else None
    if not any(out[k] for k in ("hook", "angle", "offer")):
        raise InvalidModelOutput("teardown has no hook, angle or offer")
    return out


_VARIANT_FIELDS = {"primary_text": 1200, "headline": 200, "cta": 60, "ugc_script": 1500, "image_prompt": 800}


def parse_variants(data: Any, count: int = 5) -> list:
    """Exactly ``count`` ad drafts, each with every field as non-empty text."""
    items = data.get("variants") if isinstance(data, dict) else data
    if not isinstance(items, list) or len(items) < count:
        raise InvalidModelOutput(f"expected {count} variants")
    out = []
    for item in items[:count]:
        if not isinstance(item, dict):
            raise InvalidModelOutput("variant is not an object")
        row = {}
        for key, limit in _VARIANT_FIELDS.items():
            value = item.get(key)
            if not isinstance(value, str) or not value.strip():
                raise InvalidModelOutput(f"variant {key} is missing")
            row[key] = value.strip()[:limit]
        out.append(row)
    return out


def parse_ideas(data: Any, count: int = 10) -> list:
    items = data.get("ideas") if isinstance(data, dict) else data
    if not isinstance(items, list):
        raise InvalidModelOutput("ideas must be a list")
    ideas = [" ".join(str(i).split())[:300] for i in items if isinstance(i, str) and i.strip()]
    if len(ideas) < count:
        raise InvalidModelOutput(f"expected {count} ideas")
    return ideas[:count]


def parse_agent_step(data: Any) -> dict:
    """One agent step: {"action": "tool", "tool", "args"} or {"action": "answer", ...}."""
    if not isinstance(data, dict):
        raise InvalidModelOutput("agent step is not an object")
    action = data.get("action")
    if action == "tool":
        tool = data.get("tool")
        args = data.get("args") if isinstance(data.get("args"), dict) else {}
        if not isinstance(tool, str) or not tool:
            raise InvalidModelOutput("tool name missing")
        return {"action": "tool", "tool": tool, "args": args}
    if action == "answer":
        answer = data.get("answer")
        if not isinstance(answer, str) or not answer.strip():
            raise InvalidModelOutput("answer missing")
        cites = data.get("citations") if isinstance(data.get("citations"), list) else []
        props = data.get("proposals") if isinstance(data.get("proposals"), list) else []
        return {"action": "answer", "answer": answer.strip()[:6000],
                "citations": [c for c in cites if isinstance(c, str)][:20],
                "proposals": [p for p in props if isinstance(p, dict)][:5]}
    raise InvalidModelOutput("unknown action")
