"""HTTP layer over the Week 0 booking-confirmation extraction pipeline.

Run:  poetry run uvicorn marsa.api.app:app --reload   (docs at /docs)
"""

import io
from dataclasses import asdict

from fastapi import FastAPI, File, UploadFile
from typesafe_sdk import (
    TypeSafeAPIConnectionError,
    TypeSafeAPIError,
    TypeSafeAPIResponseValidationError,
    TypeSafeRateLimitError,
)

from marsa.api.errors import ApiError, ErrorCode, error_responses, install_error_handlers
from marsa.api.schemas import (
    HealthResponse,
    JevRequest,
    JevResponse,
    ReviewLabelModel,
    TextResponse,
    WorkflowResponse,
)
from marsa.extract import (
    CUTOFF_FIELDS,
    ExtractedText,
    LabelScan,
    PolNotFoundError,
    RateLimitExceeded,
    ScannedDocumentError,
    UnknownPortError,
    apply_answers,
    build_questions,
    default_carrier_terms,
    extract_document,
    find_pol_locode,
    find_pol_offset_hours,
    get_api_key,
    jev_evaluate,
    load_jev_config,
    normalise_local_datetime,
    scan_cutoff_labels,
)
from marsa.extract import review_queue
from marsa.models import CutoffSet

MAX_UPLOAD_BYTES = 20 * 1024 * 1024
PDF_MAGIC = b"%PDF-"

UPLOAD_ERRORS = (
    ErrorCode.INVALID_REQUEST,
    ErrorCode.PDF_UNREADABLE,
    ErrorCode.FILE_TOO_LARGE,
    ErrorCode.UNSUPPORTED_MEDIA_TYPE,
    ErrorCode.SCANNED_DOCUMENT,
)
JEV_ERRORS = (
    ErrorCode.JEV_UPSTREAM_ERROR,
    ErrorCode.JEV_BAD_RESPONSE,
    ErrorCode.JEV_NOT_CONFIGURED,
    ErrorCode.JEV_UNREACHABLE,
    ErrorCode.JEV_RATE_LIMITED,
)

app = FastAPI(
    title="MARSA extraction",
    description="Booking-confirmation PDF text extraction, Jev arbitration, and the "
                "full cutoff workflow. Every error uses the `{\"error\": {code, message, "
                "detail}}` envelope; see `marsa.api.errors.ErrorCode`.",
)
install_error_handlers(app)


def _read_pdf(file: UploadFile) -> ExtractedText:
    data = file.file.read(MAX_UPLOAD_BYTES + 1)
    if len(data) > MAX_UPLOAD_BYTES:
        raise ApiError(
            ErrorCode.FILE_TOO_LARGE,
            f"upload exceeds {MAX_UPLOAD_BYTES // (1024 * 1024)} MB",
            {"max_bytes": MAX_UPLOAD_BYTES},
        )
    if not data.startswith(PDF_MAGIC):
        raise ApiError(ErrorCode.UNSUPPORTED_MEDIA_TYPE, "upload is not a PDF (missing %PDF- header)")
    try:
        return extract_document(io.BytesIO(data))
    except ScannedDocumentError as exc:
        raise ApiError(ErrorCode.SCANNED_DOCUMENT, str(exc), {"char_count": exc.char_count})
    except Exception as exc:  # noqa: BLE001 — pdfminer raises a zoo of types on bad input
        raise ApiError(
            ErrorCode.PDF_UNREADABLE, "PDF could not be parsed", {"reason": type(exc).__name__}
        )


def _call_jev(text: str, questions: dict) -> tuple[str, dict]:
    """One bundled Jev call; returns (model that answered, `answers` mapping)."""
    api_key = get_api_key()
    if not api_key:
        raise ApiError(ErrorCode.JEV_NOT_CONFIGURED, "JEV_KEY not configured")
    try:
        response = jev_evaluate(text, questions, api_key)
    except RateLimitExceeded as exc:
        raise ApiError(
            ErrorCode.JEV_RATE_LIMITED,
            "Jev rate limit reached (config/jev.toml rpm); retry later",
            {"retry_after_seconds": round(exc.wait_seconds, 1)},
        )
    except TypeSafeRateLimitError as exc:
        raise ApiError(
            ErrorCode.JEV_RATE_LIMITED,
            "TypeSafe API is rate limiting this key; retry later",
            {"upstream_status": exc.status},
        )
    except TypeSafeAPIResponseValidationError as exc:
        raise ApiError(
            ErrorCode.JEV_BAD_RESPONSE,
            "TypeSafe API response was not the documented shape",
            {"field_path": exc.field_path},
        )
    except TypeSafeAPIError as exc:
        raise ApiError(
            ErrorCode.JEV_UPSTREAM_ERROR,
            f"TypeSafe API returned HTTP {exc.status}",
            {"upstream_status": exc.status},
        )
    except TypeSafeAPIConnectionError as exc:
        raise ApiError(ErrorCode.JEV_UNREACHABLE, "could not reach the TypeSafe API", {"reason": str(exc)})
    answers = response.get("answers") if isinstance(response, dict) else None
    if not isinstance(answers, dict):
        raise ApiError(ErrorCode.JEV_BAD_RESPONSE, "TypeSafe API response has no `answers` object")
    return response.get("model") or load_jev_config().model, answers


