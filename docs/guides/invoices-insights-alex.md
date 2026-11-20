---
type: guide
status: current
summary: "Phase 8: supplier invoices matched to jobs and compared line by line (posted only through the ApprovalGate), per-module Insights, the Alex assistant (fixed tools, as the person, cites records, never sends) and Build with Alex (config only, previewed, Owner approves, code requests only logged)."
known-issues:
  - "Alex chooses a tool by fixed rules (words and a reference), not by a model; a question phrased unusually is answered 'I can only help with...'. A model chooser can be added later behind the same fixed tools."
  - "No plan limits or prices are on file until someone inserts plan_limit rows (END-CHECKLIST F11); every proposal then says 'no price on file'."
  - "Scheduled reports and alert rules only raise in-app alerts and snapshots; nothing is emailed."
  - "Only the payment reminder and the status update templates are used by the automation; other template keys are not offered."
---
# Supplier invoices, Insights, Alex (Phase 8)

## Supplier invoices (`/invoices`, module `invoices`, Accounts, Owner, Manager)
- Record by form or CSV (one row per line). A job is found by our job reference, B/L, booking number or container; exactly one match is "matched", none "not matched", several "ambiguous" (assign by hand).
- **Check** compares each line with the agreed cost (quote or partner rate, converted at the stored exchange rate, 0.5% tolerance): as agreed, more, less, not agreed, at cost, or not compared. Agreed costs the supplier did not bill are listed. A task is made per invoice with differences.
- Lines that do not belong are flagged: a duty or tax is not our cost; it is re-billed **at cost** (no margin).
- A person accepts or disputes each difference. **Posting** adds accepted lines to the job and needs the ApprovalGate (`purchase_invoice_post`) with a content hash of exactly what was on screen; the sanctions guard applies. Nothing is sent from here.

## Insights (`/insights`, entitlement `insights`)
Reports: jobs (volumes, ageing, SLA), quotes (win rate), inbox (unmet requests, agreement), documents (extraction accuracy), automation, accounts (receivables), margin. Each follows the person's visibility; margin only with `margin.view` (otherwise 404). Each figure carries its definition.

## Alex (`/alex`)
Fixed tools run as the signed-in person (no SQL): where is a shipment/job, open problems, quote status (margin only with `margin.view`), win rate, receivables, supplier invoice differences, my tasks, create a task (for themself), draft a status update (a draft, never sent). Every answer lists the records it used with links; every exchange is logged (`alex_message`).

## Build with Alex (config only)
A request is read by fixed rules into one of five kinds: custom column (job/shipment/booking), saved view, scheduled report, alert rule, message template. Alex shows a **preview** (what it does now) and the **plan impact** (against `plan_limit`; no row means "no price on file"). The company **Owner approves** through the ApprovalGate (`config_change`); only then is it saved. Template placeholders are checked. Anything needing code (integration, calculation, new screen, permission change) is logged in `change_request` and **not executed**. The worker (`configEverywhere`) runs alert rules (once per item and recipient, only items the recipient may see) and scheduled reports (as the recipient).
