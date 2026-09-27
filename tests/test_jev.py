"""Jev client wiring: key lookup, and that every call passes through the limiter."""

from pathlib import Path

import pytest

from marsa.extract import jev as jev_module
from marsa.extract.ratelimit import RateLimitExceeded


def test_api_key_from_env(monkeypatch):
    monkeypatch.setenv("JEV_KEY", "from-env")
    assert jev_module.get_api_key() == "from-env"


def test_api_key_from_env_file(monkeypatch, tmp_path):
    monkeypatch.delenv("JEV_KEY", raising=False)
    env_file = tmp_path / ".env"
    env_file.write_text("AI_GATEWAY_API_KEY=old\nJEV_KEY= from-file \n")
    monkeypatch.setattr(jev_module, "ENV_FILE", env_file)
    assert jev_module.get_api_key() == "from-file"


def test_api_key_missing(monkeypatch):
    monkeypatch.delenv("JEV_KEY", raising=False)
    monkeypatch.setattr(jev_module, "ENV_FILE", Path("/nonexistent/.env"))
    assert jev_module.get_api_key() is None


def test_evaluate_blocked_by_limiter_never_calls_api(monkeypatch):
    class FullLimiter:
        def acquire(self, max_wait):
            raise RateLimitExceeded(99.0)

    def no_client(_):
        raise AssertionError("API must not be called when the limiter rejects")

    monkeypatch.setattr(jev_module, "get_limiter", lambda: FullLimiter())
    monkeypatch.setattr(jev_module, "_client", no_client)
    with pytest.raises(RateLimitExceeded):
        jev_module.jev_evaluate("text", {"q": {"type": "noul"}}, "key")


def test_evaluate_returns_plain_dict(monkeypatch):
    from typesafe_sdk import SystemOneResponse

    acquired = []

    class Limiter:
        def acquire(self, max_wait):
            acquired.append(max_wait)

    class Client:
        def system_one(self, state, questions):
            return SystemOneResponse.model_validate({
                "model": "jev-1.13",
                "usage": {"input_tokens": 10, "output_tokens": 1},
                "answers": {"q": {"type": "noul", "noul": 0.9}},
            })

    monkeypatch.setattr(jev_module, "get_limiter", lambda: Limiter())
    monkeypatch.setattr(jev_module, "_client", lambda _: Client())
    result = jev_module.jev_evaluate("text", {"q": {"type": "noul"}}, "key")
    assert result["answers"] == {"q": {"type": "noul", "noul": 0.9}}
    assert result["model"] == "jev-1.13"
    assert acquired == [30.0]
