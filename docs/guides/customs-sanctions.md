---
type: guide
status: current
summary: "Phase 6: customs rules from the company's own uploads ('No rule configured' otherwise), sanctions lists the company imports, Arabic/English matching, a hit blocking outbound until a named person decides it, bonded cargo, and the declaration pack (MARSA files nothing)."
known-issues:
  - "No sanctions list and no customs rule is shipped: until the company imports them, screening says 'no lists' and the customs screen says 'No rule configured'."
  - "List formats are CSV and JSON only; a publisher's own XML or SDN layout needs an adapter once the lists are chosen."
  - "Matching is a screening aid tuned on synthetic names (docs/records, sanctions-match.unit.test.ts); its threshold is a company setting, and real lists need a calibration pass before it is trusted."
  - "The built-in Qatar import requirements (packages/module-requirements/src/jurisdictions.ts) predate this phase; the company's uploaded rules are what the Customs screen shows."
tags: [marsa/customs, marsa/sanctions]
---
# Customs rules, sanctions and bonded cargo

## Rules MARSA does not invent

- **Duty and the tariff line** come from the tariff database in `packages/module-requirements/data` (the company's own). No line found: the Customs screen says **No rule configured**.
- **Required documents and permits** come only from rules the company uploads (`/customs-rules`, Owner, Manager or declarant): a CSV with `hs` (2 to 12 digits), `direction`, `regime`, `documents` and `permits` (`|` separated) and `note`. The longest matching HS prefix for the job's direction and procedure wins. No match: **No rule configured**. Every row's source line is shown beside the answer. Synthetic example: `fixtures/sanctions/sample-rules.csv`.

## Sanctions

1. **Lists are the company's.** MARSA chooses none. The Owner or a Manager imports a CSV or JSON file at `/sanctions`, saying which list it is, its version and the date the publisher put on it. The same file twice, a date in the future, or a version older than the active one is refused; a newer version supersedes the old (kept for history).
2. **Screening.** Shipper, consignee and notify party (from the documents), the job's customer, and the vessel (by name and IMO) are compared with every active list. Arabic and English names meet each other: diacritics and spelling variants are normalised, company forms and "al/bin" are ignored, and names are compared on their consonants (so محمد الراشد meets Mohammed Al Rashid). An identifier (registration number, IMO) that matches exactly is a hit whatever the name. A shorter name wholly inside a longer listed one is a candidate too. The threshold (default 0.88) is a company setting.
3. **What is kept.** Every screening stores the list names, versions and dates it used (even when clear, even when there were no lists), who or what ran it, and the parties.
4. **A hit blocks outbound.** While a hit on a shipment is open the ApprovalGate refuses every outbound approval for it (email, job message, WhatsApp, booking push, port pre-notification, declaration pack), before anything is recorded. Every place a gate is built passes the guard; a test fails if one does not.
5. **A named person decides.** Only the Owner, or a person the Owner named a *sanctions officer* (Team page), decides each hit: *not the same party* or *released*, with a reason in words. The decision is kept with their name and audited. A decided hit stays decided; a hit whose party was corrected closes itself ("no longer matches").
6. **When it runs.** On every list import (all live shipments at once), on a timer in the worker (shipments whose parties and lists have not changed are skipped), and by "Screen now" on the shipment.

## Customs procedure, bonded cargo and the declaration

- Customs records the procedure (clearance, bonded, transit, re-export) and, for bonded cargo, the warehouse and the **date they were given** (MARSA assumes none). A reminder alert goes to the people on the shipment when that date is within the company's window (7 days unless changed), once per job and date.
- **Only the declarant can record a declaration as filed** (role Customs declarant, or the capability the Owner grants); not even the Owner can. MARSA **submits nothing to any customs system.** It produces the **declaration pack** (worksheet, kind and procedure, required documents and permits from the company's rules, sanctions status; text and CSV), the declarant enters it by hand, and a person types in the declaration number and each status that follows. The pack is refused while a sanctions hit is open, and every export is audited.

Tests: `apps/api/test/sanctions.db.test.ts` (23, synthetic data), `packages/module-workflow/test/sanctions-match.unit.test.ts`, `apps/api/test/approval-gate.unit.test.ts`, `apps/api/test/declarant.db.test.ts`, browser journeys in `e2e/specs/inbox.spec.ts`.
