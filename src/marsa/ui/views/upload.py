"""Upload document — marsa-ui.html viewUpload(), wired to POST /extract/cutoffs."""

import streamlit as st

from marsa.ui import client, derive, store, style
from marsa.ui.client import ApiClientError
from marsa.ui.forms import shipment_form
from marsa.ui.store import BOOKING_CONFIRMATION, Document

NEW = "__new__"
HINTS = {
    client.API_UNREACHABLE: "Start the API: <span class='mono'>poetry run uvicorn marsa.api.app:app</span> "
                            "(or set MARSA_API_URL).",
    "JEV_NOT_CONFIGURED": "Set <span class='mono'>JEV_KEY</span> in the environment or .env, then restart the API.",
    "SCANNED_DOCUMENT": "This PDF has no text layer. OCR isn't supported yet.",
    "POL_NOT_FOUND": "No Port of Loading line was found. Is this a booking confirmation?",
    "UNKNOWN_PORT": "Add the port to <span class='mono'>registry/port_aliases.yaml</span> "
                    "(and its UTC offset) and retry.",
    "UNSUPPORTED_MEDIA_TYPE": "The file isn't a PDF.",
    "PDF_UNREADABLE": "The PDF is corrupt or encrypted.",
    "FILE_TOO_LARGE": "The file is over the 20 MB limit.",
}

ss = st.session_state
ss.setdefault("upload_nonce", 0)
if "upload_job_pending" in ss:
    ss["upload_job"] = ss.pop("upload_job_pending")
elif "job" in st.query_params and "upload_job" not in ss:
    ss["upload_job"] = st.query_params["job"]

style.page_head("Upload document", "Read a booking confirmation and attach its cut-offs to a shipment.")

shipments = store.load()
labels = {s.job: f"{s.job} — {s.customer}" for s in shipments}
options = [*labels, NEW]
if ss.get("upload_job") not in options:
    ss.pop("upload_job", None)

_, mid, _ = st.columns([1, 6, 1])
with mid, st.container(border=True):
    c1, c2 = st.columns(2)
    job = c1.selectbox(
        "Shipment",
        options,
        index=None,
        key="upload_job",
        placeholder="Select shipment...",
        format_func=lambda j: "+ New shipment…" if j == NEW else labels[j],
    )
    c2.selectbox("Document type", [BOOKING_CONFIRMATION], disabled=True,
                 help="The extraction API only reads booking confirmations today.")

    if job == NEW:
        with st.container(border=True):
            created = shipment_form("upload_new_shipment")
        if created:
            ss["upload_job_pending"] = created.job
            st.rerun()

    file = st.file_uploader(
        "Document", type=["pdf"], key=f"upload_file_{ss['upload_nonce']}",
        help="PDF with a text layer, max 20 MB",
    )
    ready = bool(file and job and job != NEW)
    run = st.button("Run extraction", type="primary", disabled=not ready, width="stretch")

    if run and file and job:
        with st.spinner("Reading document…"):
            try:
                result = client.extract_cutoffs(file.getvalue(), file.name)
            except ApiClientError as exc:
                ss["upload_result"] = ("err", exc.code, exc.message, exc.detail)
            else:
                doc = Document(filename=file.name, result=result)
                store.add_document(job, doc)
                found = sum(c.utc is not None for c in derive.cutoffs(doc))
                ss["upload_result"] = ("ok", job, result.carrier, found, derive.needs_review(doc))
                ss["upload_nonce"] += 1  # clears the uploader
                st.rerun()

    outcome = ss.get("upload_result")
    if outcome and outcome[0] == "ok":
        _, done_job, carrier, found, review = outcome
        extra = " Some labels need review." if review else ""
        style.result("ok", f"{BOOKING_CONFIRMATION} added to <b>{style.esc(done_job)}</b> · "
                           f"carrier {style.esc(carrier or 'not detected')} · "
                           f"{found} cut-off{'s' if found != 1 else ''} found.{extra}")
        st.page_link("views/shipment.py", label="Open shipment", icon=":material/arrow_forward:",
                     query_params={"job": done_job})
    elif outcome and outcome[0] == "err":
        _, code, message, detail = outcome
        hint = HINTS.get(code, "")
        if code == "JEV_RATE_LIMITED" and detail.get("retry_after_seconds"):
            hint = f"Retry in about {detail['retry_after_seconds']} s."
        style.result("err", f"<span class='code'>{style.esc(code)}</span> — {style.esc(message)}"
                            + (f"<br>{hint}" if hint else ""))
