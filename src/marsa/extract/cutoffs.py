"""Deterministic cutoff candidates + Jev arbitration + UTC normalisation.

Candidate generation is pure regex matching plus a carrier-terminology
registry lookup (registry/carrier_cutoff_terms.yaml); Jev only arbitrates
among the candidates found here (see WEEK0.md §4)."""

import re
from dataclasses import dataclass, field
from datetime import timedelta, timezone

from dateutil import parser as dateutil_parser

from marsa.extract.carrier_terms import (
    CarrierTermRegistry,
    FieldMatch,
    ReviewMatch,
    ReviewReason,
    default_carrier_terms,
)
from marsa.extract.jev import jev_evaluate
from marsa.extract.port_aliases import PortAliases, default_port_aliases

# Question label for each cutoff field. Which document labels map to which
# field is data, not code — see registry/carrier_cutoff_terms.yaml. That
# registry plus DATE_PATTERNS *is* the extraction accuracy ceiling: Jev can
# only arbitrate among candidates found here, never recover one they missed.
FIELD_LABELS: dict[str, str] = {
    "si_cutoff_utc": "Shipping Instruction (SI) cut-off",
    "vgm_cutoff_utc": "VGM cut-off",
    "cy_cutoff_utc": "CY / gate-in cut-off",
    "dg_cutoff_utc": "DG (dangerous goods) cut-off",
    "booking_cutoff_utc": "booking cut-off",
}
CUTOFF_FIELDS: tuple[str, ...] = tuple(FIELD_LABELS)

# Port of Loading LOCODE -> fixed UTC offset in hours. All cutoffs on a
# booking confirmation are expressed in POL local time. Only ports actually
# seen in the corpus need to be here; an unknown code fails loudly rather
# than guessing.
PORT_UTC_OFFSET_HOURS: dict[str, int] = {
    "AEJEA": 4,  # Jebel Ali, UAE
    "SAJED": 3,  # Jeddah, Saudi Arabia
    "QAHAM": 3,  # Hamad Port, Qatar
}

# Date/time formats seen in the corpus, tried in order. The same formats
# appear across carriers, so this isn't per-carrier yet.
DATE_PATTERNS: tuple[re.Pattern[str], ...] = (
    re.compile(r"\b\d{1,2}\s+[A-Za-z]{3,9}\s+\d{4},?\s+\d{1,2}:\d{2}\b"),  # 13 Oct 2026, 06:00
    re.compile(r"\b\d{1,2}-[A-Za-z]{3,9}-\d{4}\s+\d{1,2}:\d{2}\b"),  # 18-Sep-2026 12:00
)
POL_LOCODE_RE = re.compile(
    r"(?:Port of Loading|POL|Loading Port)[:\s]+.*?\(([A-Za-z]{5})\)", re.IGNORECASE
)
# Fallback when there's no bracketed LOCODE. Line-anchored so "ETD (POL):" and
# "Asia/Dubai (POL)" never read as the port of loading.
POL_LINE_RE = re.compile(
    r"^\s*(?:Port of Loading|POL|Loading Port)(?:\s*\(POL\))?\s*:\s*(?P<value>.+?)\s*$",
    re.IGNORECASE | re.MULTILINE,
)
CARRIER_PORT_CODE_RE = re.compile(r"\(([A-Za-z]{3})\)")


class PolNotFoundError(ValueError):
    def __init__(self):
        super().__init__("no Port of Loading found in text")


class UnknownPortError(ValueError):
    def __init__(self, port: str, hint: str = "PORT_UTC_OFFSET_HOURS"):
        self.port = port
        super().__init__(f"unknown port {port!r} — add it to {hint}")


def find_pol_locode(
    raw_text: str, carrier: str | None = None, aliases: PortAliases | None = None
) -> str:
    """A bracketed UN/LOCODE wins; otherwise resolve the printed POL through
    registry/port_aliases.yaml (carrier port code, then exact port name)."""
    match = POL_LOCODE_RE.search(raw_text)
    if match:
        return match.group(1).upper()
    line = POL_LINE_RE.search(raw_text)
    if not line:
        raise PolNotFoundError()
    aliases = aliases or default_port_aliases()
    value = line.group("value")
    code = CARRIER_PORT_CODE_RE.search(value)
    if code and (locode := aliases.by_carrier_code(carrier, code.group(1))):
        return locode
    name, _, country = re.sub(r"\([^)]*\)", "", value).partition(",")
    locode = aliases.by_name(name)
    country = country.strip().upper()
    if locode and (not country or locode[:2] == country):
        return locode
    raise UnknownPortError(value, "registry/port_aliases.yaml")


