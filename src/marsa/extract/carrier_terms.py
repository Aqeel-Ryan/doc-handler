"""Carrier cutoff terminology registry (registry/carrier_cutoff_terms.yaml).

Maps a carrier's own label wording to a canonical cutoff field. Matching is
exact after case/hyphen/whitespace normalisation — never fuzzy — so an
unrecognised label falls through to `unmapped_action` (default: review)
instead of silently matching the nearest-looking known label. Override the
path with MARSA_CARRIER_TERMS."""

import os
import re
from dataclasses import dataclass, field
from functools import cache
from pathlib import Path
from typing import Literal

import yaml

CARRIER_TERMS_FILE = Path(__file__).resolve().parents[3] / "registry" / "carrier_cutoff_terms.yaml"
CARRIER_TERMS_ENV = "MARSA_CARRIER_TERMS"

CANONICAL_FIELDS = frozenset(
    {"si_cutoff", "vgm_cutoff", "cy_cutoff", "dg_cutoff", "booking_cutoff"}
)
UNMAPPED_ACTIONS = frozenset({"review", "not_applicable", "error"})
STATUSES = frozenset({"review_needed", "not_applicable"})
TAGS = frozenset({"verified", "unverified", "estimated"})
DETECT_HEADER_LINES = 5

ReviewReason = Literal["review_needed", "not_in_registry", "unknown_carrier"]


@dataclass(frozen=True)
class FieldMatch:
    field: str
    tag: str
    source: str | None = None


@dataclass(frozen=True)
class ReviewMatch:
    reason: ReviewReason
    note: str | None = None


@dataclass(frozen=True)
class NotApplicableMatch:
    note: str | None = None


TermMatch = FieldMatch | ReviewMatch | NotApplicableMatch


class UnmappedLabelError(ValueError):
    def __init__(self, carrier: str, raw_label: str):
        self.carrier = carrier
        self.raw_label = raw_label
        super().__init__(f"label {raw_label!r} is not in the {carrier!r} registry")


def normalise_label(raw: str) -> str:
    """Case-insensitive, hyphen/whitespace-insensitive, "cut off" == "cutoff".
    Parentheticals and every other word are kept — this is not fuzzy."""
    text = re.sub(r"\s+", " ", raw.casefold().replace("-", " ")).strip(" :\t")
    return re.sub(r"\bcut off\b", "cutoff", text)


@dataclass(frozen=True)
class CarrierTerms:
    terms: dict[str, TermMatch]  # normalised label -> match
    detect: tuple[re.Pattern[str], ...] = ()


@dataclass(frozen=True)
class CarrierTermRegistry:
    unmapped_action: str
    carriers: dict[str, CarrierTerms] = field(default_factory=dict)

    def term(self, carrier: str, raw_label: str) -> TermMatch | None:
        """The registry entry for this label, or None if there isn't one."""
        entry = self.carriers.get(carrier)
        return entry.terms.get(normalise_label(raw_label)) if entry else None

    def lookup(self, carrier: str | None, raw_label: str) -> TermMatch:
        if carrier is None or carrier not in self.carriers:
            return ReviewMatch("unknown_carrier", f"carrier {carrier!r} not identified in registry")
        match = self.term(carrier, raw_label)
        if match is not None:
            return match
        if self.unmapped_action == "not_applicable":
            return NotApplicableMatch("unmapped label; unmapped_action is not_applicable")
        if self.unmapped_action == "error":
            raise UnmappedLabelError(carrier, raw_label)
        return ReviewMatch("not_in_registry")

    def detect_carrier(self, text: str) -> str | None:
        """The one carrier whose header patterns match; None if zero or several do."""
        header = [line.strip() for line in text.splitlines() if line.strip()][:DETECT_HEADER_LINES]
        matched = [
            name
            for name, entry in self.carriers.items()
            if any(p.search(line) for p in entry.detect for line in header)
        ]
        return matched[0] if len(matched) == 1 else None


