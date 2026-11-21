---
type: guide
status: current
summary: "Supplier invoices (by form, CSV, or as an emailed PDF or scan read like any document) matched to jobs and compared line by line, per-module Insights, Alex (a model picks one of 11 fixed tools, as the person, cites records, never sends), Build with Alex (config only, strict schema, Owner approves), and alert delivery to a person's own Telegram and email."
known-issues:
  - "No plan limits or prices are on file until someone inserts plan_limit rows (END-CHECKLIST F11); every proposal then says 'no price on file'."
  - "Scheduled reports and alert rules raise in-app alerts and snapshots; a person who turned on Telegram or email alerts also gets them there (D-52), but a report itself is never emailed."
  - "Only the payment reminder and the status update templates are used by the automation; other template keys are not offered."
  - "A scanned low-resolution supplier invoice reads worse than a PDF (172 of 190 values on the synthetic set, 100% on the PDFs); a figure that does not reconcile is shown to Accounts, not used. A job without a shipment is matched only by its reference."
  - "Alex and Build with Alex use the model when a recording or a live key is there; one Arabic question in the synthetic set (errors in the documents of a shipment) returns unparseable output from Haiku and falls back to the rules. Accuracy figures are on made-up sets only."
  - "Telegram approval works only where Telegram arrives by webhook (production). Local polling has no approval hook."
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

## Supplier invoices by email
A supplier's invoice sent as a PDF or a scan goes through the normal document pipeline as the **supplier invoice** type (title cues such as "Freight invoice", "Terminal invoice", "Haulage invoice"; OCR that drops the spaces still matches; a plain "Invoice" stays the forwarder's). The mail is filed on the shipment by its references (our reference, **the reference of a job on it**, booking, B/L, container). The worker (or "Read invoices from email now" on `/invoices`) then turns each **applied** document into one purchase invoice (`source = document`), matches it to the job by the references on the invoice or, failing that, by the one job on the shipment it was filed on, compares the lines and raises the differences as tasks. A document still in review is not used until a person confirms it. A document that cannot be used (supplier, number, currency or lines unreadable; lines that do not add up to the printed total; the same supplier invoice number twice) is **shown to Accounts** on `/invoices` with a task, never silently dropped or posted. A supplier invoice is always read with the v2 field catalogue, whatever the company's extraction v2 setting, because v1 has no schema for its lines. The form and the CSV still work. Evidence boxes, Review and the field catalogue are the normal ones (`docs/reference/DOCUMENT-FIELDS.md`). Synthetic invoices and their accuracy: [[docs/records/PARITY-EVAL]].

## Alex chooses with the model (D-53)
The model (Haiku, recorded or live) names one of the 11 tools and its arguments; they are validated, a reference must be in the question, and the rules answer whenever the model gives no valid tool. Accuracy on 71 made-up English and Arabic questions: [[docs/records/ALEX-TOOL-CHOICE-EVAL]].

## Build with Alex, read by the model (D-53)
The proposal must pass a strict schema for the five kinds; anything else is not used, and what neither the model nor the rules can place is a change request. Accuracy, with a held-out set: [[docs/records/ALEX-BUILD-EVAL]]. An Arabic-only column name gets a valid stable key made from the name.

## Alerts to your own Telegram and email (D-52)
Account → "Get my alerts on Telegram and email". Off until you turn it on; per kind (your alert rules, a report ready, a task given to you, a customs hold, an arrival moved, a possible sanctions match, a draft waiting) and per channel; a daily summary at the hour you choose; in English or Arabic. Only to your own linked chat and confirmed address. For a status update or payment reminder draft, Telegram offers "Read and approve": tap 1 shows the exact text, tap 2 sends it through the normal Send route and ApprovalGate from your own mailbox.