def find_pol_offset_hours(
    raw_text: str, carrier: str | None = None, aliases: PortAliases | None = None
) -> int:
    code = find_pol_locode(raw_text, carrier, aliases)
    if code not in PORT_UTC_OFFSET_HOURS:
        raise UnknownPortError(code)
    return PORT_UTC_OFFSET_HOURS[code]


@dataclass(frozen=True)
class ReviewLabel:
    """A dated line whose label couldn't be mapped to a cutoff field."""

    raw_label: str
    raw_value: str
    line: str
    reason: ReviewReason
    note: str | None = None


@dataclass(frozen=True)
class LabelScan:
    candidates: dict[str, list[str]]
    review: list[ReviewLabel] = field(default_factory=list)


def find_date(line: str) -> re.Match[str] | None:
    """The earliest date/time on the line in any known format."""
    matches = [m for p in DATE_PATTERNS if (m := p.search(line))]
    return min(matches, key=lambda m: m.start()) if matches else None


def scan_cutoff_labels(
    raw_text: str, carrier: str | None, registry: CarrierTermRegistry | None = None
) -> LabelScan:
    """Deterministic: every line with a date/time, labelled by the text before
    the date and mapped through the carrier registry. Labels the registry
    can't map are returned for review, never guessed. No model call, no I/O
    beyond the (cached) registry read."""
    registry = registry or default_carrier_terms()
    candidates: dict[str, list[str]] = {f: [] for f in CUTOFF_FIELDS}
    review: list[ReviewLabel] = []
    for line in raw_text.splitlines():
        date_match = find_date(line)
        if not date_match:
            continue
        raw_label = line[: date_match.start()].strip(" :\t")
        match = registry.lookup(carrier, raw_label)
        if isinstance(match, FieldMatch):
            candidates[f"{match.field}_utc"].append(date_match.group(0))
        elif isinstance(match, ReviewMatch):
            review.append(
                ReviewLabel(raw_label, date_match.group(0), line.strip(), match.reason, match.note)
            )
    return LabelScan(candidates=candidates, review=review)


def build_questions(candidates: dict[str, list[str]]) -> dict[str, dict]:
    """One noul (yes/no) question to grade a lone candidate, one choice question to
    pick between several. A field with zero candidates gets no question —
    it's already null."""
    questions: dict[str, dict] = {}
    for field_name, values in candidates.items():
        if not values:
            continue
        label = FIELD_LABELS[field_name]
        if len(values) == 1:
            questions[field_name] = {
                "type": "noul",
                "instructions": (
                    f"Does this text correctly state that '{values[0]}' is "
                    f"the {label} time (not a different cutoff, and not the "
                    f"vessel's ETD)?"
                ),
            }
        else:
            criteria = {f"opt_{i}": v for i, v in enumerate(values)}
            criteria["opt_none"] = "none of these is the correct value"
            questions[field_name] = {
                "type": "choice",
                "instructions": f"Which of these values is the {label} time stated in this text?",
                "criteria": criteria,
            }
    return questions


def apply_answers(
    candidates: dict[str, list[str]], answers: dict[str, dict]
) -> dict[str, str | None]:
    """Map Jev's answers back onto the candidate values. Raises KeyError /
    ValueError / TypeError if an answer isn't the shape Jev documents."""
    resolved: dict[str, str | None] = {f: None for f in candidates}
    for field_name, values in candidates.items():
        answer = answers.get(field_name)
        if answer is None or not values:  # ignore answers to questions never asked
            continue
        if answer["type"] == "noul":
            if answer["noul"] >= 0.5:
                resolved[field_name] = values[0]
        elif answer["type"] == "choice":
            choice_key = answer["choice"]
            if choice_key != "opt_none":
                resolved[field_name] = values[int(choice_key.split("_", 1)[1])]
    return resolved


def resolve_fields(
    raw_text: str, candidates: dict[str, list[str]], api_key: str
) -> dict[str, str | None]:
    """Jev arbitrates only where the deterministic step couldn't decide. All
    questions for a case are bundled into one Jev call."""
    questions = build_questions(candidates)
    if not questions:
        return {f: None for f in candidates}
    response = jev_evaluate(raw_text, questions, api_key)
    return apply_answers(candidates, response.get("answers", {}))


def normalise_local_datetime(date_str: str | None, offset_hours: int) -> str | None:
    if date_str is None:
        return None
    local_naive = dateutil_parser.parse(date_str)
    local_aware = local_naive.replace(tzinfo=timezone(timedelta(hours=offset_hours)))
    return local_aware.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
