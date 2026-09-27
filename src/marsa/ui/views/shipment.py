"""Shipment detail — marsa-ui.html viewShipment(): every cut-off and field the
extraction returned for this shipment's booking confirmation."""

from datetime import datetime, time, timedelta, timezone

import streamlit as st

from marsa.ui import derive, store, style
from marsa.ui.style import ICONS, esc

job = st.query_params.get("job", "")
shipment = store.get(job) if job else None

st.page_link("views/shipments.py", label="Shipments", icon=":material/arrow_back:")
if shipment is None:
    style.empty(f"No shipment with job {job or '(none)'}.")
    st.stop()

docs = sorted(shipment.documents, key=lambda d: d.received_utc, reverse=True)
doc = shipment.latest
if len(docs) > 1:
    names = {d.id: f"{d.filename} · received {derive.fmt_dt(d.received_utc)} UTC" for d in docs}
    chosen = st.selectbox("Showing extraction from", list(names), format_func=names.get)
    doc = next(d for d in docs if d.id == chosen)
r = doc.result if doc else None
now = derive.now_utc()

# --- Header + cut-off cards ---
tag = f'<span class="tag">{esc(r.carrier)}</span>' if r and r.carrier else ""
pol = esc(shipment.pol) + (f" ({esc(r.pol_locode)})" if r else "")
voyage = f' · <span class="mono">{esc(shipment.voyage)}</span>' if shipment.voyage else ""

cards = []
if r:
    cutoffs = derive.cutoffs(doc)
    future = sorted((c for c in cutoffs if c.utc and c.utc > now), key=lambda c: c.utc)
    upcoming = future[0] if future else None
    offset = timedelta(hours=r.pol_utc_offset_hours)
    tz = derive.fmt_offset(r.pol_utc_offset_hours)
    for c in cutoffs:
        if c.utc is None:
            cls = " flag" if c.unresolved else ""
            note = "<em>candidates, none confirmed</em>" if c.unresolved else "<em>not on document</em>"
            cards.append(f'<div class="cut{cls}"><small>{esc(c.label)}</small><span>—</span>{note}</div>')
            continue
        cls = " next" if c is upcoming else (" past" if c.utc < now else "")
        local = derive.fmt_dt(c.utc + offset)
        cards.append(f'<div class="cut{cls}"><small>{esc(c.label)}</small>'
                     f'<span>{local} <span style="display:inline;font-size:12px">{tz}</span></span>'
                     f'<em>{derive.fmt_dt(c.utc)} UTC</em></div>')
else:
    cards = [f'<div class="cut"><small>{esc(label)}</small><span>—</span></div>'
             for label in derive.CUTOFF_LABELS.values()]
etd_past = " past" if datetime.combine(shipment.etd, time.max, timezone.utc) < now else ""
cards.append(f'<div class="cut{etd_past}"><small>ETD</small><span>{derive.fmt_date(shipment.etd)}</span>'
             f'<em>from shipment</em></div>')

style.html_block(
    '<div class="dh"><div class="dh-grid"><div>'
    f'<div class="dh-title"><h1>{esc(shipment.job)}</h1>{tag}</div>'
    f'<div class="dh-sub">{esc(shipment.customer)}<br>{pol}<span class="arrow">→</span>{esc(shipment.pod)}</div>'
    '</div><div class="dh-right">'
    f'<span class="vessel">{ICONS["ship"]}{esc(shipment.vessel)}{voyage}</span><br>'
    f'ETD {derive.fmt_date(shipment.etd)}</div></div>'
    f'<div class="cutoffs">{"".join(cards)}</div></div>'
)

# --- Documents | Extraction details ---
left, right = st.columns(2, gap="large")
with left:
    style.sec_head("Documents received")
    if docs:
        rows = []
        for d in docs:
            n = len(d.result.review_labels) + sum(c.unresolved for c in derive.cutoffs(d))
            dot = f'<span class="count-dot">{n}</span>' if n else ""
            badge = ('<span class="badge mismatch">NEEDS REVIEW</span>' if n
                     else '<span class="badge match">EXTRACTED</span>')
            rows.append([
                f'<span class="doc-type">{ICONS["doc"]}<span>{esc(d.doc_type)}{dot}</span></span>',
                f'<span class="mono">{esc(d.filename)}</span>',
                f'{derive.fmt_dt(d.received_utc)}<br><span class="muted">UTC</span>',
                badge,
            ])
        style.html_block(style.table(["Type", "File", "Received", "Check"], rows))
    else:
        style.empty("No documents yet. Add the booking confirmation first — it carries the cut-offs.")
    st.page_link("views/upload.py", label="Add document", icon=":material/add:",
                 query_params={"job": shipment.job})

