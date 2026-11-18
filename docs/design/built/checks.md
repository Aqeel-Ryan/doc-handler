---
type: record
status: stale
summary: "Last run of the sign-in, roles and add-a-shipment browser checks (tools/dev/e2e.ts), 29 Oct 2026."
known-issues:
  - "Old run; re-run the script for a current result"
tags: [marsa/ui, marsa/eval]
---
# Browser checks (tooling/e2e.ts)

Run 2026-10-29T14:02:29.606Z against the dev app in Chrome (headless).

| Check | Result | Detail |
|---|---|---|
| keyboard: sign in | pass | /guided |
| first visit opens the guided first shipment | pass | /guided |
| keyboard: add a shipment | pass | KB-MVTM39Y9 |
| keyboard: focus ring visible (3px) | pass | 3px |
| font: Figtree, self-hosted and loaded | pass | Figtree, system-ui, -apple-system, "Segoe UI", sans-serif |
| ground #F5F6F4 | pass | rgb(245, 246, 244) |
| ink #16242C | pass | rgb(22, 36, 44) |
| base 16px | pass | 16px |
| h1 34px 700 | pass | 34px 700 |
| h2 22px | pass | 22px |
| card title 19px | pass | 19px |
| cards 16px radius, hairline, no shadow | pass | 16px none rgb(221, 226, 224) |
| accent #0B6B73 on primary button, 12px radius, 46–52px tall | pass | rgb(11, 107, 115) 12px 48 |
| chips 8px radius, 14px | pass | 8px 14px |
| summary pills fully rounded | pass | 999px |
| nav active = accent 12% on white | pass | color(srgb 0.885176 0.930353 0.934118) |
| search 12px radius | pass | 12px |
| white sidebar | pass | rgb(255, 255, 255) |
| every visible control at least 44px tall | pass | [] |
| phone width: no sideways scrolling on Team | pass | 0px |
| phone width: no sideways scrolling on Today | pass | 0px |
| invite page names the role in plain words | pass |  |
| Finance: no "Look at it", "Check it" or "Ask … to fix it" | pass | Open / Open / Open / Open / Open |
| Finance: "Open" offered | pass |  |
| Finance: no New shipment button | pass |  |
| cleanup: e2e Finance account deactivated | pass |  |
