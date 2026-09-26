import json
from datetime import datetime, timedelta, timezone

import pytest
from pydantic import ValidationError

from marsa.models import BookingConfirmation, CutoffSet, LocalDeadline

VALID = {
    "vessel": "TESTSHIP EXPLORER",
    "voyage": "001W",
    "etd_utc": "2026-10-15T16:00:00Z",
    "si_cutoff_utc": "2026-10-13T02:00:00Z",
    "vgm_cutoff_utc": "2026-10-12T06:00:00Z",
    "cy_cutoff_utc": "2026-10-15T00:00:00Z",
    "dg_cutoff_utc": None,
    "booking_cutoff_utc": None,
}


def with_(**overrides):
    return {**VALID, **overrides}


def test_round_trip_preserves_exact_strings():
    model = BookingConfirmation.model_validate_json(json.dumps(VALID))
    assert json.loads(model.model_dump_json()) == VALID


@pytest.mark.parametrize(
    "value",
    [
        "2026-10-13T02:00:00+00:00",
        "2026-10-13T02:00:00.000Z",
        "2026-10-13",
        "2026-10-13T02:00:00",
        "2026-10-13 02:00:00Z",
        "13 Oct 2026, 06:00",
    ],
)
def test_rejects_non_canonical_datetime_strings(value):
    with pytest.raises(ValidationError, match="YYYY-MM-DDTHH:MM:SSZ"):
        BookingConfirmation.model_validate(with_(si_cutoff_utc=value))


def test_rejects_naive_datetime_object():
    with pytest.raises(ValidationError, match="naive"):
        BookingConfirmation.model_validate(with_(si_cutoff_utc=datetime(2026, 10, 13, 2)))


def test_aware_datetime_is_converted_to_utc():
    dubai = timezone(timedelta(hours=4))
    model = BookingConfirmation.model_validate(
        with_(si_cutoff_utc=datetime(2026, 10, 13, 6, tzinfo=dubai))
    )
    assert model.model_dump(mode="json")["si_cutoff_utc"] == "2026-10-13T02:00:00Z"


def test_rejects_extra_key():
    with pytest.raises(ValidationError, match="extra"):
        BookingConfirmation.model_validate(with_(si_cutof_utc="2026-10-13T02:00:00Z"))


def test_rejects_missing_key():
    data = dict(VALID)
    del data["dg_cutoff_utc"]
    with pytest.raises(ValidationError, match="dg_cutoff_utc"):
        BookingConfirmation.model_validate(data)


def test_rejects_cutoff_after_etd():
    with pytest.raises(ValidationError, match="vgm_cutoff_utc .* is after etd_utc"):
        BookingConfirmation.model_validate(with_(vgm_cutoff_utc="2026-10-16T00:00:00Z"))


def test_cutoff_equal_to_etd_is_allowed():
    BookingConfirmation.model_validate(with_(cy_cutoff_utc=VALID["etd_utc"]))


def test_vessel_and_voyage_are_normalised():
    model = BookingConfirmation.model_validate(with_(vessel="  testship explorer ", voyage=" 001w"))
    assert model.vessel == "TESTSHIP EXPLORER"
    assert model.voyage == "001W"


@pytest.mark.parametrize("voyage", ["", "001-W", "ABCDEFGHIJK"])
def test_rejects_bad_voyage(voyage):
    with pytest.raises(ValidationError):
        BookingConfirmation.model_validate(with_(voyage=voyage))


def test_rejects_empty_vessel():
    with pytest.raises(ValidationError):
        BookingConfirmation.model_validate(with_(vessel="   "))


def test_models_are_frozen():
    model = BookingConfirmation.model_validate(VALID)
    with pytest.raises(ValidationError):
        model.vessel = "OTHER"


def test_cutoff_set_accepts_all_null():
    CutoffSet.model_validate({f: None for f in CutoffSet.model_fields})


def test_local_deadline_valid():
    d = LocalDeadline.model_validate(
        {"utc": "2026-10-13T02:00:00Z", "raw": "13 Oct 2026, 06:00", "source_tz": "Asia/Dubai"}
    )
    assert d.model_dump(mode="json")["utc"] == "2026-10-13T02:00:00Z"


@pytest.mark.parametrize("tz", ["Dubai", "+04:00", ""])
def test_local_deadline_rejects_non_iana_tz(tz):
    with pytest.raises(ValidationError):
        LocalDeadline.model_validate({"utc": "2026-10-13T02:00:00Z", "raw": "x", "source_tz": tz})


def test_local_deadline_rejects_empty_raw():
    with pytest.raises(ValidationError):
        LocalDeadline.model_validate(
            {"utc": "2026-10-13T02:00:00Z", "raw": "", "source_tz": "Asia/Dubai"}
        )
