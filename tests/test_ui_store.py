"""UI persistence and view-model helpers. No network."""

from datetime import date, datetime, timezone

import pytest

from marsa.api.schemas import WorkflowResponse
from marsa.ui import derive, store
from marsa.ui.store import Document, Shipment

WORKFLOW = {
    "filename": "input.pdf",
    "carrier": "synthetic_test",
    "pol_locode": "AEJEA",
    "pol_utc_offset_hours": 4,
    "candidates": {
        "si_cutoff_utc": ["13 Oct 2026, 06:00"],
        "vgm_cutoff_utc": ["12 Oct 2026, 10:00"],
        "cy_cutoff_utc": ["15 Oct 2026, 04:00"],
        "dg_cutoff_utc": ["08 Oct 2026, 10:00"],
        "booking_cutoff_utc": [],
    },
    "review_labels": [],
    "jev_answers": {"si_cutoff_utc": {"type": "noul", "noul": 0.98}},
    "resolved_local": {
        "si_cutoff_utc": "13 Oct 2026, 06:00",
        "vgm_cutoff_utc": "12 Oct 2026, 10:00",
        "cy_cutoff_utc": "15 Oct 2026, 04:00",
        "dg_cutoff_utc": None,
        "booking_cutoff_utc": None,
    },
    "cutoffs": {
        "si_cutoff_utc": "2026-10-13T02:00:00Z",
        "vgm_cutoff_utc": "2026-10-12T06:00:00Z",
        "cy_cutoff_utc": "2026-10-15T00:00:00Z",
        "dg_cutoff_utc": None,
        "booking_cutoff_utc": None,
    },
}


@pytest.fixture(autouse=True)
def store_file(tmp_path, monkeypatch):
    path = tmp_path / "shipments.json"
    monkeypatch.setenv(store.STORE_ENV, str(path))
    return path


def shipment(job="MRS-4471") -> Shipment:
    return Shipment(job=job, customer="ABC Trading LLC", pol="Jebel Ali", pod="Nhava Sheva",
                    vessel="MAERSK KOWLOON", voyage="441W", etd=date(2026, 10, 15))


def document(**overrides) -> Document:
    return Document(filename="input.pdf", result=WorkflowResponse.model_validate({**WORKFLOW, **overrides}))


def test_missing_file_loads_empty(store_file):
    assert not store_file.exists()
    assert store.load() == []


def test_round_trip_keeps_utc_cutoffs(store_file):
    store.add_shipment(shipment())
    store.add_document("MRS-4471", document())
    assert store_file.exists()
    loaded = store.get("MRS-4471")
    assert loaded.latest.result.cutoffs.si_cutoff_utc == datetime(2026, 10, 13, 2, tzinfo=timezone.utc)
    assert '"si_cutoff_utc": "2026-10-13T02:00:00Z"' in store_file.read_text()


def test_duplicate_job_rejected():
    store.add_shipment(shipment())
    with pytest.raises(ValueError, match="already exists"):
        store.add_shipment(shipment())


def test_add_document_to_unknown_job():
    with pytest.raises(KeyError):
        store.add_document("NOPE", document())


def test_latest_is_most_recent_booking_confirmation():
    s = shipment()
    old = document()
    new = document(pol_locode="AEAUH")
    old.received_utc = datetime(2026, 9, 1, tzinfo=timezone.utc)
    new.received_utc = datetime(2026, 9, 2, tzinfo=timezone.utc)
    s.documents = [new, old]
    assert s.latest is new


def test_unresolved_cutoff_needs_review():
    # dg had a candidate but Jev confirmed nothing → flagged; booking had no candidate → not flagged.
    doc = document()
    by_field = {c.field: c for c in derive.cutoffs(doc)}
    assert by_field["dg_cutoff_utc"].unresolved
    assert not by_field["booking_cutoff_utc"].unresolved
    assert by_field["si_cutoff_utc"].confidence == 0.98
    assert derive.needs_review(doc)


def test_upcoming_sorted_and_future_only():
    s = shipment()
    s.documents = [document()]
    now = datetime(2026, 10, 12, 12, tzinfo=timezone.utc)  # after VGM, before SI/CY
    assert [c.field for c in derive.upcoming(s, now)] == ["si_cutoff_utc", "cy_cutoff_utc"]
    assert derive.next_cutoff(s, now).field == "si_cutoff_utc"
