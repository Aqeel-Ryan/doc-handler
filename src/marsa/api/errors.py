"""Error codes and the single error envelope every non-2xx response uses:

    {"error": {"code": "<ErrorCode>", "message": "...", "detail": {...} | null}}
"""

import logging
from enum import StrEnum
from typing import Any

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import BaseModel

logger = logging.getLogger("marsa.api")


class ErrorCode(StrEnum):
    INVALID_REQUEST = "INVALID_REQUEST"
    """400 — missing `file` field, malformed JSON, or body fails the schema."""
    PDF_UNREADABLE = "PDF_UNREADABLE"
    """400 — starts with %PDF- but pdfplumber can't parse it (corrupt/encrypted)."""
    FILE_TOO_LARGE = "FILE_TOO_LARGE"
    """413 — upload exceeds the size limit."""
    UNSUPPORTED_MEDIA_TYPE = "UNSUPPORTED_MEDIA_TYPE"
    """415 — upload doesn't start with %PDF-."""
    SCANNED_DOCUMENT = "SCANNED_DOCUMENT"
    """422 — near-empty text layer; needs OCR, which Week 0 doesn't do."""
    POL_NOT_FOUND = "POL_NOT_FOUND"
    """422 — no Port of Loading line in the text."""
    UNKNOWN_PORT = "UNKNOWN_PORT"
    """422 — POL not resolvable via registry/port_aliases.yaml, or its LOCODE
    isn't in PORT_UTC_OFFSET_HOURS."""
    UNKNOWN_FIELD = "UNKNOWN_FIELD"
    """422 — `candidates` has a key that isn't a cutoff field."""
    JEV_UPSTREAM_ERROR = "JEV_UPSTREAM_ERROR"
    """502 — the TypeSafe API returned a non-2xx status (after SDK retries)."""
    JEV_BAD_RESPONSE = "JEV_BAD_RESPONSE"
    """502 — the TypeSafe API answered 2xx but not in the expected shape."""
    JEV_NOT_CONFIGURED = "JEV_NOT_CONFIGURED"
    """503 — JEV_KEY is in neither the environment nor .env."""
    JEV_UNREACHABLE = "JEV_UNREACHABLE"
    """504 — network error or timeout reaching the TypeSafe API."""
    JEV_RATE_LIMITED = "JEV_RATE_LIMITED"
    """429 — no slot under the configured rpm (config/jev.toml) within
    max_wait_seconds, or TypeSafe still returned 429 after SDK retries."""
    INTERNAL_ERROR = "INTERNAL_ERROR"
    """500 — anything unhandled."""


STATUS: dict[ErrorCode, int] = {
    ErrorCode.INVALID_REQUEST: 400,
    ErrorCode.PDF_UNREADABLE: 400,
    ErrorCode.FILE_TOO_LARGE: 413,
    ErrorCode.UNSUPPORTED_MEDIA_TYPE: 415,
    ErrorCode.SCANNED_DOCUMENT: 422,
    ErrorCode.POL_NOT_FOUND: 422,
    ErrorCode.UNKNOWN_PORT: 422,
    ErrorCode.UNKNOWN_FIELD: 422,
    ErrorCode.JEV_UPSTREAM_ERROR: 502,
    ErrorCode.JEV_BAD_RESPONSE: 502,
    ErrorCode.JEV_NOT_CONFIGURED: 503,
    ErrorCode.JEV_UNREACHABLE: 504,
    ErrorCode.JEV_RATE_LIMITED: 429,
    ErrorCode.INTERNAL_ERROR: 500,
}


class ErrorBody(BaseModel):
    code: ErrorCode
    message: str
    detail: dict[str, Any] | None = None


class ErrorResponse(BaseModel):
    error: ErrorBody


class ApiError(Exception):
    def __init__(self, code: ErrorCode, message: str, detail: dict[str, Any] | None = None):
        super().__init__(message)
        self.code = code
        self.message = message
        self.detail = detail

    @property
    def status(self) -> int:
        return STATUS[self.code]


def error_responses(*codes: ErrorCode) -> dict[int | str, dict[str, Any]]:
    """OpenAPI `responses=` for a route, grouping codes by HTTP status."""
    by_status: dict[int, list[str]] = {}
    for code in (*codes, ErrorCode.INTERNAL_ERROR):
        by_status.setdefault(STATUS[code], []).append(code.value)
    return {
        status: {"model": ErrorResponse, "description": " | ".join(names)}
        for status, names in sorted(by_status.items())
    }


def _envelope(code: ErrorCode, message: str, detail: dict[str, Any] | None) -> JSONResponse:
    body = ErrorResponse(error=ErrorBody(code=code, message=message, detail=detail))
    return JSONResponse(status_code=STATUS[code], content=body.model_dump(mode="json"))


def install_error_handlers(app: FastAPI) -> None:
    @app.exception_handler(ApiError)
    async def _api_error(_: Request, exc: ApiError) -> JSONResponse:
        return _envelope(exc.code, exc.message, exc.detail)

    @app.exception_handler(RequestValidationError)
    async def _validation_error(_: Request, exc: RequestValidationError) -> JSONResponse:
        errors = [
            {"loc": list(e.get("loc", ())), "msg": e.get("msg", "")} for e in exc.errors()
        ]
        return _envelope(ErrorCode.INVALID_REQUEST, "request failed validation", {"errors": errors})

    @app.exception_handler(Exception)
    async def _unhandled(_: Request, exc: Exception) -> JSONResponse:
        logger.exception("unhandled error", exc_info=exc)
        return _envelope(ErrorCode.INTERNAL_ERROR, "internal server error", None)
