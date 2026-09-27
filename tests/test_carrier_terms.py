"""Carrier cutoff terminology registry: loader validation and lookup()."""

import textwrap

import pytest

from marsa.extract.carrier_terms import (
    CARRIER_TERMS_FILE,
    FieldMatch,
    NotApplicableMatch,
    ReviewMatch,
    UnmappedLabelError,
    load_carrier_terms,
    normalise_label,
)
from marsa.extract.cutoffs import scan_cutoff_labels

REGISTRY = load_carrier_terms(CARRIER_TERMS_FILE)

MINIMAL = """
unmapped_action: {action}
carriers:
  acme:
    detect: ['^ACME LINES$']
    terms:
      - {{ label: "SI Cut Off", field: si_cutoff, tag: verified }}
      - {{ label: "Vessel Closing", field: null, status: review_needed, tag: unverified, note: "ambiguous" }}
      - {{ label: "ETD", field: null, status: not_applicable, tag: unverified }}
  other:
    detect: ['OTHER CARRIER']
    terms: []
"""


def write(tmp_path, body):
    path = tmp_path / "terms.yaml"
    path.write_text(textwrap.dedent(body))
    return path


def registry(tmp_path, action="review"):
    return load_carrier_terms(write(tmp_path, MINIMAL.format(action=action)))


# --- loader ---

def test_real_registry_loads():
    assert {"msc", "maersk", "cma_cgm", "hapag_lloyd", "synthetic_test"} <= set(REGISTRY.carriers)
    assert REGISTRY.unmapped_action == "review"


def test_missing_file(tmp_path):
    with pytest.raises(FileNotFoundError):
        load_carrier_terms(tmp_path / "nope.yaml")


@pytest.mark.parametrize(
    ("body", "message"),
    [
        ("unmapped_action: guess\ncarriers: {}\n", "unmapped_action"),
        ("carriers:\n  x:\n    terms:\n      - {label: A, field: eta, tag: verified}\n", "field must be"),
        ("carriers:\n  x:\n    terms:\n      - {label: A, field: null, tag: verified}\n", "status must be"),
        ("carriers:\n  x:\n    terms:\n      - {label: A, field: null, status: maybe, tag: verified}\n",
         "status must be"),
        ("carriers:\n  x:\n    terms:\n      - {label: A, field: si_cutoff, status: review_needed, tag: verified}\n",
         "only allowed when field is null"),
        ("carriers:\n  x:\n    terms:\n      - {label: A, field: si_cutoff, tag: probably}\n", "tag must be"),
        ("carriers:\n  x:\n    terms:\n      - {field: si_cutoff, tag: verified}\n", "label"),
        ("carriers:\n  x:\n    terms:\n      - {label: A, field: si_cutoff, tag: verified, colour: red}\n",
         "unknown term key"),
        ("carriers:\n  x:\n    terms:\n      - {label: SI Cut Off, field: si_cutoff, tag: verified}\n"
         "      - {label: si cut-off, field: vgm_cutoff, tag: verified}\n", "conflicts"),
        ("carriers:\n  x:\n    detect: ['(unclosed']\n    terms: []\n", "invalid regex"),
        ("carriers:\n  x:\n    aliases: []\n", "unknown key"),
    ],
)
def test_loader_rejects_bad_data(tmp_path, body, message):
    with pytest.raises(ValueError, match=message):
        load_carrier_terms(write(tmp_path, body))


def test_duplicate_spelling_with_same_mapping_is_allowed(tmp_path):
    reg = load_carrier_terms(write(tmp_path, """
        carriers:
          x:
            terms:
              - {label: SI Cut Off, field: si_cutoff, tag: verified, source: notice}
              - {label: SI cut-off, field: si_cutoff, tag: verified}
    """))
    assert reg.lookup("x", "SI CUTOFF") == FieldMatch("si_cutoff", "verified", "notice")


# --- lookup ---

def test_exact_match(tmp_path):
    assert registry(tmp_path).lookup("acme", "SI Cut Off") == FieldMatch("si_cutoff", "verified")


