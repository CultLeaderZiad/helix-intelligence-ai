import os
from typing import List
from app.services.ai.base import AIProvider
from app.core.config import settings

# What an ordinary Groq account can use (the Llama models are listed as enterprise-only and answer 404 there).
# Tried in this order after the configured GROQ_MODEL.
DEFAULT_MODELS = ["openai/gpt-oss-120b", "openai/gpt-oss-20b", "llama-3.3-70b-versatile"]


def _extras(model: str) -> dict:
    # gpt-oss spends part of the token cap on reasoning; low keeps short JSON answers inside it.
    return {"reasoning_effort": "low"} if model.startswith("openai/gpt-oss") else {}


class GroqProvider(AIProvider):
    def __init__(self):
        self.api_key = getattr(settings, "GROQ_API_KEY", None) or os.getenv("GROQ_API_KEY")
        self.base_url = "https://api.groq.com/openai/v1/chat/completions"
        self.model = getattr(settings, "GROQ_MODEL", None) or DEFAULT_MODELS[0]
        
    async def _call_api(self, messages: List[dict]) -> str:
        from app.services.ai.call_policy import clean_key

        self.api_key = clean_key(self.api_key)
        if not self.api_key:
            raise Exception("Missing required integration key: GROQ_API_KEY")
        from app.services.ai.call_policy import complete_chat, remember
        result = await complete_chat(
            provider_name="groq",
            url=self.base_url,
            api_key=self.api_key,
            model=self.model,
            fallback_models=[m for m in DEFAULT_MODELS if m != self.model],
            payload_extras=_extras,
            messages=messages,
            allowed_hosts={"api.groq.com"},
            response_format={"type": "json_object"},
        )
        remember(self, result)
        self.model = f"groq/{result.model}"
        return result.text

