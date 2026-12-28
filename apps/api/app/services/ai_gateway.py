from __future__ import annotations

import time
from dataclasses import dataclass

import httpx
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.security import decrypt_secret
from app.models.ai import AIProvider
from app.services.embeddings import estimate_tokens


class AIProviderError(Exception):
    def __init__(self, message: str):
        super().__init__(message)
        self.message = message


@dataclass
class LLMResult:
    content: str
    provider: str
    model: str
    prompt_tokens: int
    completion_tokens: int
    total_tokens: int
    cost_estimate: float
    latency_ms: int
    status: str = "success"
    error: str | None = None


def provider_api_key(provider: AIProvider) -> str | None:
    key = decrypt_secret(provider.api_key_encrypted)
    if not key and provider.name == "openrouter":
        key = get_settings().openrouter_api_key or None
    return key


def provider_is_configured(provider: AIProvider | None) -> bool:
    if provider is None or not provider.is_active:
        return False
    if provider.provider_type == "local_deterministic":
        return True
    return bool(provider_api_key(provider) and (provider.base_url or get_settings().openrouter_base_url) and (provider.default_model or get_settings().openrouter_default_model))


def call_remote(
    provider: AIProvider,
    messages: list[dict],
    *,
    temperature: float | None = None,
    max_tokens: int | None = None,
    json_mode: bool = False,
) -> LLMResult:
    """Call an OpenRouter-compatible chat completions endpoint with model fallback."""
    settings = get_settings()
    api_key = provider_api_key(provider)
    if not api_key:
        raise AIProviderError("Provider API key is not configured.")
    base = (provider.base_url or settings.openrouter_base_url).rstrip("/")
    headers = {
        "Authorization": f"Bearer {api_key}",
        "Content-Type": "application/json",
        "HTTP-Referer": settings.web_url,
        "X-Title": "AUST Innovation Ecosystem",
    }
    models: list[str] = []
    primary = provider.default_model or settings.openrouter_default_model
    if primary:
        models.append(primary)
    if provider.fallback_model and provider.fallback_model not in models:
        models.append(provider.fallback_model)
    if not models:
        raise AIProviderError("No model is configured for this provider.")

    last_error = "Unknown provider error"
    for model in models:
        payload: dict = {
            "model": model,
            "messages": messages,
            "temperature": provider.temperature if temperature is None else temperature,
            "max_tokens": max_tokens or provider.max_output_tokens or 1200,
        }
        if json_mode:
            payload["response_format"] = {"type": "json_object"}
        started = time.perf_counter()
        try:
            with httpx.Client(timeout=60.0) as client:
                resp = client.post(f"{base}/chat/completions", headers=headers, json=payload)
            latency_ms = int((time.perf_counter() - started) * 1000)
            if resp.status_code >= 400:
                last_error = f"Provider returned HTTP {resp.status_code}: {resp.text[:240]}"
                continue
            data = resp.json()
            choices = data.get("choices") or []
            content = (choices[0].get("message", {}).get("content") if choices else "") or ""
            if not content.strip():
                last_error = "Provider returned an empty response."
                continue
            usage = data.get("usage") or {}
            prompt_tokens = int(usage.get("prompt_tokens") or sum(estimate_tokens(m.get("content", "")) for m in messages))
            completion_tokens = int(usage.get("completion_tokens") or estimate_tokens(content))
            total_tokens = int(usage.get("total_tokens") or (prompt_tokens + completion_tokens))
            cost = round(
                prompt_tokens / 1_000_000 * (provider.input_cost_per_million or 0.0)
                + completion_tokens / 1_000_000 * (provider.output_cost_per_million or 0.0),
                6,
            )
            return LLMResult(
                content=content.strip(), provider=provider.name, model=model, prompt_tokens=prompt_tokens,
                completion_tokens=completion_tokens, total_tokens=total_tokens, cost_estimate=cost, latency_ms=latency_ms,
            )
        except Exception as exc:  # network/timeout/parse errors → try next model
            last_error = f"{type(exc).__name__}: {str(exc)[:200]}"
            continue
    raise AIProviderError(last_error)


def get_default_provider(db: Session) -> AIProvider:
    from app.core.settings_service import get_setting

    name = get_setting(db, "ai.default_provider") or "local"
    provider = db.query(AIProvider).filter(AIProvider.name == name, AIProvider.is_active.is_(True)).first()
    if provider is None:
        provider = db.query(AIProvider).filter(AIProvider.is_default.is_(True), AIProvider.is_active.is_(True)).first()
    if provider is None:
        provider = db.query(AIProvider).filter(AIProvider.name == "local").first()
    if provider is None:
        provider = db.query(AIProvider).filter(AIProvider.is_active.is_(True)).first()
    if provider is None:
        raise AIProviderError("No AI provider is configured. Run the seed command or configure one in administration.")
    return provider


def provider_public(provider: AIProvider) -> dict:
    return {
        "id": str(provider.id),
        "name": provider.name,
        "provider_type": provider.provider_type,
        "base_url": provider.base_url,
        "default_model": provider.default_model,
        "fallback_model": provider.fallback_model,
        "is_default": provider.is_default,
        "is_active": provider.is_active,
        "max_output_tokens": provider.max_output_tokens,
        "temperature": provider.temperature,
        "monthly_token_budget": provider.monthly_token_budget,
        "monthly_tokens_used": provider.monthly_tokens_used,
        "input_cost_per_million": provider.input_cost_per_million,
        "output_cost_per_million": provider.output_cost_per_million,
        "has_api_key": bool(provider.api_key_encrypted or (provider.name == "openrouter" and get_settings().openrouter_api_key)),
        "configured": provider_is_configured(provider),
        "config": provider.config or {},
    }