def _parse_term(where: str, raw: dict) -> tuple[str, TermMatch]:
    if not isinstance(raw, dict) or not isinstance(raw.get("label"), str) or not raw["label"].strip():
        raise ValueError(f"{where}: every term needs a non-empty string `label`")
    unknown = set(raw) - {"label", "field", "status", "tag", "source", "note"}
    if unknown:
        raise ValueError(f"{where}: unknown term key(s) {sorted(unknown)}")
    tag = raw.get("tag")
    if tag not in TAGS:
        raise ValueError(f"{where}: tag must be one of {sorted(TAGS)}, got {tag!r}")
    field_name, status, note = raw.get("field"), raw.get("status"), raw.get("note")
    note = note.strip() if isinstance(note, str) else note
    if field_name is not None:
        if field_name not in CANONICAL_FIELDS:
            raise ValueError(f"{where}: field must be one of {sorted(CANONICAL_FIELDS)} or null, got {field_name!r}")
        if status is not None:
            raise ValueError(f"{where}: `status` is only allowed when field is null")
        match: TermMatch = FieldMatch(field_name, tag, raw.get("source"))
    elif status == "review_needed":
        match = ReviewMatch("review_needed", note)
    elif status == "not_applicable":
        match = NotApplicableMatch(note)
    else:
        raise ValueError(f"{where}: field is null, so status must be one of {sorted(STATUSES)}, got {status!r}")
    return normalise_label(raw["label"]), match


def _mapping(match: TermMatch) -> tuple[str, str | None]:
    if isinstance(match, FieldMatch):
        return ("field", match.field)
    if isinstance(match, ReviewMatch):
        return ("review", match.reason)
    return ("not_applicable", None)


def _parse_carrier(path: Path, name: str, raw: dict) -> CarrierTerms:
    where = f"{path}: carriers.{name}"
    if not isinstance(raw, dict):
        raise ValueError(f"{where} must be a mapping")
    unknown = set(raw) - {"terms", "detect", "note"}
    if unknown:
        raise ValueError(f"{where}: unknown key(s) {sorted(unknown)}")
    detect = []
    for pattern in raw.get("detect") or []:
        try:
            detect.append(re.compile(pattern, re.IGNORECASE))
        except (re.error, TypeError) as exc:
            raise ValueError(f"{where}.detect: invalid regex {pattern!r}: {exc}") from None
    terms: dict[str, TermMatch] = {}
    for i, raw_term in enumerate(raw.get("terms") or []):
        key, match = _parse_term(f"{where}.terms[{i}]", raw_term)
        if key in terms:
            # Same label spelled twice is fine (first entry's provenance wins);
            # the same label mapped two different ways is not.
            if _mapping(terms[key]) != _mapping(match):
                raise ValueError(f"{where}.terms[{i}]: label {raw_term['label']!r} conflicts with an earlier entry")
            continue
        terms[key] = match
    return CarrierTerms(terms=terms, detect=tuple(detect))


def load_carrier_terms(path: Path) -> CarrierTermRegistry:
    """Parse and validate one registry file. Bad data fails loudly rather than
    degrading into a guessed mapping."""
    if not path.exists():
        raise FileNotFoundError(f"carrier terms registry not found: {path}")
    data = yaml.safe_load(path.read_text()) or {}
    action = data.get("unmapped_action", "review")
    if action not in UNMAPPED_ACTIONS:
        raise ValueError(f"{path}: unmapped_action must be one of {sorted(UNMAPPED_ACTIONS)}, got {action!r}")
    carriers = data.get("carriers") or {}
    if not isinstance(carriers, dict):
        raise ValueError(f"{path}: `carriers` must be a mapping")
    return CarrierTermRegistry(
        unmapped_action=action,
        carriers={str(name).lower(): _parse_carrier(path, name, raw) for name, raw in carriers.items()},
    )


@cache
def default_carrier_terms() -> CarrierTermRegistry:
    """The process-wide registry, read once."""
    return load_carrier_terms(Path(os.environ.get(CARRIER_TERMS_ENV) or CARRIER_TERMS_FILE))
