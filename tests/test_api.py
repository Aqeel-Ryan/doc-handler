"""API contract tests. Jev is always mocked — no network in CI."""

import io
import json
from pathlib import Path

import httpx2
import pytest
from fastapi.testclient import TestClient
from typesafe_sdk import (
    TypeSafeAPIConnectionError,
    TypeSafeAPIResponseValidationError,
    TypeSafeAPITimeoutError,
    TypeSafeAuthenticationError,
    TypeSafeInternalServerError,
    TypeSafeRateLimitError,
)

from marsa.api import app as app_module
from marsa.api.app import MAX_UPLOAD_BYTES, app
from marsa.extract import jev as jev_module
from marsa.extract.ratelimit import RateLimitExceeded

CASE_01 = Path(__file__).parent.parent / "fixtures" / "booking_confirmations" / "synthetic_test" / "case_01"
CUTOFF_FIELDS = ["si_cutoff_utc", "vgm_cutoff_utc", "cy_cutoff_utc", "dg_cutoff_utc", "booking_cutoff_utc"]

ALL_YES = {
    f: {"type": "noul", "noul": 0.97}
    for f in ["si_cutoff_utc", "vgm_cutoff_utc", "cy_cutoff_utc", "dg_cutoff_utc"]
}
TEXT = (
    "*** SYNTHETIC TEST DOCUMENT — NOT A REAL CARRIER RECORD ***\n"
    "Port of Loading: Jebel Ali (AEJEA)\n"
    "Shipping Instruction (SI) Cut-off: 13 Oct 2026, 06:00\n"
    "VGM Cut-off: 12 Oct 2026, 10:00\n"
)

# The MSC fixture's text, inlined so the test doesn't depend on the gitignored PDF.
MSC_TEXT = (
    "MSC\n"
    "Mediterranean Shipping Company BOOKING CONFIRMATION\n"
    "Port of Loading: JEBEL ALI (JEA)\n"
    "Port of Discharge: JEDDAH (JED)\n"
    "Estimated Departure: 20-Sep-2026\n"
    "CLOSING TIMES\n"
    "Closing Event Local Date/Time Location\n"
    "Shipping Instruction Closing 18-Sep-2026 12:00 Jebel Ali\n"
    "VGM Submission Closing 18-Sep-2026 16:00 Jebel Ali\n"
    "Full Container Delivery (Gate-in) 19-Sep-2026 10:00 Jebel Ali\n"
    "Vessel Closing 20-Sep-2026 20:00 Jebel Ali\n"
)

NO_HEADERS = httpx2.Headers()

client = TestClient(app)


@pytest.fixture
def api_key(monkeypatch):
    monkeypatch.setattr(app_module, "get_api_key", lambda: "test-key")


@pytest.fixture
def jev(monkeypatch, api_key):
    """Replace the gateway call; set `.response` or `.raises` per test."""

    class FakeJev:
        response: object = {"answers": ALL_YES}
        raises: Exception | None = None
        calls: list = []

        def __call__(self, state, questions, key):
            self.calls.append(questions)
            if self.raises:
                raise self.raises
            return self.response

    fake = FakeJev()
    fake.calls = []
    monkeypatch.setattr(app_module, "jev_evaluate", fake)
    return fake


def upload(path_or_bytes, name="input.pdf"):
    data = path_or_bytes.read_bytes() if isinstance(path_or_bytes, Path) else path_or_bytes
    return {"file": (name, io.BytesIO(data), "application/pdf")}


def error_code(response):
    return response.json()["error"]["code"]


def test_health():
    response = client.get("/health")
    assert response.status_code == 200
    assert response.json()["status"] == "ok"


# --- /extract/text ---

def test_extract_text():
    response = client.post("/extract/text", files=upload(CASE_01 / "input.pdf"))
    assert response.status_code == 200
    body = response.json()
    assert body["page_count"] == 1
    assert body["char_count"] == len(body["text"])
    assert "Port of Loading: Jebel Ali (AEJEA)" in body["text"]


def test_extract_text_rejects_non_pdf():
    response = client.post("/extract/text", files=upload(b"hello", name="x.txt"))
    assert response.status_code == 415
    assert error_code(response) == "UNSUPPORTED_MEDIA_TYPE"


def test_extract_text_rejects_corrupt_pdf():
    response = client.post("/extract/text", files=upload(b"%PDF-1.7 not really"))
    assert response.status_code == 400
    assert error_code(response) == "PDF_UNREADABLE"


def test_extract_text_rejects_oversize_upload():
    response = client.post("/extract/text", files=upload(b"%PDF-" + b"0" * MAX_UPLOAD_BYTES))
    assert response.status_code == 413
    assert error_code(response) == "FILE_TOO_LARGE"


