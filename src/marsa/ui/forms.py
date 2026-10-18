"""The "New shipment" form (marsa-ui.html's modal), shared by the Shipments
dialog and the inline option on Upload."""

import streamlit as st

from marsa.ui import store
from marsa.ui.store import Shipment


def shipment_form(key: str) -> Shipment | None:
    """Render the form; on a valid submit, save and return the new shipment."""
    with st.form(key, border=False):
        c1, c2 = st.columns(2)
        job = c1.text_input("Job", placeholder="GLF-2223")
        etd = c2.date_input("ETD", value=None, format="DD/MM/YYYY")
        customer = st.text_input("Customer", placeholder="Customer name")
        c3, c4 = st.columns(2)
        pol = c3.text_input("Port of loading", placeholder="Jebel Ali")
        pod = c4.text_input("Port of discharge", placeholder="Nhava Sheva")
        c5, c6 = st.columns([3, 1])
        vessel = c5.text_input("Vessel", placeholder="Vessel name")
        voyage = c6.text_input("Voyage", placeholder="441W")
        submitted = st.form_submit_button("Create shipment", type="primary")
    if not submitted:
        return None
    job, customer = job.strip(), customer.strip()
    if not job or not customer or etd is None:
        st.error("Job, customer and ETD are required")
        return None
    try:
        return store.add_shipment(Shipment(
            job=job,
            customer=customer,
            pol=pol.strip() or "—",
            pod=pod.strip() or "—",
            vessel=(vessel.strip() or "TBC").upper(),
            voyage=voyage.strip().upper(),
            etd=etd,
        ))
    except ValueError as exc:
        st.error(str(exc))
        return None
