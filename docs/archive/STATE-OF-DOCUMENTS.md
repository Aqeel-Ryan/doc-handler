---
type: record
status: archived
summary: "How documents, values and tracking were modelled before the document-versions build. Superseded by DOCUMENT-FIELDS and the code."
aliases: ["State of documents"]
tags: [marsa/extraction, marsa/spec]
---
# State of documents (read before the document-versions build)

Written at the start of the "versions, real-world extraction, review that finishes the job" build. It describes what the repo does today; the build only adds what is missing.

## How things are modelled today

| Thing | Where | Notes |
|---|---|---|
| Document (a slot) | `document` (migration 0001) | One row per document on a shipment: `doc_type`, `status` (received, triage, extracting, review, applied, match_conflict, rejected, failed). |
| Versions | `document_version` | **Already exists**: `version_no` per document, file hash, object key, filename, envelope (where it came from: upload or email). Dedupe is per tenant by file hash. A manual upload that declares a type already on the shipment becomes the **next version of that document automatically** (`ingest/upload.ts`). There is no "replaced by" record, no read-only state, no confirmation step. Every query reads the highest `version_no`. |
| Extracted values | `extracted_field` (+ `extraction` cache) | One row per value per document version, keyed by a path such as `cargo.gross_weight_kg` or `cargo.containers[0].number`. Raw text, normalised value, confidence, page, bounding box, source (llm or human). Superseded rows are kept. |
| Field catalogue | `packages/kernel/src/fields.ts` | `FIELD_CATALOGUE` (one definition per field) and `DOC_FIELDS` (which fields each document type carries). It drives the model schema, normalising, review and rules. It has **no notion of "expected / optional / not on this document"**: every listed field is asked for and a missing one shows as a dash in Review. |
| Problems | `finding` | Rule, severity, state (open, resolved, accepted, waived, false_positive), `field_path`, `subject_document_id`, `owner_party_role`, `evidence` (a list of `{role, docType, raw, documentId, fieldId, ...}`), deadline. The owner is the party role of the document's issuer (`DOC_ISSUER`). Findings are recomputed as a delta by fingerprint; one that stops reproducing closes. |
| Rules | `rules/*.yaml` | R1 consignee, R2 packages, R3 shipper, R4 HS code set, R5 container set, R6 gross weight (tolerance), R7 container check digit (format), R8 volume, R9 HS code format, P1 required documents (presence). |
| Required documents | `module-requirements` (`jurisdictions.ts`) + P1 | Qatar mainland import only: commercial invoice, packing list, certificate of origin, bill of lading. Free zones, exports and other countries return **no requirements** (nothing is invented). The shipment page lists findings, not a checklist. |
| Review items | `queries.reviewItems`, `review_task` | Kinds: classification_triage, extraction_review, manual_verification, match_conflict (plus subtype choice). The Review walk (`/review/...`) is one document at a time with Confirm / Correct / Skip and "Save and next". |
| People | `shipment_participant` (our own users), `party` + `contact` (outside parties with a role and email) | A shipment does **not** record which external contact is the shipper, consignee or carrier; messages pick a contact per finding. |
| Chases and messages | `message_draft`, `outbound_message`, `mail_link`, `mail_message` | A draft is computed per finding; Send, Edit, Copy exist. Mail bodies are not stored. Sending is only ever started by a person. |
| Alerts | `user_alert` (0017) | Per-person list with read state. Only deletion alerts exist today. |
| Vessel / journey data | `routing.vessel`, `routing.voyage`, `routing.imo`, `routing.pol`, `routing.pod`, `routing.etd`, `routing.eta_pod`, `routing.eta_final` as **single values per document** | `packages/module-tracking` is an interface that returns "unavailable". No legs, no provider, no history. |

## What exists and what does not

| Question | Answer |
|---|---|
| Document versions | Exist at storage level (v1, v2…). Missing: replacement proposals and confirmation, "Replaced by v2" display, re-check after replacement, source shown. |
| Line items | **Invoice lines exist** as a list (`commercial.lines`: description, quantity, unit price, amount). No HS code, weight, unit or marks per line. The packing list has **no lines**. |
| Journey legs | Do **not** exist. Only one vessel/voyage/POL/POD per document. |
| Containers | v1 (default): a list (`cargo.containers`: number, seal, size/type), no figures per container. v2 (`GROUPS_V2`, company switch): one item per container printed, each with packages, gross weight, measurement, goods and HS code. Compared per container across B/L, packing list and arrival notice, and summed against a total **only when the document prints one** (`V2.totals.container_*`). The review page shows one section per container; a reviewer can add a value, add a missed container or remove an invented one. The check digit is verified (rule R7, `tier-a.ts`); its finding names the container. |
| Totals checks | Gross weight (tolerance) and package count compare **document totals** only. Nothing sums lines. |
| Pairing across documents | Set comparison by value (HS codes, container numbers). No keyed pairing and no "a person decides" step. |

## What the extraction returns for each document type (`DOC_FIELDS`)

Every type returns its listed scalars (value, page, box, confidence) and lists. Totals are verbatim with units.

- Booking confirmation: booking no., shipper, consignee, notify, vessel, voyage, IMO, ports, SCAC, ETD, ETA POD, SI/VGM/cargo cut-offs, package and weight totals, goods description, containers.
- Commercial invoice: invoice no., issue date, parties, vessel, voyage, POL, place of delivery, totals, HS codes (a flat list), currency, total, incoterm, country of origin, invoice lines.
- Packing list: document and invoice no., consignee, place of delivery, totals, net weight, HS codes, containers. No lines.
- Shipping instruction, draft and final B/L: booking or B/L no., parties, vessel and voyage, IMO, ports, receipt place, ETD, totals, goods, HS codes, containers.
- Certificate of origin, CFS receipt, VGM, arrival notice, delivery order, customs declaration, forwarder invoice, proof of delivery, quotation: the lists in `fields.ts`.
- The B/L is one family (draft and final share a catalogue). Master versus house B/L is **not** distinguished.

## What this build adds (slices)

S2 catalogue with expected / optional / not-on-document, plus line, leg and container structures. S3 extraction v2 (OFF by default) with keyed matching, totals and pairing tasks. S4 replacement proposals. S5 review that finishes the job. S6 documents checklist. S7 tracking module. See [[docs/archive/BUILD-PROGRESS]].
