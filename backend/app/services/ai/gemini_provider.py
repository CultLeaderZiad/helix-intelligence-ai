import os
import logging
from typing import List, Optional
from app.services.ai.base import AIProvider
from app.core.config import settings

logger = logging.getLogger(__name__)

# Tested against a real key on 2026-11-29: these answered in 1 to 3 seconds with valid JSON. The 2.5 models
# now answer 404 for newer keys and "gemini-flash-latest" can answer 503 under load, so the names are explicit.
DEFAULT_MODELS = ["gemini-3.1-flash-lite", "gemini-flash-lite-latest", "gemini-3.5-flash-lite"]
_NEXT_MODEL_STATUSES = (404, 429, 500, 503)


class GeminiProvider(AIProvider):
    def __init__(self, api_key: Optional[str] = None):
        raw_key = api_key or getattr(settings, "GEMINI_API_KEY", None) or os.getenv("GEMINI_API_KEY", "")
        self.api_key = raw_key.strip().strip('"\'') if raw_key else ""
        self.model = getattr(settings, "GEMINI_TEXT_MODEL", None) or DEFAULT_MODELS[0]
        self.base_url = f"https://generativelanguage.googleapis.com/v1beta/models/{self.model}:generateContent"

    @property
    def is_configured(self) -> bool:
        return bool(self.api_key)

    def _models(self) -> List[str]:
        return [self.model] + [m for m in DEFAULT_MODELS if m != self.model]

    async def _call_api(self, messages: List[dict]) -> str:
        if not self.is_configured:
            raise Exception("GEMINI_API_KEY not configured")

        gemini_messages = []
        for msg in messages:
            role = "user" if msg["role"] in ["user", "system"] else "model"
            gemini_messages.append({
                "role": role,
                "parts": [{"text": msg["content"]}]
            })

        from app.core.config import settings as _settings
        from app.services.ai.call_policy import ChatResult, remember
        from app.services.safe_fetch import safe_request_async
        token_cap = int(getattr(_settings, "AI_MAX_OUTPUT_TOKENS", 1024) or 1024)
        last_status = None
        for model in self._models():
            url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
            response = await safe_request_async(
                "POST",
                url,
                headers={
                    "Content-Type": "application/json",
                    "x-goog-api-key": self.api_key,
                },
                json={
                    "contents": gemini_messages,
                    "generationConfig": {
                        "responseMimeType": "application/json",
                        "temperature": 0.2,
                        "maxOutputTokens": token_cap,
                    },
                },
                timeout=max(30.0, float(getattr(_settings, "AI_CALL_TIMEOUT_S", 20) or 20)),
                allowed_hosts={"generativelanguage.googleapis.com"},
            )
            if response.status_code == 200:
                data = response.json()
                usage = data.get("usageMetadata") or {}
                text = data["candidates"][0]["content"]["parts"][0]["text"]
                total = usage.get("totalTokenCount")
                remember(self, ChatResult(
                    text=text,
                    provider="gemini",
                    model=model,
                    prompt_tokens=usage.get("promptTokenCount"),
                    completion_tokens=usage.get("candidatesTokenCount"),
                    total_tokens=total,
                    latency_ms=0,
                    cost_usd=None,
                    tokens_observed=total is not None,
                ))
                return text
            last_status = response.status_code
            logger.warning("gemini model %s answered HTTP %s", model, response.status_code)
            if response.status_code not in _NEXT_MODEL_STATUSES:
                break
        raise Exception(f"Gemini API returned HTTP {last_status}")
