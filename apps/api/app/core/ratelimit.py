from __future__ import annotations

import threading
import time
from collections import defaultdict, deque
from typing import Callable

from starlette.middleware.base import BaseHTTPMiddleware
from starlette.requests import Request
from starlette.responses import JSONResponse

from app.core.config import get_settings


class _MemoryLimiter:
    def __init__(self):
        self._hits: dict[str, deque] = defaultdict(deque)
        self._lock = threading.Lock()

    def allow(self, key: str, limit: int, window: int = 60) -> tuple[bool, int]:
        now = time.time()
        with self._lock:
            q = self._hits[key]
            while q and q[0] <= now - window:
                q.popleft()
            if len(q) >= limit:
                retry = max(1, int(q[0] + window - now) + 1)
                return False, retry
            q.append(now)
            return True, 0

    def reset(self):
        with self._lock:
            self._hits.clear()


class _RedisLimiter:
    def __init__(self, url: str):
        import redis

        self.client = redis.Redis.from_url(url, socket_connect_timeout=1, socket_timeout=1, decode_responses=True)

    def allow(self, key: str, limit: int, window: int = 60) -> tuple[bool, int]:
        bucket = f"rl:{key}:{int(time.time() // window)}"
        pipe = self.client.pipeline()
        pipe.incr(bucket)
        pipe.expire(bucket, window + 1)
        count, _ = pipe.execute()
        if int(count) > limit:
            return False, window
        return True, 0


_memory = _MemoryLimiter()
_redis = None
_redis_checked = False


def reset_rate_limits():
    _memory.reset()


def _limiter():
    global _redis, _redis_checked
    settings = get_settings()
    if _redis_checked:
        return _redis or _memory
    _redis_checked = True
    if settings.redis_url:
        try:
            candidate = _RedisLimiter(settings.redis_url)
            candidate.client.ping()
            _redis = candidate
        except Exception:
            _redis = None
    return _redis or _memory


def reset_limiter_backend():
    global _redis, _redis_checked
    _redis = None
    _redis_checked = False


def _client_ip(request: Request) -> str:
    forwarded = request.headers.get("x-forwarded-for")
    if forwarded:
        return forwarded.split(",")[0].strip()
    return request.client.host if request.client else "unknown"


class RateLimitMiddleware(BaseHTTPMiddleware):
    """IP-based sliding window limits with stricter buckets for auth and AI endpoints."""

    async def dispatch(self, request: Request, call_next: Callable):
        settings = get_settings()
        if not settings.rate_limit_enabled or request.method == "OPTIONS":
            return await call_next(request)
        path = request.url.path
        if not path.startswith(settings.api_v1_prefix):
            return await call_next(request)
        ip = _client_ip(request)
        if path.endswith("/auth/login") or path.endswith("/auth/register") or path.endswith("/auth/mfa/verify"):
            limit, bucket = 25, f"auth:{ip}"
        elif "/ai/" in path and request.method == "POST":
            limit, bucket = 40, f"ai:{ip}"
        elif request.method in {"POST", "PUT", "PATCH", "DELETE"}:
            limit, bucket = 120, f"write:{ip}"
        else:
            limit, bucket = max(settings.rate_limit_per_minute, 60), f"api:{ip}"
        allowed, retry = _limiter().allow(bucket, limit, 60)
        if not allowed:
            return JSONResponse(
                status_code=429,
                content={"detail": {"code": "rate_limited", "message": "Too many requests. Please slow down and retry shortly."}},
                headers={"Retry-After": str(retry or 60)},
            )
        response = await call_next(request)
        response.headers.setdefault("X-Content-Type-Options", "nosniff")
        response.headers.setdefault("X-Frame-Options", "DENY")
        response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
        response.headers.setdefault("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
        return response
