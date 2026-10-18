"""Shipments and their extracted documents, persisted as one JSON file at
MARSA_SHIPMENTS_FILE (default var/shipments.json)."""

import os
import uuid
from datetime import date, datetime, timezone
from pathlib import Path

from pydantic import BaseModel, Field

from marsa.api.schemas import WorkflowResponse
from marsa.models.types import UtcDatetime

STORE_FILE = Path(__file__).resolve().parents[3] / "var" / "shipments.json"
STORE_ENV = "MARSA_SHIPMENTS_FILE"
BOOKING_CONFIRMATION = "Booking Confirmation"


def _now() -> datetime:
    return datetime.now(timezone.utc).replace(microsecond=0)


class Document(BaseModel):
    id: str = Field(default_factory=lambda: uuid.uuid4().hex[:12])
    doc_type: str = BOOKING_CONFIRMATION
    filename: str
    received_utc: UtcDatetime = Field(default_factory=_now)
    result: WorkflowResponse


class Shipment(BaseModel):
    job: str = Field(min_length=1)
    customer: str = Field(min_length=1)
    pol: str = ""
    pod: str = ""
    vessel: str = ""
    voyage: str = ""
    etd: date
    created_utc: UtcDatetime = Field(default_factory=_now)
    documents: list[Document] = []

    @property
    def latest(self) -> Document | None:
        """The most recently received booking confirmation — the one whose
        cutoffs the shipment shows."""
        bcs = [d for d in self.documents if d.doc_type == BOOKING_CONFIRMATION]
        return max(bcs, key=lambda d: d.received_utc) if bcs else None


class _File(BaseModel):
    shipments: list[Shipment] = []


def store_path() -> Path:
    return Path(os.environ.get(STORE_ENV) or STORE_FILE)


def load() -> list[Shipment]:
    path = store_path()
    if not path.exists():
        return []
    return _File.model_validate_json(path.read_text(encoding="utf-8")).shipments


def save(shipments: list[Shipment]) -> None:
    path = store_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(_File(shipments=shipments).model_dump_json(indent=2), encoding="utf-8")
    os.replace(tmp, path)


def get(job: str) -> Shipment | None:
    return next((s for s in load() if s.job == job), None)


def add_shipment(shipment: Shipment) -> Shipment:
    shipments = load()
    if any(s.job == shipment.job for s in shipments):
        raise ValueError(f"Job {shipment.job} already exists")
    save([shipment, *shipments])
    return shipment


def add_document(job: str, document: Document) -> Shipment:
    shipments = load()
    for shipment in shipments:
        if shipment.job == job:
            shipment.documents.append(document)
            save(shipments)
            return shipment
    raise KeyError(job)
