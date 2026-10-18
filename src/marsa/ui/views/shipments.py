"""Shipments list — marsa-ui.html viewShipments()."""

import streamlit as st

from marsa.ui import derive, store, style
from marsa.ui.forms import shipment_form


@st.dialog("New shipment")
def new_shipment() -> None:
    if shipment_form("dialog_new_shipment"):
        st.rerun()


shipments = store.load()
head, action = st.columns([5, 1], vertical_alignment="center")
with head:
    style.page_head("Shipments", f"{len(shipments)} shipment{'s' if len(shipments) != 1 else ''}")
if action.button("New shipment", icon=":material/add:", type="primary", width="stretch"):
    new_shipment()

if not shipments:
    style.empty("No shipments yet. Create one, then upload its booking confirmation.")
    st.stop()

rows = []
for s in shipments:
    nxt = derive.next_cutoff(s)
    rows.append({
        "Job": s.job,
        "Customer": s.customer,
        "Route": f"{s.pol} → {s.pod}",
        "Vessel": f"{s.vessel} · {s.voyage}" if s.voyage else s.vessel,
        "ETD": derive.fmt_date(s.etd),
        "Docs": len(s.documents),
        "Next cut-off": f"{nxt.label} · {derive.fmt_dt(nxt.utc)} UTC" if nxt else "—",
        "Needs review": derive.review_count(s),
    })

event = st.dataframe(rows, hide_index=True, on_select="rerun", selection_mode="single-row",
                     width="stretch")
st.caption("Select a row to open the shipment.")
if event.selection.rows:
    st.switch_page("views/shipment.py", query_params={"job": rows[event.selection.rows[0]]["Job"]})
