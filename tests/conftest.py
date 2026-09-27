import pytest

from marsa.extract.review_queue import QUEUE_ENV


@pytest.fixture(autouse=True)
def review_queue_file(monkeypatch, tmp_path):
    """Keep the extraction-improvement queue out of the repo's var/ in tests."""
    path = tmp_path / "review_queue.jsonl"
    monkeypatch.setenv(QUEUE_ENV, str(path))
    return path