def test_extract_text_missing_file_field():
    response = client.post("/extract/text")
    assert response.status_code == 400
    assert error_code(response) == "INVALID_REQUEST"


def test_extract_text_scanned_document(monkeypatch):
    from marsa.extract.textlayer import ScannedDocumentError

    def scanned(_):
        raise ScannedDocumentError(12)

    monkeypatch.setattr(app_module, "extract_document", scanned)
    response = client.post("/extract/text", files=upload(CASE_01 / "input.pdf"))
    assert response.status_code == 422
    assert error_code(response) == "SCANNED_DOCUMENT"
    assert response.json()["error"]["detail"] == {"char_count": 12}


# --- /jev/resolve ---

def test_jev_resolve_builds_candidates(jev):
    response = client.post("/jev/resolve", json={"text": TEXT})
    assert response.status_code == 200
    body = response.json()
    assert body["candidates"]["si_cutoff_utc"] == ["13 Oct 2026, 06:00"]
    assert body["resolved"]["si_cutoff_utc"] == "13 Oct 2026, 06:00"
    assert body["resolved"]["vgm_cutoff_utc"] == "12 Oct 2026, 10:00"
    assert body["resolved"]["booking_cutoff_utc"] is None
    assert set(body["questions"]) == {"si_cutoff_utc", "vgm_cutoff_utc"}
    assert {q["type"] for q in body["questions"].values()} == {"noul"}
    assert body["model"] == "jev-latest"  # fake response has no model; falls back to config
    assert body["carrier"] == "synthetic_test"
    assert body["review_labels"] == []


def test_jev_resolve_unknown_carrier_queues_every_label(jev):
    text = TEXT.split("\n", 1)[1]  # drop the header that identifies the carrier
    response = client.post("/jev/resolve", json={"text": text})
    assert response.status_code == 200
    body = response.json()
    assert body["carrier"] is None
    assert all(v == [] for v in body["candidates"].values())
    assert {r["reason"] for r in body["review_labels"]} == {"unknown_carrier"}
    assert len(body["review_labels"]) == 2
    assert jev.calls == []


def test_jev_resolve_reports_answering_model(jev):
    jev.response = {"model": "jev-1.13", "answers": ALL_YES}
    response = client.post("/jev/resolve", json={"text": TEXT})
    assert response.json()["model"] == "jev-1.13"


def test_jev_resolve_explicit_candidates_choice(jev):
    jev.response = {"answers": {"si_cutoff_utc": {"type": "choice", "choice": "opt_1"}}}
    response = client.post("/jev/resolve", json={
        "text": TEXT, "candidates": {"si_cutoff_utc": ["12 Oct 2026, 10:00", "13 Oct 2026, 06:00"]},
    })
    assert response.status_code == 200
    body = response.json()
    assert body["resolved"]["si_cutoff_utc"] == "13 Oct 2026, 06:00"
    assert set(body["candidates"]) == set(CUTOFF_FIELDS)
    assert body["carrier"] is None
    assert body["review_labels"] == []


def test_jev_resolve_no_candidates_skips_jev(jev):
    response = client.post("/jev/resolve", json={"text": "nothing to see here"})
    assert response.status_code == 200
    assert response.json()["questions"] == {}
    assert jev.calls == []


def test_jev_resolve_unknown_field(jev):
    response = client.post("/jev/resolve", json={"text": TEXT, "candidates": {"eta": []}})
    assert response.status_code == 422
    assert error_code(response) == "UNKNOWN_FIELD"


def test_jev_resolve_empty_text():
    response = client.post("/jev/resolve", json={"text": ""})
    assert response.status_code == 400
    assert error_code(response) == "INVALID_REQUEST"


def test_jev_not_configured(monkeypatch):
    monkeypatch.delenv("JEV_KEY", raising=False)
    monkeypatch.setattr(jev_module, "ENV_FILE", Path("/nonexistent/.env"))
    response = client.post("/jev/resolve", json={"text": TEXT})
    assert response.status_code == 503
    assert error_code(response) == "JEV_NOT_CONFIGURED"


