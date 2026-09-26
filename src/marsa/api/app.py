"""HTTP layer over the Week 0 booking-confirmation extraction pipeline.

Run:  poetry run uvicorn marsa.api.app:app --reload   (docs at /docs)
"""

import io
import urllib.error

from fastapi import FastAPI, File, UploadFile

from marsa.api.errors import ApiError, ErrorCode, error_responses, install_error_handlers
from marsa.api.schemas import (
    HealthResponse,
    JevRequest,
    JevResponse,
    TextResponse,
    WorkflowResponse,
)
from marsa.extract import (
    FIELD_KEYWORDS,
    MODEL_ID,
    ExtractedText,
    PolNotFoundError,
    ScannedDocumentError,
    UnknownPortError,
    apply_answers,
    build_questions,
    extract_document,
    find_candidates,
    find_pol_locode,
    find_pol_offset_hours,
    get_api_key,
    jev_evaluate,
    normalise_local_datetime,
)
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


def _call_jev(text: str, questions: dict) -> dict:
    """One bundled gateway call; returns the `answers` mapping."""
    api_key = get_api_key()
    if not api_key:
        raise ApiError(ErrorCode.JEV_NOT_CONFIGURED, "AI_GATEWAY_API_KEY not configured")
    try:
        response = jev_evaluate(text, questions, api_key)
    except urllib.error.HTTPError as exc:
        raise ApiError(
            ErrorCode.JEV_UPSTREAM_ERROR,
            f"AI Gateway returned HTTP {exc.code}",
            {"upstream_status": exc.code},
        )
    except (urllib.error.URLError, TimeoutError) as exc:
        reason = getattr(exc, "reason", exc)
        raise ApiError(ErrorCode.JEV_UNREACHABLE, "could not reach the AI Gateway", {"reason": str(reason)})
    except ValueError:  # json.JSONDecodeError
        raise ApiError(ErrorCode.JEV_BAD_RESPONSE, "AI Gateway response was not JSON")
    answers = response.get("answers") if isinstance(response, dict) else None
    if not isinstance(answers, dict):
        raise ApiError(ErrorCode.JEV_BAD_RESPONSE, "AI Gateway response has no `answers` object")
    return answers


def _resolve(candidates: dict[str, list[str]], answers: dict) -> dict[str, str | None]:
    try:
        return apply_answers(candidates, answers)
    except (KeyError, TypeError, ValueError, IndexError) as exc:
        raise ApiError(
            ErrorCode.JEV_BAD_RESPONSE,
            "Jev answer did not match the question it was asked",
            {"reason": f"{type(exc).__name__}: {exc}"},
        )


def _arbitrate(text: str, candidates: dict[str, list[str]]) -> tuple[dict, dict, dict[str, str | None]]:
    """questions, raw answers, resolved values. Skips Jev when nothing needs arbitrating."""
    questions = build_questions(candidates)
    if not questions:
        return questions, {}, {f: None for f in candidates}
    answers = _call_jev(text, questions)
    return questions, answers, _resolve(candidates, answers)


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
    if body.candidates is None:
        candidates = find_candidates(body.text)
    else:
        unknown = sorted(set(body.candidates) - set(FIELD_KEYWORDS))
        if unknown:
            raise ApiError(
                ErrorCode.UNKNOWN_FIELD,
                f"unknown candidate field(s): {', '.join(unknown)}",
                {"unknown": unknown, "allowed": list(FIELD_KEYWORDS)},
            )
        candidates = {f: body.candidates.get(f, []) for f in FIELD_KEYWORDS}
    questions, answers, resolved = _arbitrate(body.text, candidates)
    return JevResponse(
        model=MODEL_ID,
        candidates=candidates,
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
    # POL before Jev, so a document we can't convert to UTC never costs a gateway call.
    try:
        locode = find_pol_locode(text)
        offset_hours = find_pol_offset_hours(text)
    except PolNotFoundError as exc:
        raise ApiError(ErrorCode.POL_NOT_FOUND, str(exc))
    except UnknownPortError as exc:
        raise ApiError(
            ErrorCode.UNKNOWN_PORT,
            str(exc),
            {"locode": exc.locode},
        )
    candidates = find_candidates(text)
    _, answers, resolved = _arbitrate(text, candidates)
    cutoffs = CutoffSet.model_validate({
        field_name: normalise_local_datetime(date_str, offset_hours)
        for field_name, date_str in resolved.items()
    })
    return WorkflowResponse(
        filename=file.filename,
        pol_locode=locode,
        pol_utc_offset_hours=offset_hours,
        candidates=candidates,
        jev_answers=answers,
        resolved_local=resolved,
        cutoffs=cutoffs,
    )