with right:
    style.sec_head("Extraction details")
    if r:
        def ref_row(icon: str, key: str, value: str, sub: str = "", mono: bool = False,
                    sub_cls: str = "sub") -> str:
            sub_html = f'<span class="{sub_cls}">{sub}</span>' if sub else ""
            return (f'<div class="ref-row">{ICONS[icon]}<div class="k">{esc(key)}</div>'
                    f'<div class="v{" mono" if mono else ""}">{value}{sub_html}</div></div>')

        rows = [
            ref_row("check" if r.carrier else "flag", "Carrier", esc(r.carrier or "not detected")),
            ref_row("check", "Port of loading", esc(r.pol_locode), mono=True),
            ref_row("check", "POL time zone", derive.fmt_offset(r.pol_utc_offset_hours), mono=True),
        ]
        for c in cutoffs:
            conf = f"Jev {c.confidence:.2f}" if c.confidence is not None else "no Jev answer"
            cands = f"{c.candidate_count} candidate{'s' if c.candidate_count != 1 else ''}"
            if c.utc:
                value = esc(c.local_raw or "")
                sub = f"{derive.fmt_dt(c.utc)} UTC · {conf} · {cands}"
                rows.append(ref_row("check", c.label, value, esc(sub), mono=True))
            elif c.unresolved:
                options = ", ".join(r.candidates.get(c.field, []))
                rows.append(ref_row("flag", c.label, "—", esc(f"{conf} · rejected: {options}"),
                                    mono=True, sub_cls="vs"))
            else:
                rows.append(ref_row("check", c.label, '<span class="muted">not on document</span>'))
        style.html_block(
            '<div class="card"><div class="ref-head"><b>Booking confirmation</b>'
            f'<span>{esc(doc.filename)}</span></div>{"".join(rows)}</div>'
        )
    else:
        style.empty("Details fill in once the booking confirmation is read.")

# --- Needs review ---
style.sec_head("Needs review")
if r and (r.review_labels or any(c.unresolved for c in cutoffs)):
    for c in (c for c in cutoffs if c.unresolved):
        style.html_block(
            '<div class="finding"><div class="f-top"><span>Cut-off not confirmed</span>'
            '<span class="sev">CHECK</span></div>'
            f'<h3>{esc(c.label)}: Jev rejected every candidate</h3><div class="f-meta">'
            f'<span>Candidates</span><b class="mono">{esc(", ".join(r.candidates.get(c.field, [])))}</b>'
            f'<span>Jev</span><span class="mono">{esc(str(r.jev_answers.get(c.field, "—")))}</span>'
            '<span>Action</span><span>Read the document and confirm this cut-off by hand.</span>'
            '</div></div>'
        )
    for label in r.review_labels:
        note = f'<span>Note</span><span>{esc(label.note)}</span>' if label.note else ""
        style.html_block(
            f'<div class="finding"><div class="f-top"><span>Unmapped label</span>'
            f'<span class="sev">{esc(label.reason.replace("_", " ").upper())}</span></div>'
            f'<h3>{esc(label.raw_label)}</h3><div class="f-meta">'
            f'<span>Value</span><b class="mono">{esc(label.raw_value)}</b>'
            f'<span>Line</span><span class="mono">{esc(label.line)}</span>{note}'
            '<span>Action</span><span>Not converted to a cut-off. Logged to the review queue.</span>'
            '</div></div>'
        )
elif r:
    style.empty("Nothing to review. Every dated label mapped to a cut-off field.")
else:
    style.empty("Review items appear once a document is read.")

if r:
    with st.expander("Raw API response"):
        st.json(r.model_dump(mode="json"))
