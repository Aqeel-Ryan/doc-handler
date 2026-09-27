"""Jev via the TypeSafe System One API (typesafe-sdk), rate limited per config/jev.toml."""

import os
import threading
from functools import lru_cache
from pathlib import Path

from typesafe_sdk import RetryPolicy, TypeSafeClient

from marsa.extract.jev_config import load_jev_config
from marsa.extract.ratelimit import RateLimiter

ENV_FILE = Path(__file__).resolve().parents[3] / ".env"
API_KEY_VAR = "JEV_KEY"

_limiter: RateLimiter | None = None
_limiter_lock = threading.Lock()


def get_api_key() -> str | None:
    """JEV_KEY from the environment, else from the repo-root .env."""
    key = os.environ.get(API_KEY_VAR)
    if key:
        return key
    if ENV_FILE.exists():
        for line in ENV_FILE.read_text().splitlines():
            line = line.strip()
            if line.startswith(f"{API_KEY_VAR}="):
                key = line.split("=", 1)[1].strip()
                if key:
                    return key
    return None


def get_limiter() -> RateLimiter:
    """One limiter shared by every Jev call in the process."""
    global _limiter
    with _limiter_lock:
        if _limiter is None:
            _limiter = RateLimiter(load_jev_config().rpm)
        return _limiter


@lru_cache(maxsize=4)
def _client(api_key: str) -> TypeSafeClient:
    config = load_jev_config()
    return TypeSafeClient(
        api_key=api_key,
        model=config.model,
        timeout=config.timeout_seconds,
        retry=RetryPolicy(max_retries=config.max_retries),
    )


def jev_evaluate(state: str, questions: dict, api_key: str) -> dict:
    """One System One call; returns the response as a plain dict
    ({"model", "usage", "answers"}). Raises RateLimitExceeded if no slot is
    free within max_wait_seconds, or a typesafe_sdk error from the API.

    The SDK's own retries (429/5xx, honouring retry-after) happen inside
    system_one and don't go back through the limiter."""
    get_limiter().acquire(load_jev_config().max_wait_seconds)
    response = _client(api_key).system_one(state, questions)
    return response.model_dump(mode="json")
