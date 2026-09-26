import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent.parent / "scripts"))

from phase0_accuracy import field_match, normalise_for_compare


def test_normalise_for_compare_none():
    assert normalise_for_compare(None) is None
    assert normalise_for_compare("") is None


def test_normalise_for_compare_equal_instants_different_representations():
    assert normalise_for_compare("2026-10-08T06:00:00Z") == normalise_for_compare(
        "2026-10-08T06:00:00+00:00"
    )
    assert normalise_for_compare("2026-10-08T06:00:00.000Z") == normalise_for_compare(
        "2026-10-08T06:00:00Z"
    )


def test_normalise_for_compare_garbage_falls_back_to_stripped_string():
    assert normalise_for_compare("  not a date  ") == "not a date"
    assert normalise_for_compare("TBD") == "TBD"


def test_field_match_expected_none_is_not_applicable():
    assert field_match({"si_cutoff_utc": None}, {"si_cutoff_utc": "2026-10-08T06:00:00Z"}, "si_cutoff_utc") is None


def test_field_match_matching():
    expected = {"si_cutoff_utc": "2026-10-08T06:00:00Z"}
    extracted = {"si_cutoff_utc": "2026-10-08T06:00:00+00:00"}
    assert field_match(expected, extracted, "si_cutoff_utc") is True


def test_field_match_mismatching():
    expected = {"si_cutoff_utc": "2026-10-08T06:00:00Z"}
    extracted = {"si_cutoff_utc": "2026-10-09T06:00:00Z"}
    assert field_match(expected, extracted, "si_cutoff_utc") is False


def test_field_match_missing_from_extraction():
    expected = {"si_cutoff_utc": "2026-10-08T06:00:00Z"}
    extracted = {}
    assert field_match(expected, extracted, "si_cutoff_utc") is False