@pytest.mark.parametrize("label", ["SI Cut Off", "si cut off", "SI Cut-Off", "SI cutoff", "  SI   Cut-off :", "SI CUTOFF"])
def test_case_whitespace_and_hyphen_variants_match(tmp_path, label):
    assert registry(tmp_path).lookup("acme", label) == FieldMatch("si_cutoff", "verified")


@pytest.mark.parametrize("label", ["SI Cut Off (DOC)", "SI / Documentation Cut-off", "SI", "Cut Off"])
def test_unmapped_label_goes_to_review_not_nearest_label(tmp_path, label):
    assert registry(tmp_path).lookup("acme", label) == ReviewMatch("not_in_registry")


def test_review_needed_label_is_not_mapped(tmp_path):
    assert registry(tmp_path).lookup("acme", "vessel closing") == ReviewMatch("review_needed", "ambiguous")


def test_maersk_cargo_cutoff_is_review_not_cy():
    match = REGISTRY.lookup("maersk", "Cargo Cutoff")
    assert isinstance(match, ReviewMatch)
    assert match.reason == "review_needed"


def test_not_applicable_label(tmp_path):
    assert isinstance(registry(tmp_path).lookup("acme", "ETD"), NotApplicableMatch)


@pytest.mark.parametrize("carrier", [None, "nobody"])
def test_unknown_carrier_goes_to_review(tmp_path, carrier):
    match = registry(tmp_path).lookup(carrier, "SI Cut Off")
    assert isinstance(match, ReviewMatch)
    assert match.reason == "unknown_carrier"


def test_unmapped_action_not_applicable(tmp_path):
    assert isinstance(registry(tmp_path, "not_applicable").lookup("acme", "Gate In"), NotApplicableMatch)


def test_unmapped_action_error(tmp_path):
    with pytest.raises(UnmappedLabelError):
        registry(tmp_path, "error").lookup("acme", "Gate In")


def test_normalise_label_keeps_parentheticals():
    assert normalise_label("Vessel Cut-off (ETD)") != normalise_label("Vessel Cut-Off")


# --- detect_carrier ---

def test_detect_single_carrier(tmp_path):
    assert registry(tmp_path).detect_carrier("\nACME LINES\nBooking Confirmation\n") == "acme"


def test_detect_none_when_nothing_matches(tmp_path):
    assert registry(tmp_path).detect_carrier("Some Line\nBooking\n") is None


def test_detect_none_when_several_match(tmp_path):
    assert registry(tmp_path).detect_carrier("ACME LINES\nfor OTHER CARRIER\n") is None


def test_detect_only_reads_the_header(tmp_path):
    text = "Booking\n" * 5 + "ACME LINES\n"
    assert registry(tmp_path).detect_carrier(text) is None


# --- Vessel Closing: fixtures disagree, so it must stay visible as review ---

@pytest.mark.parametrize("carrier", sorted(REGISTRY.carriers))
def test_vessel_closing_is_review_unless_verified(carrier):
    """expected_msc.json says booking_cutoff; maersk/expected.json says an ETD
    marker. Until a carrier has a *verified* mapping, lookup must return
    review — not booking_cutoff, and not silently dropped as not_applicable."""
    term = REGISTRY.term(carrier, "Vessel Closing")
    if isinstance(term, FieldMatch) and term.tag == "verified":
        pytest.skip(f"{carrier} has a verified Vessel Closing mapping")
    assert isinstance(REGISTRY.lookup(carrier, "Vessel Closing"), ReviewMatch)


def test_vessel_closing_on_msc_document_is_surfaced_not_booking_cutoff():
    text = "MSC\nShipping Instruction Closing 18-Sep-2026 12:00 Jebel Ali\nVessel Closing 20-Sep-2026 20:00 Jebel Ali\n"
    scan = scan_cutoff_labels(text, "msc", REGISTRY)
    assert scan.candidates["booking_cutoff_utc"] == []
    assert [(r.raw_label, r.raw_value, r.reason) for r in scan.review] == [
        ("Vessel Closing", "20-Sep-2026 20:00", "review_needed")
    ]
