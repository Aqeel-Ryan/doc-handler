"""Pure view-model helpers: what the pages show, computed from stored shipments."""

from dataclasses import dataclass
from datetime import datetime, timezone

from marsa.ui.store import Document, Shipment

CUTOFF_LABELS = {
    "si_cutoff_utc": "SI cut-off",
    "vgm_cutoff_utc": "VGM cut-off",
    "cy_cutoff_utc": "CY gate-in",
    "dg_cutoff_utc": "DG cut-off",
    "booking_cutoff_utc": "Booking cut-off",
}
SOON_HOURS = 120
MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sept", "Oct", "Nov", "Dec"]


@dataclass(frozen=True)
class Cutoff:
    field: str
    label: str
    utc: datetime | None
    local_raw: str | None
    confidence: float | None
    candidate_count: int

    @property
    def unresolved(self) -> bool:
        """Candidates were found but Jev accepted none of them."""
        return self.utc is None and self.candidate_count > 0


def now_utc() -> datetime:
    return datetime.now(timezone.utc)


def fmt_date(d) -> str:
    return f"{d.day:02d} {MON[d.month - 1]} {d.year}"


def fmt_dt(d: datetime) -> str:
    return f"{d.day:02d} {MON[d.month - 1]}, {d:%H:%M}"


def fmt_offset(hours: int) -> str:
    return f"UTC{hours:+d}" if hours else "UTC"


def _confidence(answer) -> float | None:
    if isinstance(answer, dict) and isinstance(answer.get("noul"), (int, float)):
        return float(answer["noul"])
    return None


def cutoffs(doc: Document) -> list[Cutoff]:
    r = doc.result
    return [
        Cutoff(
            field=f,
            label=label,
            utc=getattr(r.cutoffs, f),
            local_raw=r.resolved_local.get(f),
            confidence=_confidence(r.jev_answers.get(f)),
            candidate_count=len(r.candidates.get(f, [])),
        )
        for f, label in CUTOFF_LABELS.items()
    ]


def needs_review(doc: Document) -> bool:
    return bool(doc.result.review_labels) or any(c.unresolved for c in cutoffs(doc))


def review_count(shipment: Shipment) -> int:
    doc = shipment.latest
    if doc is None:
        return 0
    return len(doc.result.review_labels) + sum(c.unresolved for c in cutoffs(doc))


def upcoming(shipment: Shipment, now: datetime | None = None) -> list[Cutoff]:
    """Future cutoffs from the latest booking confirmation, soonest first."""
    now = now or now_utc()
    doc = shipment.latest
    if doc is None:
        return []
    return sorted((c for c in cutoffs(doc) if c.utc and c.utc > now), key=lambda c: c.utc)


def next_cutoff(shipment: Shipment, now: datetime | None = None) -> Cutoff | None:
    future = upcoming(shipment, now)
    return future[0] if future else None
