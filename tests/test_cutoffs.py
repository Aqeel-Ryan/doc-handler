"""Date patterns, POL resolution, label scanning, and the review queue."""

import json

import pytest

from marsa.extract import review_queue
from marsa.extract.carrier_terms import CARRIER_TERMS_FILE, load_carrier_terms
from marsa.extract.cutoffs import (
    PolNotFoundError,
    ReviewLabel,
    UnknownPortError,
    find_date,
    find_pol_locode,
    find_pol_offset_hours,
    normalise_local_datetime,
    scan_cutoff_labels,
)
from marsa.extract.port_aliases import PORT_ALIASES_FILE, load_port_aliases

REGISTRY = load_carrier_terms(CARRIER_TERMS_FILE)
ALIASES = load_port_aliases(PORT_ALIASES_FILE)


# --- dates ---

@pytest.mark.parametrize(
    ("line", "found"),
    [
        ("VGM Cut-off: 12 Oct 2026, 10:00", "12 Oct 2026, 10:00"),
        ("SI CUTOFF 03 Nov 2026 09:00 (local)", "03 Nov 2026 09:00"),
        ("VGM Submission Closing 18-Sep-2026 16:00 Jebel Ali", "18-Sep-2026 16:00"),
        ("Booking Date: 13-Sep-2026", None),  # no time: not a cutoff candidate
    ],
)
def test_find_date(line, found):
    match = find_date(line)
    assert (match.group(0) if match else None) == found


def test_dashed_date_normalises_to_utc():
    assert normalise_local_datetime("18-Sep-2026 12:00", 4) == "2026-09-18T08:00:00Z"


# --- POL ---

@pytest.mark.parametrize(
    ("text", "carrier", "locode"),
    [
        ("Port of Loading: JEBEL ALI (JEA)\n", "msc", "AEJEA"),  # MSC carrier port code
        ("Port of Loading: JEBEL ALI (JEA)\n", None, "AEJEA"),  # unknown carrier: name still resolves
        ("Port of Loading (POL): JEBEL ALI, AE\n", "maersk", "AEJEA"),
        ("POL: JEBEL ALI\nPOD: DOHA (HAMAD PORT)\n", "cma_cgm", "AEJEA"),
        ("Port of Loading: Jebel Ali (AEJEA)\n", None, "AEJEA"),  # bracketed LOCODE wins
        ("POL: Hamad Port (QAHAM) POD: Jebel Ali (AEJEA)\n", None, "QAHAM"),
    ],
)
def test_find_pol_locode(text, carrier, locode):
    assert find_pol_locode(text, carrier, ALIASES) == locode


def test_pol_country_suffix_must_agree_with_locode():
    with pytest.raises(UnknownPortError) as exc:
        find_pol_locode("Port of Loading: JEBEL ALI, SA\n", "maersk", ALIASES)
    assert exc.value.port == "JEBEL ALI, SA"


def test_carrier_port_codes_are_carrier_scoped():
    # "(JEA)" only means Jebel Ali to MSC; for anyone else the name must resolve.
    with pytest.raises(UnknownPortError):
        find_pol_locode("Port of Loading: SOMEWHERE (JEA)\n", "maersk", ALIASES)
    assert find_pol_locode("Port of Loading: SOMEWHERE (JEA)\n", "msc", ALIASES) == "AEJEA"


def test_etd_pol_line_is_not_the_port_of_loading():
    with pytest.raises(PolNotFoundError):
        find_pol_locode("ETD (POL): 18-Sep-2026\nVGM Cut-off 16-Sep-2026 14:00 Asia/Dubai (POL)\n", None, ALIASES)


def test_pol_offset_via_alias():
    assert find_pol_offset_hours("Port of Loading: JEDDAH (JED)\n", "msc", ALIASES) == 3


def test_resolved_locode_without_offset_is_unknown_port():
    with pytest.raises(UnknownPortError, match="PORT_UTC_OFFSET_HOURS"):
        find_pol_offset_hours("Port of Loading: Rotterdam (NLRTM)\n", None, ALIASES)


# --- label scan ---

MSC_TEXT = """MSC
Mediterranean Shipping Company BOOKING CONFIRMATION
Port of Loading: JEBEL ALI (JEA)
Estimated Departure: 20-Sep-2026
Shipping Instruction Closing 18-Sep-2026 12:00 Jebel Ali
VGM Submission Closing 18-Sep-2026 16:00 Jebel Ali
Full Container Delivery (Gate-in) 19-Sep-2026 10:00 Jebel Ali
Vessel Closing 20-Sep-2026 20:00 Jebel Ali
"""


def test_scan_msc_document():
    assert REGISTRY.detect_carrier(MSC_TEXT) == "msc"
    scan = scan_cutoff_labels(MSC_TEXT, "msc", REGISTRY)
    assert scan.candidates == {
        "si_cutoff_utc": ["18-Sep-2026 12:00"],
        "vgm_cutoff_utc": ["18-Sep-2026 16:00"],
        "cy_cutoff_utc": ["19-Sep-2026 10:00"],
        "dg_cutoff_utc": [],
        "booking_cutoff_utc": [],
    }
    assert [r.raw_label for r in scan.review] == ["Vessel Closing"]


def test_scan_not_applicable_label_is_neither_candidate_nor_review():
    text = "Estimated Time of Departure: 15 Oct 2026, 20:00 (POL local time)\n"
    scan = scan_cutoff_labels(text, "synthetic_test", REGISTRY)
    assert all(v == [] for v in scan.candidates.values())
    assert scan.review == []


def test_scan_unregistered_label_is_reviewed():
    scan = scan_cutoff_labels("SI / Documentation Cut-off 16-Sep-2026 10:00 Asia/Dubai (POL)\n", "maersk", REGISTRY)
    assert all(v == [] for v in scan.candidates.values())
    assert [(r.raw_label, r.reason) for r in scan.review] == [("SI / Documentation Cut-off", "not_in_registry")]


# --- review queue ---

def test_review_queue_appends_jsonl(review_queue_file):
    label = ReviewLabel("Vessel Closing", "20-Sep-2026 20:00", "Vessel Closing 20-Sep-2026 20:00", "review_needed", "n")
    review_queue.record([label], source="test", carrier="msc", document="a.pdf")
    review_queue.record([label], source="test", carrier="msc", document="b.pdf")
    entries = [json.loads(line) for line in review_queue_file.read_text().splitlines()]
    assert [e["document"] for e in entries] == ["a.pdf", "b.pdf"]
    assert entries[0]["raw_label"] == "Vessel Closing"
    assert entries[0]["reason"] == "review_needed"


def test_review_queue_nothing_to_record_writes_nothing(review_queue_file):
    assert review_queue.record([], source="test", carrier=None, document=None) == []
    assert not review_queue_file.exists()
