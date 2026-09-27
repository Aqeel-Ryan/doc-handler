"""Request/response models for the extraction API."""

from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field

from marsa.models import CutoffSet

_SI = "13 Oct 2026, 06:00"
_CANDIDATES_EXAMPLE = {
    "si_cutoff_utc": [_SI],
    "vgm_cutoff_utc": ["12 Oct 2026, 10:00"],
    "cy_cutoff_utc": ["15 Oct 2026, 04:00"],
    "dg_cutoff_utc": ["08 Oct 2026, 10:00"],
    "booking_cutoff_utc": [],
}
_ANSWERS_EXAMPLE = {
    "si_cutoff_utc": {"type": "noul", "noul": 0.98},
    "vgm_cutoff_utc": {"type": "noul", "noul": 0.97},
    "cy_cutoff_utc": {"type": "noul", "noul": 0.95},
    "dg_cutoff_utc": {"type": "noul", "noul": 0.96},
}
_RESOLVED_EXAMPLE = {
    "si_cutoff_utc": _SI,
    "vgm_cutoff_utc": "12 Oct 2026, 10:00",
    "cy_cutoff_utc": "15 Oct 2026, 04:00",
    "dg_cutoff_utc": "08 Oct 2026, 10:00",
    "booking_cutoff_utc": None,
}

Candidates = dict[str, list[str]]
Resolved = dict[str, str | None]


class ReviewLabelModel(BaseModel):
    """A dated line whose label couldn't be mapped to a cutoff field. Its
    value is deliberately not in `candidates`; it's queued for review."""

    raw_label: str
    raw_value: str
    line: str
    reason: Literal["review_needed", "not_in_registry", "unknown_carrier"]
    note: str | None = None


class HealthResponse(BaseModel):
    status: str = "ok"
    jev_configured: bool


class TextResponse(BaseModel):
    filename: str | None
    page_count: int
    char_count: int
    text: str

    model_config = ConfigDict(json_schema_extra={"example": {
        "filename": "input.pdf",
        "page_count": 1,
        "char_count": 553,
        "text": "*** SYNTHETIC TEST DOCUMENT — NOT A REAL CARRIER RECORD ***\n"
                "...\nPort of Loading: Jebel Ali (AEJEA)\n...\n"
                f"Shipping Instruction (SI) Cut-off: {_SI}\n...",
    }})


class JevRequest(BaseModel):
    text: str = Field(
        min_length=1,
        description="Document text, e.g. the `text` from /extract/text. Sent to Jev as `state`.",
    )
    candidates: Candidates | None = Field(
        default=None,
        description="Optional {field: [date strings]}. Omit to have the server run "
                    "scan_cutoff_labels(text, <detected carrier>).",
    )

    model_config = ConfigDict(json_schema_extra={"example": {
        "text": f"Shipping Instruction (SI) Cut-off: {_SI}\nVGM Cut-off: 12 Oct 2026, 10:00",
        "candidates": None,
    }})


class JevResponse(BaseModel):
    model: str
    carrier: str | None = Field(
        description="Carrier detected from the text; null if the caller supplied candidates "
                    "or no single carrier matched."
    )
    candidates: Candidates
    review_labels: list[ReviewLabelModel] = Field(
        description="Dated labels the carrier registry couldn't map (empty when candidates "
                    "were supplied)."
    )
    questions: dict[str, Any] = Field(description="Exactly what was sent to Jev.")
    answers: dict[str, Any] = Field(description="Jev's raw answers, keyed by field.")
    resolved: Resolved = Field(description="Picked value per field, in document-local time.")

    model_config = ConfigDict(json_schema_extra={"example": {
        "model": "jev-latest",
        "carrier": "synthetic_test",
        "candidates": _CANDIDATES_EXAMPLE,
        "review_labels": [],
        "questions": {"si_cutoff_utc": {
            "type": "noul",
            "instructions": f"Does this text correctly state that '{_SI}' is the Shipping "
                            "Instruction (SI) cut-off time (not a different cutoff, and not "
                            "the vessel's ETD)?",
        }},
        "answers": _ANSWERS_EXAMPLE,
        "resolved": _RESOLVED_EXAMPLE,
    }})


class WorkflowResponse(BaseModel):
    filename: str | None
    carrier: str | None = Field(description="Carrier detected from the text, or null.")
    pol_locode: str
    pol_utc_offset_hours: int
    candidates: Candidates
    review_labels: list[ReviewLabelModel] = Field(
        description="Dated labels the carrier registry couldn't map. Not converted to a "
                    "cutoff; logged to the extraction-improvement queue."
    )
    jev_answers: dict[str, Any]
    resolved_local: Resolved
    cutoffs: CutoffSet

    model_config = ConfigDict(json_schema_extra={"example": {
        "filename": "input.pdf",
        "carrier": "synthetic_test",
        "pol_locode": "AEJEA",
        "pol_utc_offset_hours": 4,
        "candidates": _CANDIDATES_EXAMPLE,
        "review_labels": [],
        "jev_answers": _ANSWERS_EXAMPLE,
        "resolved_local": _RESOLVED_EXAMPLE,
        "cutoffs": {
            "si_cutoff_utc": "2026-10-13T02:00:00Z",
            "vgm_cutoff_utc": "2026-10-12T06:00:00Z",
            "cy_cutoff_utc": "2026-10-15T00:00:00Z",
            "dg_cutoff_utc": "2026-10-08T06:00:00Z",
            "booking_cutoff_utc": None,
        },
    }})
