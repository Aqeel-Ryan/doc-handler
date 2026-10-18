"""HTTP client for the extraction API. The UI never imports marsa.extract;
everything goes through the same endpoints curl would use."""

import os
from typing import Any

import httpx

from marsa.api.schemas import HealthResponse, WorkflowResponse

API_URL_ENV = "MARSA_API_URL"
DEFAULT_API_URL = "http://127.0.0.1:8000"
# Jev plus the local rate limiter (config/jev.toml max_wait_seconds) can hold a request a while.
TIMEOUT = httpx.Timeout(120.0, connect=5.0)
API_UNREACHABLE = "API_UNREACHABLE"


class ApiClientError(Exception):
    def __init__(self, code: str, message: str, detail: dict[str, Any] | None = None):
        super().__init__(f"{code}: {message}")
        self.code = code
        self.message = message
        self.detail = detail or {}


def api_url() -> str:
    return (os.environ.get(API_URL_ENV) or DEFAULT_API_URL).rstrip("/")


def _client(transport: httpx.BaseTransport | None = None) -> httpx.Client:
    return httpx.Client(base_url=api_url(), timeout=TIMEOUT, transport=transport)


def _raise_for_error(response: httpx.Response) -> None:
    if response.is_success:
        return
    try:
        error = response.json()["error"]
        raise ApiClientError(error["code"], error["message"], error.get("detail"))
    except (ValueError, KeyError, TypeError):
        raise ApiClientError(
            f"HTTP_{response.status_code}", response.text[:200] or response.reason_phrase
        ) from None


def _send(method: str, path: str, transport: httpx.BaseTransport | None = None, **kwargs) -> httpx.Response:
    try:
        with _client(transport) as client:
            response = client.request(method, path, **kwargs)
    except httpx.TimeoutException:
        raise ApiClientError(API_UNREACHABLE, f"timed out waiting for {api_url()}") from None
    except httpx.TransportError as exc:
        raise ApiClientError(API_UNREACHABLE, f"could not reach {api_url()}", {"reason": str(exc)}) from None
    _raise_for_error(response)
    return response


def health(transport: httpx.BaseTransport | None = None) -> HealthResponse:
    return HealthResponse.model_validate(_send("GET", "/health", transport).json())


def extract_cutoffs(
    data: bytes, filename: str, transport: httpx.BaseTransport | None = None
) -> WorkflowResponse:
    response = _send(
        "POST", "/extract/cutoffs", transport, files={"file": (filename, data, "application/pdf")}
    )
    return WorkflowResponse.model_validate(response.json())
