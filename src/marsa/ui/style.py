"""Look and feel ported from marsa-ui.html: its palette, fonts and component
classes, plus small helpers that emit those components as HTML.

Snippets are emitted on a single line: st.markdown treats indented lines as
code blocks. Every interpolated value goes through `esc`."""

import html

import streamlit as st

esc = html.escape

ICONS = {
    "ship": '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M3 17l2 3h14l2-3-9-3-9 3z"/><path d="M6 15V9h12v6M9 9V6h6v3M12 3v3"/></svg>',
    "doc": '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M14 3H7a1 1 0 00-1 1v16a1 1 0 001 1h10a1 1 0 001-1V7l-4-4z"/><path d="M14 3v4h4M9 12h6M9 16h6"/></svg>',
    "check": '<svg class="ok-ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
    "flag": '<svg class="flag-ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M5 21V4M5 4h11l-2 4 2 4H5"/></svg>',
}

CSS = """
@import url('https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@400;500;600&family=IBM+Plex+Sans:wght@400;500;600;700&display=swap');
:root{
  --navy:#1c2836; --navy-2:#2a3746; --navy-line:#2f3c4b;
  --bg:#eceff2; --panel:#ffffff; --line:#e3e7ec; --line-2:#d5dbe2;
  --ink:#1a2533; --ink-2:#4a5566; --ink-3:#8a94a3;
  --teal:#1f7a6e; --teal-bg:#e1f1ee; --teal-line:#a9d6ce;
  --amber:#b45309; --amber-bg:#fdf1e3; --amber-line:#f3c99a;
  --red:#b42318; --red-bg:#fdecea;
  --sans:'IBM Plex Sans',system-ui,sans-serif;
  --mono:'IBM Plex Mono',ui-monospace,monospace;
}
.stApp{background:var(--bg);color:var(--ink)}
header[data-testid="stHeader"]{background:transparent}
.block-container{padding-top:2rem;max-width:1400px}

/* Sidebar */
section[data-testid="stSidebar"]{background:var(--navy)}
section[data-testid="stSidebar"] *{color:#dfe5ec}
section[data-testid="stSidebar"] [data-testid="stSidebarContent"]{padding-top:0}
.brand{display:flex;align-items:center;gap:14px;padding:4px 4px 18px;border-bottom:1px solid var(--navy-line);margin-bottom:10px}
.brand .logo{width:37px;height:37px;border-radius:6px;background:var(--teal);display:grid;place-items:center;font-family:var(--mono);font-weight:600;color:#fff !important}
.brand b{display:block;font-size:17px;letter-spacing:.02em;color:#fff !important}
.brand small{display:block;font-size:12px;letter-spacing:.14em;color:#9aa7b6 !important;margin-top:2px}
section[data-testid="stSidebar"] a[data-testid="stPageLink-NavLink"]{padding:10px 14px;border-radius:6px}
section[data-testid="stSidebar"] a[data-testid="stPageLink-NavLink"]:hover{background:#243241}
section[data-testid="stSidebar"] a[data-testid="stPageLink-NavLink"] p{font-size:16px;font-weight:500}
section[data-testid="stSidebar"] a[data-testid="stPageLink-NavLink"][aria-current="page"],
section[data-testid="stSidebar"] a[data-testid="stPageLink-NavLink"].active{background:var(--navy-2)}
.side-foot{border-top:1px solid var(--navy-line);margin-top:18px;padding-top:14px;font-size:13.5px;color:#a9b4c1 !important;line-height:1.6}
.side-foot .dot{display:inline-block;width:8px;height:8px;border-radius:50%;margin-right:6px;vertical-align:middle}
.side-foot .dot.up{background:#3fb8a6} .side-foot .dot.down{background:#e07a5f}

/* Page head */
.page-head h1{margin:0;font-size:22px;font-weight:700;color:var(--ink);padding:0}
.page-head p{margin:4px 0 0;color:var(--ink-2);font-size:15px}
.mono,.mono *{font-family:var(--mono)}
.muted{color:var(--ink-3)}
.arrow{color:var(--ink-3);margin:0 4px}

.card{background:var(--panel);border:1px solid var(--line);border-radius:6px;overflow-x:auto}
.empty{border:1px dashed var(--line-2);border-radius:6px;background:var(--panel);padding:24px;text-align:center;color:var(--ink-3)}

/* Tables */
table.mt{width:100%;border-collapse:collapse;margin:0}
table.mt th{font-size:12px;letter-spacing:.08em;text-transform:uppercase;color:var(--ink-2);font-weight:600;text-align:left;padding:12px 14px;background:#f7f9fb;border:0;border-bottom:1px solid var(--line)}
table.mt td{padding:11px 14px;overflow-wrap:break-word;border:0;border-bottom:1px solid #eef1f4;vertical-align:middle;font-size:14.5px}
table.mt tr:last-child td{border-bottom:0}
.doc-type{display:flex;align-items:center;gap:10px;font-weight:600}
.doc-type svg{width:17px;height:17px;color:var(--ink-3);flex:none}
.count-dot{display:inline-grid;place-items:center;width:19px;height:19px;border-radius:50%;background:#fbe7c6;color:var(--amber);font-size:11.5px;font-weight:700;margin-left:6px}
.badge{display:inline-block;white-space:nowrap;font-size:12px;font-weight:700;letter-spacing:.06em;padding:4px 9px;border-radius:3px;border:1px solid;line-height:1.5}
.badge.match{background:var(--teal-bg);border-color:var(--teal-line);color:var(--teal)}
.badge.mismatch{background:var(--amber-bg);border-color:var(--amber-line);color:var(--amber)}

/* Shipment detail */
.dh{background:var(--panel);border:1px solid var(--line);border-radius:6px;padding:18px 24px 18px}
.dh-grid{display:flex;justify-content:space-between;gap:24px;flex-wrap:wrap}
.dh-title{display:flex;align-items:center;gap:12px}
.dh-title h1{margin:0;padding:0;font-family:var(--mono);font-size:24px;font-weight:600;color:var(--ink)}
.tag{font-size:12px;letter-spacing:.06em;border:1px solid var(--line-2);border-radius:3px;padding:3px 8px;color:var(--ink-2);font-weight:600;text-transform:uppercase}
.dh-sub{margin-top:10px;color:var(--ink-2);font-size:16px;line-height:1.7}
.dh-right{text-align:right;color:var(--ink-2);font-size:15.5px;line-height:1.7}
.vessel{display:inline-flex;align-items:center;gap:8px}
.vessel svg{width:16px;height:16px;color:var(--ink-3)}
.cutoffs{display:flex;gap:12px;margin-top:16px;flex-wrap:wrap}
.cut{min-width:176px;border:1px solid var(--line);border-radius:4px;padding:10px 16px 12px;background:var(--panel)}
.cut small{display:block;font-size:12px;font-weight:600;letter-spacing:.08em;text-transform:uppercase;color:var(--ink-2)}
.cut span{display:block;margin-top:6px;font-family:var(--mono);font-size:16px;color:var(--ink)}
.cut em{display:block;margin-top:2px;font-style:normal;font-family:var(--mono);font-size:12.5px;color:var(--ink-3)}
.cut.next{background:var(--amber-bg);border-color:var(--amber-line)}
.cut.next small{color:var(--amber)}
.cut.past{opacity:.55}
.cut.flag{border-color:var(--amber-line)}

.sec-head{margin:22px 0 10px}
.sec-head h2{margin:0;padding:0;font-size:14px;font-weight:600;letter-spacing:.08em;text-transform:uppercase;color:var(--ink-2)}

.ref-head{display:flex;justify-content:space-between;padding:12px 16px;border-bottom:1px solid var(--line)}
.ref-head b{font-size:14px;letter-spacing:.06em;text-transform:uppercase}
.ref-head span{font-size:13.5px;color:var(--ink-3)}
.ref-row{display:grid;grid-template-columns:28px 170px 1fr;align-items:start;padding:11px 16px;border-bottom:1px solid #eef1f4}
.ref-row:last-child{border-bottom:0}
.ref-row .k{font-size:13.5px;font-weight:600;letter-spacing:.06em;text-transform:uppercase;color:var(--ink-2)}
.ref-row .v{font-size:15.5px;color:var(--ink)}
.ref-row .v.mono{font-size:15px}
.ref-row svg{width:17px;height:17px;margin-top:2px}
.ref-row .sub{display:block;color:var(--ink-3);font-size:13px;margin-top:3px;font-family:var(--mono)}
.ok-ic{color:var(--teal)} .flag-ic{color:var(--amber)}
.vs{display:block;color:var(--amber);font-size:13.5px;margin-top:4px;font-family:var(--mono)}

.finding{background:var(--panel);border:1px solid var(--line);border-left:4px solid var(--amber);border-radius:6px;padding:14px 20px;margin-bottom:12px}
.f-top{display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;font-size:13.5px;color:var(--ink-2)}
.f-top .sev{color:var(--amber);font-weight:700;letter-spacing:.06em}
.finding h3{margin:8px 0 10px;padding:0;font-size:17px;color:var(--ink)}
.f-meta{display:grid;grid-template-columns:110px 1fr;gap:4px 12px;font-size:14px;color:var(--ink-2);line-height:1.5}
.f-meta b{color:var(--ink);font-weight:600}

.result{margin-top:14px;padding:14px 16px;border-radius:4px;font-size:14.5px;line-height:1.5}
.result.ok{background:var(--teal-bg);border:1px solid var(--teal-line);color:#15564d}
.result.err{background:var(--red-bg);border:1px solid #f4b8b1;color:var(--red)}
.result .code{font-family:var(--mono);font-weight:600}

/* Today */
.item-main .job{font-family:var(--mono);font-weight:600;letter-spacing:.02em}
.item-main .cust{color:var(--ink-3);font-size:14px;margin-top:2px}
.pill{font-family:var(--mono);font-size:13.5px;padding:3px 8px;border-radius:3px;background:#f1f3f5;color:var(--ink)}
.pill.soon{background:var(--amber-bg);color:var(--amber)}

/* Streamlit widgets */
div[data-testid="stFileUploaderDropzone"]{background:#f7f9fb;border:1px dashed #c9d1da;border-radius:4px;min-height:150px}
div[data-testid="stFileUploaderDropzone"]:hover{background:#eef4f3;border-color:var(--teal)}
.stButton button[kind="primary"]:disabled{background:#8a929b;border-color:#8a929b;color:#fff}
div[data-testid="stVerticalBlockBorderWrapper"]:has(> div > div > .upload-marker){background:var(--panel)}
label[data-testid="stWidgetLabel"] p{font-size:12px;font-weight:600;letter-spacing:.08em;text-transform:uppercase;color:var(--ink-2)}
"""


def inject() -> None:
    st.markdown(f"<style>{CSS}</style>", unsafe_allow_html=True)


def html_block(markup: str) -> None:
    st.markdown(markup, unsafe_allow_html=True)


def page_head(title: str, subtitle: str = "") -> None:
    sub = f"<p>{esc(subtitle)}</p>" if subtitle else ""
    html_block(f'<div class="page-head"><h1>{esc(title)}</h1>{sub}</div>')


def sec_head(title: str) -> None:
    html_block(f'<div class="sec-head"><h2>{esc(title)}</h2></div>')


def empty(text: str) -> None:
    html_block(f'<div class="empty">{esc(text)}</div>')


def result(kind: str, markup: str) -> None:
    """kind is "ok" or "err"; `markup` must already be escaped."""
    html_block(f'<div class="result {kind}">{markup}</div>')


def table(headers: list[str], rows: list[list[str]]) -> str:
    """Cells must already be escaped HTML."""
    head = "".join(f"<th>{esc(h)}</th>" for h in headers)
    body = "".join("<tr>" + "".join(f"<td>{c}</td>" for c in row) + "</tr>" for row in rows)
    return f'<div class="card"><table class="mt"><thead><tr>{head}</tr></thead><tbody>{body}</tbody></table></div>'
