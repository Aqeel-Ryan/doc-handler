"""UI → API client: envelope parsing and transport failures. No network."""

import httpx
import pytest

from marsa.ui import client
from marsa.ui.client import ApiClientError

from test_ui_store import WORKFLOW


def transport(status: int, body=None, text: str | None = None) -> httpx.MockTransport:
    def handler(request: httpx.Request) -> httpx.Response:
        if text is not None:
            return httpx.Response(status, text=text)
        return httpx.Response(status, json=body)
    return httpx.MockTransport(handler)


def test_extract_cutoffs_parses_workflow_response():
    seen = {}

    def handler(request: httpx.Request) -> httpx.Response:
        seen["path"] = request.url.path
        seen["body"] = request.content
        return httpx.Response(200, json=WORKFLOW)

    result = client.extract_cutoffs(b"%PDF-1.7", "input.pdf", httpx.MockTransport(handler))
    assert seen["path"] == "/extract/cutoffs"
    assert b'filename="input.pdf"' in seen["body"]
    assert result.pol_locode == "AEJEA"
    assert result.cutoffs.si_cutoff_utc.isoformat() == "2026-10-13T02:00:00+00:00"


def test_error_envelope_becomes_api_client_error():
    body = {"error": {"code": "UNKNOWN_PORT", "message": "no LOCODE", "detail": {"port": "SURABAYA"}}}
    with pytest.raises(ApiClientError) as exc:
        client.extract_cutoffs(b"%PDF-", "x.pdf", transport(422, body))
    assert exc.value.code == "UNKNOWN_PORT"
    assert exc.value.detail == {"port": "SURABAYA"}


def test_non_envelope_error_keeps_status():
    with pytest.raises(ApiClientError) as exc:
        client.health(transport(502, text="Bad Gateway"))
    assert exc.value.code == "HTTP_502"


def test_connection_error_is_unreachable():
    def handler(request):
        raise httpx.ConnectError("connection refused")

    with pytest.raises(ApiClientError) as exc:
        client.health(httpx.MockTransport(handler))
    assert exc.value.code == client.API_UNREACHABLE


def test_api_url_from_env(monkeypatch):
    monkeypatch.setenv(client.API_URL_ENV, "http://api.internal:9000/")
    assert client.api_url() == "http://api.internal:9000"
