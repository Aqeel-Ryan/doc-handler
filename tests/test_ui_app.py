"""Streamlit smoke tests: every page renders without an exception. No network —
the API URL points at a closed port, so the sidebar shows "API offline"."""

from datetime import date
from pathlib import Path

import pytest
from streamlit.testing.v1 import AppTest

from marsa.api.schemas import WorkflowResponse
from marsa.ui import store
from marsa.ui.store import Document, Shipment

from test_ui_store import WORKFLOW

APP = str(Path(__file__).parent.parent / "src" / "marsa" / "ui" / "app.py")


@pytest.fixture(autouse=True)
def env(tmp_path, monkeypatch):
    monkeypatch.setenv(store.STORE_ENV, str(tmp_path / "shipments.json"))
    monkeypatch.setenv("MARSA_API_URL", "http://127.0.0.1:9")


def run(page: str | None = None, **query) -> AppTest:
    at = AppTest.from_file(APP, default_timeout=30)
    at.query_params.update(query)
    at.run()
    if page:
        at.switch_page(page)
        at.run()
    assert not at.exception, at.exception
    return at


def markdown(at: AppTest) -> str:
    return "\n".join(m.value for m in at.markdown)


def seed() -> None:
    store.add_shipment(Shipment(job="MRS-4471", customer="ABC Trading LLC", pol="Jebel Ali",
                                pod="Nhava Sheva", vessel="MAERSK KOWLOON", etd=date(2026, 10, 15)))
    store.add_document("MRS-4471", Document(filename="input.pdf",
                                            result=WorkflowResponse.model_validate(WORKFLOW)))


@pytest.mark.parametrize("page", [None, "views/today.py", "views/upload.py"])
def test_pages_render_empty(page):
    at = run(page)
    assert "API offline" in markdown(at)


def test_upload_run_disabled_without_file():
    at = run("views/upload.py")
    run_button = next(b for b in at.button if b.label == "Run extraction")
    assert run_button.disabled


def test_shipment_detail_shows_cutoffs():
    seed()
    at = run("views/shipment.py", job="MRS-4471")
    md = markdown(at)
    assert "MRS-4471" in md
    assert "13 Oct, 06:00" in md  # SI cut-off in POL local time (UTC+4)
    assert "13 Oct, 02:00 UTC" in md
    assert "Jev rejected every candidate" in md  # dg candidate not confirmed


def test_unknown_shipment():
    at = run("views/shipment.py", job="NOPE")
    assert "No shipment with job NOPE" in markdown(at)


def test_today_lists_seeded_shipment():
    seed()
    at = run("views/today.py")
    assert "MRS-4471" in markdown(at)
