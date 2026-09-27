"""Today — marsa-ui.html viewToday(): review items first, then upcoming cut-offs."""

import streamlit as st

from marsa.ui import derive, store, style

now = derive.now_utc()
style.page_head("Today", f"{derive.fmt_date(now)} — items needing review first, then upcoming cut-offs.")

items = []  # (sort key, shipment, label, pill markup)
for s in store.load():
    if n := derive.review_count(s):
        items.append(((0, 0.0), s, f"{n} extraction item{'s' if n != 1 else ''} need review",
                      '<span class="badge mismatch">NEEDS REVIEW</span>'))
    for c in derive.upcoming(s, now):
        hours = (c.utc - now).total_seconds() / 3600
        soon = " soon" if hours < derive.SOON_HOURS else ""
        items.append(((1, hours), s, c.label,
                      f'<span class="pill{soon}">{derive.fmt_dt(c.utc)} UTC</span>'))
items.sort(key=lambda i: i[0])

if not items:
    style.empty("Nothing due. Upload a booking confirmation to start tracking cut-offs.")
    st.stop()

with st.container(border=True):
    for i, (_, s, label, pill) in enumerate(items):
        main, badge, link = st.columns([6, 2, 1], vertical_alignment="center")
        main.markdown(
            f'<div class="item-main"><span class="job">{style.esc(s.job)}</span> '
            f'<span class="muted">·</span> {style.esc(label)}'
            f'<div class="cust">{style.esc(s.customer)}</div></div>',
            unsafe_allow_html=True,
        )
        badge.markdown(pill, unsafe_allow_html=True)
        link.page_link("views/shipment.py", label="Open", query_params={"job": s.job})
        if i < len(items) - 1:
            st.divider()
