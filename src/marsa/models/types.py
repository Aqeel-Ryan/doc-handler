"""Reusable constrained types for extracted document values."""

import re
from datetime import datetime, timezone
from typing import Annotated, Any

from pydantic import BeforeValidator, PlainSerializer, StringConstraints

UTC_FORMAT = "%Y-%m-%dT%H:%M:%SZ"
_UTC_STRING_RE = re.compile(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$")


def _to_utc(value: Any) -> datetime:
    """Accept exactly one string form (YYYY-MM-DDTHH:MM:SSZ) so hand labels
    and pipeline output never drift into equivalent-but-different spellings.
    Aware datetimes are converted to UTC; naive ones are rejected, because an
    implicit timezone on a cutoff is how sailings get missed (PLAN.md §6.3)."""
    if isinstance(value, str):
        if not _UTC_STRING_RE.match(value):
            raise ValueError(f"must be a UTC timestamp formatted YYYY-MM-DDTHH:MM:SSZ, got {value!r}")
        return datetime.strptime(value, UTC_FORMAT).replace(tzinfo=timezone.utc)
    if isinstance(value, datetime):
        if value.tzinfo is None or value.utcoffset() is None:
            raise ValueError("naive datetime: timezone must be explicit")
        return value.astimezone(timezone.utc)
    raise ValueError(f"expected a UTC timestamp string or aware datetime, got {type(value).__name__}")


UtcDatetime = Annotated[
    datetime,
    BeforeValidator(_to_utc),
    PlainSerializer(lambda d: d.strftime(UTC_FORMAT), return_type=str, when_used="json"),
]


def _strip_upper(value: Any) -> Any:
    # Runs before the pattern check; StringConstraints' own strip/upper don't.
    return value.strip().upper() if isinstance(value, str) else value


VesselName = Annotated[str, BeforeValidator(_strip_upper), StringConstraints(min_length=1)]

VoyageNumber = Annotated[
    str, BeforeValidator(_strip_upper), StringConstraints(pattern=r"^[A-Z0-9]{1,10}$")
]
