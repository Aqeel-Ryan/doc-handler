"""Every hand-labelled expected.json must satisfy the schema — a bad label
would otherwise silently skew the Week 0 gate."""

from pathlib import Path

import pytest

from marsa.models import BookingConfirmation

CORPUS = Path(__file__).parent.parent / "fixtures" / "booking_confirmations"
LABELS = sorted(CORPUS.glob("*/*/expected.json"))


@pytest.mark.parametrize("path", LABELS, ids=lambda p: str(p.relative_to(CORPUS).parent))
def test_expected_json_is_valid(path):
    BookingConfirmation.model_validate_json(path.read_text())


def test_corpus_has_labels():
    assert LABELS, f"no expected.json files found under {CORPUS}"
