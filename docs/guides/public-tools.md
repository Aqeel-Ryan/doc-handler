---
type: guide
status: current
summary: "The four public tools under /tools (no sign-in, client-side only): Incoterms 2020 reference (EN/AR, printable), demurrage and detention calculator (your own rates), ROI calculator (shareable link) and a consignment note template."
known-issues:
  - "The Incoterms text is my plain-language summary, not the ICC wording, and the Arabic names are the usual trade renderings that no translator has reviewed. It says so on the page."
  - "The consignment note is a template, not the official CMR form (whose boxes and printing are prescribed). It says so on the page."
  - "The ROI calculator's first figures are examples to be replaced; no vendor price or benchmark is built in."
---
# Public tools (`/tools`)

No sign-in (`/tools` is a public prefix in `apps/web/middleware.ts`), no sidebar, English or Arabic (the `lang` cookie, with a switch on the page). **Nothing calls the API**: an end-to-end test fails if any request goes to `/api/`. The logic is in `apps/web/lib/tools/` and is unit-tested (`apps/web/test/tools.unit.test.ts`).

- **Incoterms 2020** (`/tools/incoterms`): the eleven rules, filter all, any mode (7) or sea only (4), who clears export, carries the main carriage, insures, unloads and clears import, where the risk passes, a note per rule. Printable (print view drops the controls).
- **Demurrage and detention** (`/tools/demurrage`): you enter the dates, free days, containers, calendar or working days (and which weekend) and your own tiered daily rates; it shows days counted, chargeable days, a per-tier breakdown, per container and total. It warns when your tiers leave chargeable days unpriced rather than guessing a rate, and refuses overlapping or malformed tiers.
- **ROI** (`/tools/roi`): your volumes, minutes saved, hourly cost, mistakes avoided and what the tool costs; value, net, ROI and payback. The inputs are in the address, so "Copy a link" shares the result; a bad value in a link falls back to the default.
- **Consignment note template** (`/tools/consignment-note`): the usual boxes, checks (required boxes, numbers, a real date), a printable note with signature lines, and copy as text. Nothing is stored.
