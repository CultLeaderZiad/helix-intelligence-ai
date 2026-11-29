"""Gemini: a model that is gone (404) or overloaded (503) moves on to the next one (no network)."""
import asyncio

from app.services.ai import gemini_provider as gm


class Resp:
    def __init__(self, status, text="{}"):
        self.status_code = status
        self._text = text

    def json(self):
        return {"candidates": [{"content": {"parts": [{"text": self._text}]}}], "usageMetadata": {"totalTokenCount": 7}}


def test_defaults_are_explicit_names_not_moving_aliases_first():
    assert gm.DEFAULT_MODELS[0] == "gemini-3.1-flash-lite" and not any("2.5" in m for m in gm.DEFAULT_MODELS)


def test_a_503_then_a_404_then_success(monkeypatch):
    seen = []
    plan = {"gemini-3.1-flash-lite": 503, "gemini-flash-lite-latest": 404, "gemini-3.5-flash-lite": 200}

    async def fake(method, url, **kw):
        model = url.split("/models/")[1].split(":")[0]
        seen.append(model)
        return Resp(plan[model], '{"action":"answer","answer":"ok"}')

    import app.services.safe_fetch as sf
    monkeypatch.setattr(sf, "safe_request_async", fake)
    provider = gm.GeminiProvider(api_key="k" * 30)
    provider.model = "gemini-3.1-flash-lite"
    text = asyncio.run(provider._call_api([{"role": "user", "content": "json"}]))
    assert "answer" in text and seen == list(plan) and provider.model == "gemini-3.5-flash-lite"


def test_a_real_error_such_as_a_bad_key_does_not_walk_every_model(monkeypatch):
    seen = []

    async def fake(method, url, **kw):
        seen.append(url)
        return Resp(403)

    import app.services.safe_fetch as sf
    monkeypatch.setattr(sf, "safe_request_async", fake)
    provider = gm.GeminiProvider(api_key="k" * 30)
    try:
        asyncio.run(provider._call_api([{"role": "user", "content": "json"}]))
        raise AssertionError("expected an error")
    except Exception as exc:
        assert "403" in str(exc)
    assert len(seen) == 1
