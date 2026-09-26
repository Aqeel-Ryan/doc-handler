"""Text-layer extraction from digital PDFs."""

from dataclasses import dataclass
from pathlib import Path
from typing import BinaryIO

import pdfplumber

MIN_TEXT_CHARS = 100


class ScannedDocumentError(ValueError):
    """The PDF has (almost) no text layer, so it is probably a scan."""

    def __init__(self, char_count: int):
        self.char_count = char_count
        super().__init__(
            "near-empty text layer — this looks like a scan; log it, "
            "don't route it through vision silently for this measurement"
        )


@dataclass(frozen=True)
class ExtractedText:
    text: str
    page_count: int


def extract_document(source: Path | BinaryIO) -> ExtractedText:
    """Text-layer extraction. No vision fallback in Week 0 — a booking
    confirmation that needs OCR is itself a finding worth recording, not
    silently patched over."""
    with pdfplumber.open(source) as pdf:
        text = "\n".join(page.extract_text() or "" for page in pdf.pages)
        page_count = len(pdf.pages)
    char_count = len(text.strip())
    if char_count < MIN_TEXT_CHARS:
        raise ScannedDocumentError(char_count)
    return ExtractedText(text=text, page_count=page_count)


def extract_text(source: Path | BinaryIO) -> str:
    return extract_document(source).text
