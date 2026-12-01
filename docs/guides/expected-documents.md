---
type: guide
status: current
summary: "Expected-document deadlines: a per-company rule 'document type X is expected by (cut-off, date or milestone) minus N hours' that raises a task and drafts a chase to the customer; the VGM rule ships as a disabled example."
known-issues:
  - "A rule that is switched on looks at open shipments with that cut-off or milestone recorded; a shipment whose cut-off was never read has nothing to count from, so it raises nothing."
  - "A file whose anchor was more than 14 days ago is not chased (an old file is not an alarm)."
  - "There is no 'missing VGM' rule built in: the VGM example is this generic rule, disabled until a company enables it."
---
# Expected documents

`/expected-documents` (Owners and Managers, module Documents). A rule: **document type X is expected by (anchor) minus N hours**. The anchor is a cut-off or date on the shipment (`si_cutoff`, `vgm_cutoff`, `cy_cutoff`, `etd`, `eta_final`, `last_free_day`, ...) or `milestone:<kind>` (the time that milestone was recorded). Direction: any, import or export. When the time comes and no live document of that type is on the shipment (a rejected one does not count), MARSA **raises a task** for the job's owner (or, with none, the Owners, Managers and Operations), as an alert too, and **drafts a chase** to the customer (a `document_request` draft, in Arabic for an Arabic customer name) for a person to read and send. One hit per rule and shipment. Rules start **disabled**; the VGM rule (24 hours before the VGM cut-off, export) appears once as a disabled example. The worker runs it every minute with the other passes. Code: `packages/module-workflow/src/phase9/expected-documents.ts`.
