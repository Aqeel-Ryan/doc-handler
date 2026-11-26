---
type: guide
status: current
summary: "The data hub: the job record shared by every module and fed by MARSA, the company's TMS / ERP and email and documents; field provenance, who wins when sources disagree, and writes back to the TMS through the ApprovalGate."
known-issues:
  - "The REST and CargoWise adapters have only been run against local sandbox servers. A real CargoWise (or any TMS) connection needs the customer's test environment and credentials: docs/EXTERNAL_DEPENDENCIES.md; until then it refuses with 'not connected'."
  - "CargoWise reading is eAdaptor-style, one level of XML (child elements of a record). A different message shape needs an adapter change."
  - "Inbound covers jobs and the fields of the job record. Quotes, charges, invoices, bookings, statuses and documents from a TMS are not read yet (A2b), and the outbound groups are written by the modules in A2b; today a write is queued through the API/engine."
  - "The Connections and Modules screens come with A2c; the API is complete."
tags: [marsa/workflow, marsa/integrations]
---
# The data hub

**One job record per cargo.** A company that licenses one module still runs the rest of its work in its own TMS / ERP and email. So a licence decides which screens, actions, tools and scheduled jobs a company gets, and never which job data a licensed module can see. The record is fed by three sources: MARSA's modules, the TMS, and email and documents (and a person can always set a value).

**Every field remembers its source.** `job_field_source` keeps, per field of the job record (`HUB_FIELDS` in `packages/module-workflow/src/hub/fields.ts`), where the value came from (module / tms / document / email / person), the evidence and when. `GET /jobs/:id/sources` shows it.

**When sources disagree.** The Owner's source rule per group of fields (`cargo`, `commercial`, `accounting`, `customs`, `status`) lists the sources strongest first. Defaults: documents win cargo facts (weights, containers, parties), the TMS wins commercial and accounting fields, MARSA wins what its licensed module produces; a person always wins. A source updating its own earlier value just updates it. A value that loses to the current one is never written: it becomes an **open conflict** (once per proposed value), and a person keeps the current value or takes the proposed one, with a reason. A value whose source nobody can name is never silently replaced. Every change is audit-logged with before, after and source.

**Connections** (`/hub/connections`, Owner): `file` (a CSV a person uploads, mapped by the company, plus a CSV of what MARSA produced), `rest` (the company's endpoint, GET for records and POST for writes, with a field mapping) and `cargowise` (an XML query message in, shipment records out). The mapping is previewed against the real answer before saving (`/hub/connections/:id/preview`). A sync is idempotent (the TMS's own id is kept in `hub_external_ref`) and failures mark the connection and are reported. Secrets are never stored: settings name an environment variable. "Refresh from TMS" is `POST /hub/connections/:id/refresh`; the worker pulls scheduled (non-file) connections every pass. New jobs are made in the connection's entry department, and inbound data flows whatever modules the company has.

**Writing to the TMS** (`hub/outbound.ts`). Every write is an outbound action: it waits for a person's approval through the ApprovalGate (exactly what will be sent, recorded against its content hash; sanctions blocks apply), unless the Owner let the **status** group go on its own, which is the only group that can be: money (charges) and customs fields are never sent without a person. Each group belongs to a module (`GROUP_MODULE`); a module that is off or in grace sends nothing. A value that came from the TMS is never sent back unchanged (no loops). A push is tried three times with a short backoff; a refusal or the third failure dead-letters it, and it shows in Tasks > Errors with Retry (a new approval). What waits shows in Tasks under "Needs permission to send".
