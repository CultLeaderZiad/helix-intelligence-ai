"""The AI failure message: customers get a plain sentence, a platform admin also sees the real cause."""
from types import SimpleNamespace

from app.services import agent_service as ag


def test_customer_never_sees_the_cause():
    err = ag._ai_failed(RuntimeError("groq: Missing required integration key: GROQ_API_KEY"), SimpleNamespace(role="customer", is_platform_admin=False))
    assert err.status_code == 502 and "GROQ_API_KEY" not in err.detail["message"] and "admin only" not in err.detail["message"]


def test_platform_admin_sees_the_cause():
    err = ag._ai_failed(RuntimeError("groq: Missing required integration key: GROQ_API_KEY"), SimpleNamespace(role="admin", is_platform_admin=True))
    assert "admin only" in err.detail["message"] and "GROQ_API_KEY" in err.detail["message"]


def test_an_empty_timeout_still_names_what_happened():
    err = ag._ai_failed(TimeoutError(), SimpleNamespace(role="admin", is_platform_admin=True))
    assert "TimeoutError" in err.detail["message"]
