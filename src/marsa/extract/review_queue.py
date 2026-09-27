"""Extraction-improvement queue (PLAN.md §2, §6.1).

Every cutoff label that couldn't be mapped to a field — review_needed in the
registry, not in the registry, or on a document whose carrier wasn't
identified — is logged here rather than emitted as a silent null. Each entry
goes to the `marsa.extract.review_queue` logger and is appended as one JSON
line to MARSA_REVIEW_QUEUE (default var/review_queue.jsonl)."""

import json
import logging
import os
from collections.abc import Iterable
from datetime import datetime, timezone
from pathlib import Path

from marsa.extract.cutoffs import ReviewLabel

QUEUE_FILE = Path(__file__).resolve().parents[3] / "var" / "review_queue.jsonl"
QUEUE_ENV = "MARSA_REVIEW_QUEUE"

logger = logging.getLogger("marsa.extract.review_queue")


def queue_path() -> Path:
    return Path(os.environ.get(QUEUE_ENV) or QUEUE_FILE)


def record(
    review_labels: Iterable[ReviewLabel],
    *,
    source: str,
    carrier: str | None,
    document: str | None,
) -> list[dict]:
    """Log and append one entry per label; returns the entries written."""
    now = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    entries = [
        {
            "ts": now,
            "source": source,
            "document": document,
            "carrier": carrier,
            "raw_label": label.raw_label,
            "raw_value": label.raw_value,
            "line": label.line,
            "reason": label.reason,
            "note": label.note,
        }
        for label in review_labels
    ]
    if not entries:
        return entries
    path = queue_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("a", encoding="utf-8") as fh:
        for entry in entries:
            line = json.dumps(entry, ensure_ascii=False)
            logger.warning("cutoff label needs review: %s", line)
            fh.write(line + "\n")
    return entries