@pytest.mark.parametrize(
    ("raises", "response", "status", "code"),
    [
        (RateLimitExceeded(5.0), None, 429, "JEV_RATE_LIMITED"),
        (TypeSafeRateLimitError(429, None, NO_HEADERS), None, 429, "JEV_RATE_LIMITED"),
        (TypeSafeInternalServerError(529, None, NO_HEADERS), None, 502, "JEV_UPSTREAM_ERROR"),
        (TypeSafeAPIConnectionError("connection refused"), None, 504, "JEV_UNREACHABLE"),
        (TypeSafeAPITimeoutError(30.0), None, 504, "JEV_UNREACHABLE"),
        (TypeSafeAPIResponseValidationError(200, {}, NO_HEADERS, "answers"), None, 502, "JEV_BAD_RESPONSE"),
        (None, {}, 502, "JEV_BAD_RESPONSE"),
        (None, {"answers": {"si_cutoff_utc": {"type": "noul"}}}, 502, "JEV_BAD_RESPONSE"),
    ],
)
def test_jev_failures(jev, raises, response, status, code):
    jev.raises = raises
    jev.response = response
    result = client.post("/jev/resolve", json={"text": TEXT})
    assert result.status_code == status
    assert error_code(result) == code


def test_jev_upstream_status_in_detail(jev):
    jev.raises = TypeSafeAuthenticationError(401, None, NO_HEADERS)
    response = client.post("/jev/resolve", json={"text": TEXT})
    assert response.json()["error"]["detail"] == {"upstream_status": 401}


def test_jev_local_rate_limit_detail(jev):
    jev.raises = RateLimitExceeded(12.34)
    response = client.post("/jev/resolve", json={"text": TEXT})
    assert response.json()["error"]["detail"] == {"retry_after_seconds": 12.3}


# --- /extract/cutoffs ---

def test_extract_cutoffs_matches_expected(jev):
    response = client.post("/extract/cutoffs", files=upload(CASE_01 / "input.pdf"))
    assert response.status_code == 200
    body = response.json()
    expected = json.loads((CASE_01 / "expected.json").read_text())
    assert body["pol_locode"] == "AEJEA"
    assert body["pol_utc_offset_hours"] == 4
    assert body["carrier"] == "synthetic_test"
    assert body["review_labels"] == []
    assert body["cutoffs"] == {f: expected[f] for f in CUTOFF_FIELDS}


def test_extract_cutoffs_msc_carrier_port_code_and_vessel_closing(monkeypatch, jev, review_queue_file):
    from marsa.extract.textlayer import ExtractedText

    monkeypatch.setattr(app_module, "extract_document", lambda _: ExtractedText(MSC_TEXT, 1))
    response = client.post("/extract/cutoffs", files=upload(CASE_01 / "input.pdf"))
    assert response.status_code == 200
    body = response.json()
    assert body["carrier"] == "msc"
    assert body["pol_locode"] == "AEJEA"  # from MSC's "(JEA)" via registry/port_aliases.yaml
    assert body["cutoffs"] == {
        "si_cutoff_utc": "2026-09-18T08:00:00Z",
        "vgm_cutoff_utc": "2026-09-18T12:00:00Z",
        "cy_cutoff_utc": "2026-09-19T06:00:00Z",
        "dg_cutoff_utc": None,
        "booking_cutoff_utc": None,
    }
    # Vessel Closing is ambiguous across fixtures: surfaced, never mapped.
    assert [(r["raw_label"], r["reason"]) for r in body["review_labels"]] == [
        ("Vessel Closing", "review_needed")
    ]
    queued = [json.loads(line) for line in review_queue_file.read_text().splitlines()]
    assert [(q["raw_label"], q["source"], q["carrier"]) for q in queued] == [
        ("Vessel Closing", "api:/extract/cutoffs", "msc")
    ]


@pytest.mark.parametrize(
    ("text", "code"),
    [
        ("no port of loading anywhere\n" * 10, "POL_NOT_FOUND"),
        ("Port of Loading: Rotterdam (NLRTM)\n" * 5, "UNKNOWN_PORT"),
        ("Port of Loading: ROTTERDAM, NL\n" * 5, "UNKNOWN_PORT"),
    ],
)
def test_extract_cutoffs_pol_errors_skip_jev(monkeypatch, jev, text, code):
    from marsa.extract.textlayer import ExtractedText

    monkeypatch.setattr(app_module, "extract_document", lambda _: ExtractedText(text, 1))
    response = client.post("/extract/cutoffs", files=upload(CASE_01 / "input.pdf"))
    assert response.status_code == 422
    assert error_code(response) == code
    assert jev.calls == []


def test_unhandled_error_uses_envelope(monkeypatch):
    def boom(*_):
        raise RuntimeError("secret internals")

    monkeypatch.setattr(app_module, "scan_cutoff_labels", boom)
    safe_client = TestClient(app, raise_server_exceptions=False)
    response = safe_client.post("/jev/resolve", json={"text": TEXT})
    assert response.status_code == 500
    assert response.json() == {
        "error": {"code": "INTERNAL_ERROR", "message": "internal server error", "detail": None}
    }
