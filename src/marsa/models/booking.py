"""Booking-confirmation extraction schemas."""

from typing import Self
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from marsa.models.types import UtcDatetime, VesselName, VoyageNumber


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)


class CutoffSet(_Strict):
    """The cutoff datetimes printed on a booking confirmation.

    Every key is required: `None` means "not on this document", so a missing
    key is a labelling/extraction mistake, not an implicit null."""

    si_cutoff_utc: UtcDatetime | None
    vgm_cutoff_utc: UtcDatetime | None
    cy_cutoff_utc: UtcDatetime | None
    dg_cutoff_utc: UtcDatetime | None
    booking_cutoff_utc: UtcDatetime | None


class BookingConfirmation(CutoffSet):
    """Full hand-labelled ground truth for one booking confirmation
    (fixtures/booking_confirmations/<carrier>/<case>/expected.json)."""

    vessel: VesselName
    voyage: VoyageNumber
    etd_utc: UtcDatetime

    @model_validator(mode="after")
    def _cutoffs_not_after_etd(self) -> Self:
        for name in CutoffSet.model_fields:
            cutoff = getattr(self, name)
            if cutoff is not None and cutoff > self.etd_utc:
                raise ValueError(f"{name} ({cutoff:%Y-%m-%dT%H:%M:%SZ}) is after etd_utc")
        return self


class LocalDeadline(_Strict):
    """A deadline as PLAN.md §6.3 requires it stored: compute on `utc`,
    display `raw`, and keep `source_tz` to explain the conversion."""

    utc: UtcDatetime
    raw: str = Field(min_length=1)
    source_tz: str

    @field_validator("source_tz")
    @classmethod
    def _valid_iana_zone(cls, value: str) -> str:
        try:
            ZoneInfo(value)
        except (ZoneInfoNotFoundError, ValueError) as exc:
            raise ValueError(f"not an IANA timezone name: {value!r}") from exc
        return value