def _resolve(candidates: dict[str, list[str]], answers: dict) -> dict[str, str | None]:
    try:
        return apply_answers(candidates, answers)
    except (KeyError, TypeError, ValueError, IndexError) as exc:
        raise ApiError(
            ErrorCode.JEV_BAD_RESPONSE,
            "Jev answer did not match the question it was asked",
            {"reason": f"{type(exc).__name__}: {exc}"},
        )


def _arbitrate(
    text: str, candidates: dict[str, list[str]]
) -> tuple[str, dict, dict, dict[str, str | None]]:
    """model, questions, raw answers, resolved values. Skips Jev when nothing
    needs arbitrating (model is then the configured one)."""
    questions = build_questions(candidates)
    if not questions:
        return load_jev_config().model, questions, {}, {f: None for f in candidates}
    model, answers = _call_jev(text, questions)
    return model, questions, answers, _resolve(candidates, answers)


def _scan(text: str, carrier: str | None, source: str, document: str | None) -> LabelScan:
    """Registry-mapped candidates; unmappable labels go to the review queue."""
    scan = scan_cutoff_labels(text, carrier)
    review_queue.record(scan.review, source=source, carrier=carrier, document=document)
    return scan


def _review_models(scan: LabelScan) -> list[ReviewLabelModel]:
    return [ReviewLabelModel(**asdict(label)) for label in scan.review]


@app.get("/health", response_model=HealthResponse)
def health() -> HealthResponse:
    return HealthResponse(jev_configured=get_api_key() is not None)


@app.post(
    "/extract/text",
    response_model=TextResponse,
    responses=error_responses(*UPLOAD_ERRORS),
    summary="Extract the text layer from a PDF (no Jev call)",
)
def extract_text_endpoint(file: UploadFile = File(description="PDF with a text layer, max 20 MB")) -> TextResponse:
    extracted = _read_pdf(file)
    return TextResponse(
        filename=file.filename,
        page_count=extracted.page_count,
        char_count=len(extracted.text),
        text=extracted.text,
    )


@app.post(
    "/jev/resolve",
    response_model=JevResponse,
    responses=error_responses(ErrorCode.INVALID_REQUEST, ErrorCode.UNKNOWN_FIELD, *JEV_ERRORS),
    summary="Ask Jev to pick each cutoff from the candidates (document-local time)",
)
def jev_resolve(body: JevRequest) -> JevResponse:
    carrier, review_labels = None, []
    if body.candidates is None:
        carrier = default_carrier_terms().detect_carrier(body.text)
        scan = _scan(body.text, carrier, "api:/jev/resolve", None)
        candidates, review_labels = scan.candidates, _review_models(scan)
    else:
        unknown = sorted(set(body.candidates) - set(CUTOFF_FIELDS))
        if unknown:
            raise ApiError(
                ErrorCode.UNKNOWN_FIELD,
                f"unknown candidate field(s): {', '.join(unknown)}",
                {"unknown": unknown, "allowed": list(CUTOFF_FIELDS)},
            )
        candidates = {f: body.candidates.get(f, []) for f in CUTOFF_FIELDS}
    model, questions, answers, resolved = _arbitrate(body.text, candidates)
    return JevResponse(
        model=model,
        carrier=carrier,
        candidates=candidates,
        review_labels=review_labels,
        questions=questions,
        answers=answers,
        resolved=resolved,
    )


@app.post(
    "/extract/cutoffs",
    response_model=WorkflowResponse,
    responses=error_responses(
        *UPLOAD_ERRORS, ErrorCode.POL_NOT_FOUND, ErrorCode.UNKNOWN_PORT, *JEV_ERRORS
    ),
    summary="Full workflow: PDF → text → candidates → Jev → UTC cutoffs",
)
def extract_cutoffs(file: UploadFile = File(description="PDF with a text layer, max 20 MB")) -> WorkflowResponse:
    text = _read_pdf(file).text
    carrier = default_carrier_terms().detect_carrier(text)
    # POL before Jev, so a document we can't convert to UTC never costs a Jev call.
    try:
        locode = find_pol_locode(text, carrier)
        offset_hours = find_pol_offset_hours(text, carrier)
    except PolNotFoundError as exc:
        raise ApiError(ErrorCode.POL_NOT_FOUND, str(exc))
    except UnknownPortError as exc:
        raise ApiError(
            ErrorCode.UNKNOWN_PORT,
            str(exc),
            {"port": exc.port},
        )
    scan = _scan(text, carrier, "api:/extract/cutoffs", file.filename)
    candidates = scan.candidates
    _, _, answers, resolved = _arbitrate(text, candidates)
    cutoffs = CutoffSet.model_validate({
        field_name: normalise_local_datetime(date_str, offset_hours)
        for field_name, date_str in resolved.items()
    })
    return WorkflowResponse(
        filename=file.filename,
        carrier=carrier,
        pol_locode=locode,
        pol_utc_offset_hours=offset_hours,
        candidates=candidates,
        review_labels=_review_models(scan),
        jev_answers=answers,
        resolved_local=resolved,
        cutoffs=cutoffs,
    )
