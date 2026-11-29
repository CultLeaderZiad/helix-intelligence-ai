"""A key pasted with quotes into a hosting dashboard must still authenticate (no database needed)."""
import asyncio

from app.services.ai import call_policy
from app.services.ai.call_policy import clean_key


def test_quotes_and_whitespace_are_removed():
    assert clean_key('"gsk_abc123"') == "gsk_abc123"
    assert clean_key("'gsk_abc123'\n") == "gsk_abc123"
    assert clean_key("  gsk_abc123  ") == "gsk_abc123"
    assert clean_key(None) == "" and clean_key('""') == ""


def test_the_request_carries_the_clean_key(monkeypatch):
    seen = {}

    class Resp:
        status_code = 200

        def json(self):
            return {"choices": [{"message": {"content": "{}"}}], "usage": {"total_tokens": 3}}

    async def fake(method, url, **kw):
        seen["auth"] = kw["headers"]["Authorization"]
        return Resp()

    import app.services.safe_fetch as sf
    monkeypatch.setattr(sf, "safe_request_async", fake)
    asyncio.run(call_policy.complete_chat(provider_name="groq", url="https://api.groq.com/x", api_key='"gsk_abc123"',
                                          model="m", messages=[{"role": "user", "content": "json"}], allowed_hosts={"api.groq.com"}))
    assert seen["auth"] == "Bearer gsk_abc123"
