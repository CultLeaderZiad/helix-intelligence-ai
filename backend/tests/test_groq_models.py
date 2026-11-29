"""Groq model choice: an account without the Llama models still gets an answer (no network)."""
import asyncio

from app.services.ai import groq_provider as gp


class Resp:
    def __init__(self, status, body=None):
        self.status_code = status
        self._body = body or {}

    def json(self):
        return self._body


def test_gpt_oss_is_tried_first_and_llama_is_a_last_resort():
    assert gp.DEFAULT_MODELS[0] == "openai/gpt-oss-120b" and gp.DEFAULT_MODELS[-1] == "llama-3.3-70b-versatile"
    assert gp._extras("openai/gpt-oss-120b") == {"reasoning_effort": "low"} and gp._extras("llama-3.3-70b-versatile") == {}


def test_a_404_on_one_model_moves_on_to_the_next(monkeypatch):
    tried = []

    async def fake(method, url, **kw):
        model = kw["json"]["model"]
        tried.append((model, kw["json"].get("reasoning_effort")))
        if model == "llama-3.3-70b-versatile":
            return Resp(404)
        return Resp(200, {"choices": [{"message": {"content": "{}"}}], "usage": {"total_tokens": 5}})

    import app.services.safe_fetch as sf
    monkeypatch.setattr(sf, "safe_request_async", fake)
    provider = gp.GroqProvider()
    provider.api_key = "gsk_test"
    provider.model = "llama-3.3-70b-versatile"  # e.g. GROQ_MODEL still set to it on the host
    text = asyncio.run(provider._call_api([{"role": "user", "content": "json"}]))
    assert text == "{}"
    assert tried[0] == ("llama-3.3-70b-versatile", None)  # no reasoning flag sent to a model that does not take it
    assert tried[1] == ("openai/gpt-oss-120b", "low")
