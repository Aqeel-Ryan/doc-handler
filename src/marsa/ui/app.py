"""MARSA Streamlit UI — layout and navigation after marsa-ui.html.

Run:  poetry run uvicorn marsa.api.app:app          (the extraction API)
      poetry run streamlit run src/marsa/ui/app.py
"""

import streamlit as st

from marsa.ui import client, style
from marsa.ui.client import ApiClientError

st.set_page_config(page_title="MARSA · Doc consistency", page_icon="⚓", layout="wide")
style.inject()

PAGES = {
    "today": st.Page("views/today.py", title="Today", icon=":material/assignment:", url_path="today"),
    "shipments": st.Page("views/shipments.py", title="Shipments", icon=":material/deployed_code:",
                         url_path="shipments", default=True),
    "upload": st.Page("views/upload.py", title="Upload", icon=":material/upload:", url_path="upload"),
    "shipment": st.Page("views/shipment.py", title="Shipment", url_path="shipment", visibility="hidden"),
}


@st.cache_data(ttl=10, show_spinner=False)
def _health() -> tuple[bool, bool, str]:
    """(api up, Jev configured, error message)."""
    try:
        h = client.health()
        return True, h.jev_configured, ""
    except ApiClientError as exc:
        return False, False, exc.message


def sidebar() -> None:
    with st.sidebar:
        style.html_block(
            '<div class="brand"><div class="logo">M</div>'
            "<div><b>MARSA</b><small>DOC CONSISTENCY</small></div></div>"
        )
        for name in ("today", "shipments", "upload"):
            st.page_link(PAGES[name], width="stretch")
        up, jev, err = _health()
        if up:
            status = '<span class="dot up"></span>API connected'
            status += "<br>Jev configured" if jev else "<br>Jev not configured (set JEV_KEY)"
        else:
            status = f'<span class="dot down"></span>API offline<br><span class="mono">{style.esc(client.api_url())}</span>'
        style.html_block(f'<div class="side-foot">{status}</div>')


page = st.navigation(list(PAGES.values()), position="hidden")
sidebar()
page.run()
