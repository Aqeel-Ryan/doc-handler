---
type: decision-log
status: current
summary: "Numbered decisions D-01 onwards: every departure from the spec and every judgment call, with \"if you disagree\"."
known-issues:
  - "Title still says \"Phase 1\"; entries run to D-47"
  - "The summary table at the top covers only D-01 to D-23"
  - "D-14 (LocalStack instead of MinIO) is superseded: docker-compose.yml uses MinIO; not marked"
aliases: ["Decision log"]
tags: [marsa/decisions]
---
# Decisions log — Phase 1

Every place this build departs from [[docs/reference/SPEC]], interprets something the spec leaves open, or makes a call that a documentation coordinator or the product owner should be able to overrule. Each entry says what to change if you disagree.

| # | Decision | Status |
|---|---|---|
| D-01 | Rule catalogue R1–R8 defined here | Agreed with product owner |
| D-02 | Dedupe and extraction cache are per tenant, not global | **Deviation from §5.2 / §8** |
| D-03 | R4 is cross-document HS consistency only | Agreed |
| D-04 | Extraction confidence and validity are separate signals | **Resolves a spec conflict** |
| D-05 | Findings close only on a positive "now agrees" | Interpretation |
| D-06 | Phase 1 OCR = PDF text layer | Recommendation |
| D-07 | No `temperature: 0` — determinism by other means | **Spec cannot be met literally** |
| D-08 | Data residency for the LLM is unresolved | **Open — needs a decision** |
| D-09–D-23 | Smaller calls | See below |

---

### D-01 — Rule catalogue

The spec refers to R1–R15 but never defines them, and its acceptance test needs R4, R6, R7 and R8. Phase 1 ships:

| Rule | Type | Field | Notes |
|---|---|---|---|
| R1.consignee_name | field_compare, `commercial` | `parties.consignee_name` | Forwarder invoice and POD excluded (addressee may legitimately be a payer or site) |
| R2.package_count | field_compare, numeric, ±0 | `cargo.package_count` | |
| R3.shipper_name | field_compare, `commercial` | `parties.shipper_name` | warning severity |
| R4.hs_code | set_compare, `hs_prefix` | `cargo.hs_codes[*]` | see D-03 |
| R5.container_numbers | set_compare | `cargo.containers[*].number` | excludes values failing ISO 6346 (D-04) |
| R6.gross_weight | tolerance_band, ±0.5% | `cargo.gross_weight_kg` | tolerance from `ground-truth.json` |
| R7.container_check_digit | format, verifier `iso6346` | `cargo.containers[*].number` | |
| R8.volume_cbm | tolerance_band, ±1% | `cargo.volume_cbm` | **1% is my choice** — CFS re-measurement moves volume slightly; a transposition is ~12%. Coordinator to confirm. |
| P1.required_documents | presence | from `module-requirements` or lane checklist | raised only when due (D-12) |

Rules are YAML in `rules/`, validated by `RuleSchema` in `kernel`. A rule file that does not validate fails the load. It is never silently skipped.

### D-02 — Per-tenant dedupe and extraction cache (deviation)

§8 asks for a **globally** unique index on `document_version.content_sha256`. That conflicts with C7. If tenant B uploads bytes tenant A already holds, a global constraint either rejects B's insert or serves B a cache row derived from A's document. Either way B learns that A holds that document, and the cached values are A's data.

Built instead: `UNIQUE (tenant_id, content_sha256)` on `document_version`, and the extraction cache keyed `(tenant_id, content_sha256, doc_type, schema_version)`. The "same booking confirmation forwarded three times" case happens inside one tenant's mailbox, so nearly all of the cost saving remains.

**To revert:** a global cache needs an explicit cross-tenant data-sharing policy, and C7 says that is a company-ending risk.

### D-03 — R4 is consistency, not classification

The planted R4 case is invoice `8708.29` against `8708.99` everywhere else. Both are well-formed, so a format-only rule cannot catch it. R4 therefore compares the **set** of HS codes on each document, at the 6-digit international level. National 8/12-digit extensions legitimately differ. It never judges whether a code is right for the goods. The UI says so wherever an HS finding appears. The HS plausibility work (density bands, Comtrade benchmarking) is not in Phase 1.

### D-04 — Confidence ≠ validity (spec conflict)

§5.2 says a deterministic validation failure drives the field's confidence to 0, and C4 suppresses anything below threshold. Taken literally, the arrival notice's `KOCU4905697` (which fails ISO 6346) would be suppressed, and the acceptance test requires it to be **detected**.

Resolution:
- A **parse** failure (unreadable date, number without a unit, not container-shaped) means the extraction is wrong. Confidence goes to 0.
- A **semantic verifier** failure on a cleanly-read value means the document is wrong. Confidence is untouched, the result is recorded in `verification_result`, and a `format` rule (R7) turns it into a finding.
- One root cause yields one finding. R5 (cross-document container compare) excludes values that failed `iso6346`, so the typo is not reported twice.

### D-05 — When a finding closes

An open finding is resolved only when its rule re-evaluates the **same subject** (`finding.subject_key`) as `satisfied`, or the subject's values change (a superseding fingerprint). A subject that becomes `skipped` (document removed) or `suppressed` (confidence dropped) leaves the finding open. Otherwise a blurry re-scan would silently "fix" a real discrepancy. Resolution and cadence cancellation happen in the same transaction.

### D-06 — OCR

- **Phase 1:** `PdfTextLayerOcr` (pdf.js). Both corpora are digital PDFs, and the text layer gives exact characters and positions at zero cost. Documents with no text layer route to review ("no OCR provider for images is configured yet"). They are never guessed.
- **Recommended next:** Azure AI Document Intelligence (layout model) behind the same `OcrProvider` port. It handles skewed scans and phone photos, Arabic and bilingual pages, and returns RTL-aware line and word geometry. If Azure Qatar Central becomes the deployment region, it is the natural fit. **Not yet confirmed:** that Document Intelligence is offered in Qatar Central. Check before committing.
- Google Document AI is the alternative if the Doha GCP region is chosen. The same caveat applies.

### D-07 — `temperature: 0`

Current Claude models reject sampling parameters, so §5.2's "temperature 0" cannot be set. Determinism and auditability come from three things instead:
1. Strict structured output (JSON Schema generated from the field catalogue) plus our own zod validation, with one repair retry and then the human queue.
2. The model is a **locator**: it copies values verbatim and cites block ids. Code checks that each value appears verbatim in the cited blocks, parses it deterministically, and assigns confidence. The model's self-reported certainty can only lower confidence, never raise it.
3. The extraction cache. In CI, recorded model output ("cassettes", `fixtures/llm-cassettes/`) is replayed, so the golden corpus tests our code deterministically.

Models: extraction on `claude-opus-5-5`, effort `medium`. Classification fallback on `claude-haiku-5-5`, effort `low`, because §5.2 asks for a cheap model there. In practice the title heuristics classify all 127 corpus documents, so the fallback is rarely needed. A refusal falls back server-side to `claude-opus-4-8`; SDK 0.110's types support only the array form of `fallbacks`.

### D-08 — Data residency for the LLM (open)

C8 requires Qatar or Gulf residency. The Anthropic API is not hosted in-region. **Phase 1 sends document text to the Anthropic API and must be used with synthetic or test documents only.** Before any real tenant data, choose one of:
- A Claude deployment in a Gulf region, if one exists on Azure (Foundry), Google Cloud, or AWS `me-central-1` / `me-south-1`. **Availability not confirmed. Check current regional model availability.**
- Fanar (QCRI/HBKU) on-premise behind `LlmProvider`, at least for the Arabic surface (§6).
- A per-tenant written residency waiver for the extraction step only.

The `LlmProvider` port makes this a configuration change, not a rewrite.

### D-09 to D-23 — smaller calls

- **D-09 Confidence scale.** The model reports `certain | likely | unsure`, mapped to 0.99 / 0.85 / 0.5. Grounding failure or parse failure → 0. Ambiguous day/month order that the document cannot prove is capped at 0.9, which forces review.
- **D-10 Agreed value.** For multi-document compares, the agreed value is the consensus (most confident supporting documents), with ties broken by `reference_priority`. A single wrong "reference" document is outvoted, not trusted. The Shipment file shows the booking confirmation's value as the reference, as in `docs/design/marsa-demo.html`.
- **D-11 Deadlines.** A finding's deadline is `lead_hours` before the milestone of the disagreeing document's stage (pre-shipment docs → SI cut-off; B/L → ETD/ETA; arrival-side docs → final ETA / last free day). Cut-off times are interpreted in the zone the document states ("Busan local time"), falling back to the port of loading. If neither resolves, no deadline is set and a manual verification task is opened.
- **D-12 Presence timing.** A missing document is a finding only once it is due within `lead_hours` of its milestone. VGM is not required on LCL shipments, where the consolidator declares it (the Argus corpus has no VGM document by design).
- **D-13 Calibration window.** The spec fixes the 15% ceiling. The window (last 50 closed findings per rule per tenant) and the minimum sample (10) are mine. Without a minimum, one false positive out of one would disable a rule. `resolved` (fixed by a corrected document) counts as a true positive; `accepted` and `waived` count as not-false.
- **D-14 Local object store.** LocalStack S3 in docker-compose, because MinIO's public images are no longer pullable. Production uses any versioned, in-region S3-compatible store; the app enables versioning at startup.
- **D-15 Auth.** Static bearer tokens mapped to a tenant (`API_TOKENS`), single tenant per the Phase 1 brief. The token determines tenant scope; nothing in a request body can. OIDC (Entra ID) comes in Phase 3.
- **D-16 Reference data.** The UN/LOCODE, SCAC and ISO 4217 seeds are partial and flagged incomplete in `ref_dataset`, so a lookup miss is `cannot_verify`, never `failed`. The full SCAC register is NMFTA-licensed. A full UNECE UN/LOCODE import is a Phase 1 follow-up.
- **D-17 USD/QAR.** Stored in `ref_fx_rate` (3.64, QCB peg), not hardcoded. The seed row says to confirm against QCB.
- **D-18 Durable timers.** `scheduled_action` exists with its unique and partial indexes, and resolution cancels its rows transactionally. The 60-second `FOR UPDATE SKIP LOCKED` claimer ships with the cadence engine in Phase 2. It needs a dedicated scheduler role whose only cross-tenant privilege is on that table, which is a design decision worth making deliberately.
- **D-19 Classification.** Title-phrase heuristics run first and must match the whole leading segment of a phrase, so body text like "Delivery order fee" never classifies a document. Below 0.80 the model is asked; below 0.80 after that, the document goes to triage. A user-declared type that the title clearly contradicts also goes to triage.
- **D-20 Quotation.** It is extracted but never reconciled. Its weights and volumes are estimates by design.
- **D-21 Unimplemented rule types.** `computed` and `temporal` are rejected at load with an explicit error.
- **D-22 Match guard.** A document whose booking or B/L number contradicts the shipment's is marked `match_conflict` and excluded from reconciliation. Without this, one mis-filed document would generate a page of false findings.
- **D-23 Toolchain.** Node 22 was installed from the nodejs.org tarball because Homebrew could not build on this machine's Command Line Tools. This is an environment note, not a product decision.

### D-24 — Settings and purge have no access control yet (open, blocks a second user)

Phase 1 has one static API token per tenant, and the web app uses a single token for every browser (D-15). So the Settings page (rule tolerance overrides) and purge of archived shipments are available to anyone who can reach the API or the web app. That is acceptable only while there is one user. **Before a second user is added, both must be restricted to an admin role**, through OIDC roles (Phase 3) or an interim admin token. Owner decision, Oct 2026: do not add an interim mechanism now.

Related choices made with the owner at the same time:
- **Scope of Settings.** Only rule tolerances are editable per tenant (`rule_override`; the YAML stays the default). The auto-apply confidence gate (0.95), the classification threshold, the page-confirmation limit and the calibration ceiling stay fixed in code.
- **Purge.** Archived shipments older than `PURGE_RETENTION_DAYS` (default 365, counted from archiving) can be purged from Settings or with `pnpm purge` (dry run unless `--execute`). Purge deletes every version of the stored files and the shipment's document, extraction, field, verification, review, finding and deadline rows, then the shipment row. A `purge_record` row keeps reference, dates, counts and who purged it. If a file delete fails, its key stays on the record and every later purge retries it.
- **Audit trail on purge.** Left unchanged. `audit_entry` is append-only and stays that way, so earlier entries for a purged shipment keep what they recorded (filenames, comments, closing notes, approved draft text). A purge therefore does not remove every trace of document content. Revisit together with access control.
- **Dev reset.** `pnpm db:reset --yes` drops and rebuilds the schema, reseeds the dev tenant and empties the job queues. It refuses unless `NODE_ENV` is not production and the database host is localhost. Object storage is not touched.

### D-25 — Bill of lading: family first, then draft vs final

Phone photos of B/Ls often have no clean title, so a single type guess landed at "likely" (0.7) and went to triage, even when the model's first and second candidates were final and draft B/L. Classification is now two-step for the B/L family:
- **Family** is certain (≥ 0.80) from a printed B/L title (OCR-tolerant, including the common "BILL OF LANDING" misprint), from the B/L form itself (a B/L mention plus at least 6 B/L form labels and no other document title, 0.85), or from the model ranking B/L types first and second (their scores added, capped at 0.95).
- **Draft vs final** comes only from markings: a DRAFT marking decides draft on its own (a draft is a proof of the final and carries the same printed on-board date, carrier clause and surrender wording); otherwise two or more of signed by carrier/agent, a shipped-on-board date, the number of originals, a telex release/surrender decide final. NON-NEGOTIABLE alone, one final cue, or nothing leaves it undecided.
- **Family certain, member undecided:** draft and final share one field catalogue, so the document is extracted under the family (`doc_family = 'bill_of_lading'`, `doc_type` NULL), kept out of reconciliation and off the shipment, and a `subtype_choice` task offers a one-click Draft/Final choice on the review screen with the cues shown. Choosing sets the type and applies the document without re-reading it.
- **Everything else** keeps the 0.80 threshold and the existing triage (D-19).
The model now returns up to three ranked candidates with the phrases it relied on; both are stored on the `document.classified` audit entry and on triage and choice tasks.

### D-26 — People, sign-in and roles (Oct 2026)
Self-hosted email + password (Argon2id), session cookies with CSRF, lockout, single-use invite links the Owner copies (nothing is emailed). Six roles; one permission table and `can()` in `@marsa/access`, checked on every API route (deny by default, refusals audited). Supersedes D-24: Settings and purge are now Owner-only. Static API tokens became service logins with explicit permissions.

### D-27 — Per-person shipment visibility in Postgres
`users.shipment_scope` (all | assigned; Sales managers default to assigned). People on a shipment are `shipment_participant` rows (creator, manual, email, mailbox). Restrictive row-level policies layered on tenant isolation; every API read runs as the person; an invisible id is 404. Existing shipments were not backfilled (unassigned).

### D-28 — Duplicate uploads and purge retention
The same bytes may be on several shipments (stored once, extraction cache reused); never twice on one document or shipment. Purge retention is a company setting, default 5 years from archiving (GCC guide control 5), Owner-only, shortening audited; 365 days stays an explicit choice. The env variable is gone.

### D-29 — Email: read-only by default, MARSA never sends by itself
Google first, behind one interface. Linking only by reply chain, a reference we hold, or a person. Bodies are never stored. Sending is a separate consent and a separate code path a person triggers per message, with exact-content hashing, idempotency, caps and Sandbox (default for every company; Live only by the Owner with a typed confirmation).

### D-30 — Nothing printed on a document is lost: other details beside the catalogue (Nov 2026)
A document type used to give up everything its field list did not name: a quotation read its number, date, consignee and HS codes, and nothing else, so the whole quote on page 2 was never shown. Every extraction (v1 and v2) now also returns `other_details`: every other value printed on the document, each with its label and the blocks it was copied from, in the same model call.
- **Grounded like a field.** A detail is kept only if every cited block exists and the value is in them verbatim. Ungrounded ones are dropped, not shown at confidence 0. Repeats of a field's blocks, repeated label/value pairs and anything past 80 are dropped too. The `document.extracted` audit entry counts what was dropped and why.
- **Display only.** Stored on `document_version.other_details`, never as `extracted_field` rows, so no rule, verifier, gate or shipment update ever sees them. Review shows them read-only under "Other details on this document"; choosing one shows it on the page.
- **The catalogue stays the contract.** Cross-document checks need one name and one normalised form per fact, so typed fields stay. `pnpm details:labels` counts labels per document type; one printed on most documents of a type is a missing field, and gets added to the catalogue (with a schema version bump).
- **Quotation** now reads routing, incoterm, cargo totals and charges. No rule lists it, so its cargo figures (estimates) never raise a finding.
- Schema versions v1.1.0 / v2.1.0, prompt `extract-2026-11-04.1`: every document is read again (one model call) the next time it is processed. Output is several times larger (one quotation: 418 → 3,304 output tokens).

### D-31 — "Back" goes up a level, never back through browser history (Nov 2026)
Back used `router.back()`, and history on a shipment page fills up with tab clicks, saves that reload the same page and the end of a review. So Back stepped through tabs, came back to the same shipment, or opened the last reviewed document. Now the top-left Back (`components/layout/BackLink`) is a plain link that names where it goes:
- **Pages go up to their parent.** Shipment → All shipments (the archived list for an archived shipment); Recently deleted → All shipments; one shipment's review list → Review; Unmatched mail → Account; a message → its shipment.
- **A review returns to where it started.** Today, Review or the shipment (named by its reference), carried in `?from=`. Finishing lands there too, with the count as a notice. Starting on one document still walks the rest of its shipment, but it no longer swaps `from` for the shipment page. Earlier documents in the review are reached from the progress bar, not from Back.
- Shipment tabs and same-page saves use `replace`, so the browser's own back button also skips them.

### D-32 — v1 extraction runs on Haiku 5.5 (Nov 2026; amends D-07)
D-07 says extraction runs on `claude-opus-5-5`. The code has defaulted to `claude-haiku-5-5` since the phase-1 work (`.env.example`, `factory.ts`), deliberately: [[docs/archive/NEXT-OCR-AND-UI]] item 1 moved extraction to Haiku-class and kept Opus off the hot path, as an opt-in escalation only if a bake-off shows Haiku is not enough. This entry makes the log match the code: v1 extraction, classification and the vision dual read all default to `claude-haiku-5-5`; `LLM_EXTRACT_MODEL` overrides. The recorded cassettes (D-33) are Haiku 5.5 output.
- **If the owner disagrees:** set `LLM_EXTRACT_MODEL=claude-opus-5-5` and re-record (the model is in the cassette key, so old recordings simply stop matching).

### D-33 — Only synthetic documents reach a model; the model is in the cassette key (prototype, Nov 2026)
D-08 is still open, so only synthetic documents may be sent to the Anthropic API, in any mode, live included. Argus (`fixtures/corpora/argus`) and qa (`fixtures/corpora/qa`) are built on a real KAPAS bill of lading, and `test-corpus/` holds real documents, so none of them is ever sent. The synthetic corpus (`fixtures/corpora/synthetic`: 113 PDFs, all generated by ReportLab with a text layer, no real party or reference in the text) was checked before recording.
- `run-corpus.ts` refuses any directory outside the synthetic corpora unless `LLM_MODE=cassette`. `pnpm llm:record` records the synthetic shipments, each into a fresh tenant.
- Cassette keys now include the model id beside the prompt version, so changing a model can never replay another model's output.
- **Consequence:** the Argus golden test (`pnpm test:golden`) can no longer be recorded. It stays failing until the golden gate moves to a synthetic shipment (PRE-DEPLOY item 6). **Resolved by D-50.**
- **If the owner disagrees:** a corpus is allowed by adding it to `MODEL_ALLOWED` in `run-corpus.ts`, only after D-08 is decided for it.

### D-34 — One Docker stack per worktree; migration numbers after outlook-connector (prototype, Nov 2026)
Worktrees shared one Postgres, so one branch's migration (0025 on `outlook-connector`) broke another branch's `test:db`. `pnpm worktree:init <slot>` writes a gitignored `.env.local`: compose project `marsa-wt<slot>`, every host port moved by slot × 100 (web and API by slot × 10), and matching URLs. `loadEnv` reads `.env.local` before `.env`, and Docker and Next commands go through `tools/dev/with-env.mjs`. A checkout without `.env.local` keeps the default ports. Each worktree therefore has its own `marsa` and `marsa_test` databases.
- This branch's migrations start at **0026**, after `outlook-connector`'s `0025_microsoft_mailbox.sql`, so the two branches merge without renumbering.
- **If the owner disagrees:** delete `.env.local` and the checkout returns to the shared stack.

### D-35 — The agent never sends; the send runs in the person's own request (prototype, Nov 2026)
The worker cannot reach the Send route (`apps/api/test/no-auto-send.unit.test.ts`), and D-29 stays unamended. An approved `send_chase` therefore runs in the API, inside the signed-in request of the person who chose it, through the existing prepare-and-send path (content hash, idempotency key, Sandbox, `assertMayMessage` with fresh state). A decision stores the draft's content hash; the send refuses if it differs.
- **WhatsApp:** a tap in WhatsApp (simulator or Cloud API) never sends. It opens a signed-in confirm page in the browser, and the send happens there.
- **If the owner disagrees:** a WhatsApp-initiated send needs a D-29 amendment that counts a verified `person_channel` message as the person; nothing else changes.

### D-36 — Replies are classified on arrival; bodies are still never stored (prototype, Nov 2026)
The reply classifier runs in the mail-sync hook while the body is in memory. MARSA keeps the label, any suspicions and a one-line summary. The summary may contain only numbers and dates that appear in that email (checked in code). If classification fails, the label is `unclear` and a card tells the person to read the mail in their own mailbox. The summary is outside content: under the taint rule it can inform a step, never authorise one.
- **If the owner disagrees:** storing bodies for agent cases needs a retention limit and a D-29 change.

### D-37 — Agent wording and language (prototype, Nov 2026)
The agent describes the work, never itself: "Waiting for the corrected invoice", not "I'll wait". Everything the product writes (cards, notifications, chat answers, chase drafts) is English and follows WORDING.md; voice input may be in any language and is read back in English.
- **If the owner disagrees:** a first-person voice is a prompt and wording-test change only.

### D-38 — Agent models, case owner and autonomy (prototype, Nov 2026)
- **Models:** the planner runs on `claude-opus-5-5` at effort `medium`; the reply classifier on `claude-haiku-5-5`. Both are measured per step in Slice 1.
- **Case owner:** the shipment's creator (the `creator` participant). Assignment (D-27) can replace it later.
- **No promotion** from ask to tell during the prototype. The YAML defaults and code floors are the whole autonomy.
- **Later:** speech-to-text provider at Slice 4; Meta business account at Slice 5.
- **If the owner disagrees:** models are one setting each; the owner rule is one query in the snapshot builder.

### D-39 — A replacement keeps its tap, with a dry run on the card (prototype, Nov 2026)
A corrected document still waits for a person (Replace / Keep both / Not related, D-19 flow). Before the card is raised, reconciliation is dry-run against the new version, without writing, and the card shows which findings it would resolve and which would stay open. Findings still close only through the real reconciliation after the tap (D-05).
- **If the owner disagrees:** auto-accepting a replacement on the chase thread removes one tap but lets outside content change the file without a person.

### D-40 — Agent timers use scheduled_action, one agent-only kind (prototype, Nov 2026)
Timers use `scheduled_action` (D-18) with a single kind, `agent.timer`, whose handler can only write an `agent_event` (`timer.fired`). Due timers are polled inside each tenant's scope, visiting tenants the way the mail-sync loop does (`tenant_directory`); there is no cross-tenant claimer, and D-18's scheduler role is left for the real cadence engine. The no-auto-send test is tightened: only `packages/agent` may insert into `scheduled_action`, only that kind, and the timer handler cannot reach a send path.
- **If the owner disagrees:** a separate `agent_timer` table works the same way, at the cost of one more table.

### D-41 — Prototype acceptance runs on synthetic shipments (prototype, Nov 2026)
- **Shipments:** acceptance uses synthetic MRS-4448 (planted: packing-list gross weight, owned by the shipper; arrival-notice package count, owned by the destination agent) and MRS-4468 as the control: zero cards, and the cockpit stays dark.
- **Tests:** gate and executor tests use hand-written `PlannerOutput` fixtures and no model. Only a few end-to-end tests replay recorded planner calls, keyed on a versioned, canonical snapshot.
- **Contacts:** `fixtures/agent-demo/contacts.json` seeds `shipment_contact` rows (tracked in git, unlike the corpus PDFs). Adding or changing a contact stays a never-alone action for the agent.
- **Held values:** on Haiku 5.5, extraction holds 7 of 14 documents on MRS-4448 and 8 on MRS-4468 for a person to confirm (mostly weights printed without a unit). The demo seed (`pnpm seed:agent-demo`) answers them as a careful reviewer would, from `fixtures/agent-demo/review-answers.json`: confirmed as printed, or removed where the document prints no such value. Confirming everything blindly raised a false consignee problem on the control, so the answers file is checked against the printed documents.
- **If the owner disagrees:** another planted shipment is a one-line change in the fixture.

### D-42 — Card life, card wording and the correction request (prototype, Nov 2026)
- **A card leaves only when reconciliation closes its problems, or a person marks them not an error.** Not an error opens a signed-in page, needs a reason, and records each problem as a false positive (it counts towards the rule's calibration, SPEC §8). Opening a page (a document, the upload) leaves the card where it is.
- **Options.** Our own document: Upload corrected · Open document · Not an error. A party with a contact: Check and send · I'll call them · Not an error. No contact: Add contact · I'll call them · Not an error. Check and send and Not an error open their signed-in pages directly, from the cockpit and from chat (on WhatsApp: a URL button, Slice 5).
- **Waiting on others.** I'll call them, and a sent chase, move the problem to "waiting on others". A call comes back as a card after 48 hours if the problem is still open. An expired card (72 hours) is raised again, never hidden. Both clocks are code constants, checked when the cockpit is read; Slice 1 moves them onto the `agent.timer` (D-40).
- **Wording, computed in code:** the odd document, the difference and the count: "MRS-4448 · Packing list gross weight is 560 kg below the other 6 documents (27,240.00 vs 27,800.00 kg)." The card shows the problem's deadline when code has one ("Due …" / "Overdue since …"), never the card's expiry. Corners: shipments, waiting on others, messages sent today, problems fixed today.
- **Correction request (product, not only the prototype).** One message per party (`findings/correction.ts`): it cites only documents the recipient issued or received, their numbers first and ours last ("Our ref"), no tolerance or percentage, a unit on every number (the field's unit, or the document's currency), document names in lower case mid-sentence, a deadline only when code has one still ahead, signed by the person. The Send request step and the shipment page's draft use it; a missing document keeps its own wording.
- **If the owner disagrees:** the option sets are one function (`cardsForShipment`); the clocks are `CARD_TTL_HOURS` and `CALL_BACK_HOURS`.

### D-43 — Held values: unit from the heading, a second read, and reading checks (prototype, Nov 2026; touches C4, D-04, D-09)
On Haiku 5.5, extraction held 76 critical values on 59 of 113 synthetic documents. "model: likely" was on 73 of them: the model's own hedge maps to 0.85 (D-09), below the 0.95 auto-apply threshold, so a hedged but correct reading always waited for a person.
- **Unit from the page (product).** A bare weight or measurement takes its unit from the label on its line (or a label the model cited with it) or its column heading ("Gross kg"), when the page prints one; the reason records where. Still a parse failure (D-04) when the page prints none. Post-processing only: no prompt change, cassettes unchanged.
- **Second read (product, off by default: `LLM_SECOND_READ_MODEL`).** Critical values held only because the model hedged are read again, independently, by `claude-opus-5-5` (the first value is not shown to it). Accepted at 0.96 only when both normalise to the same value and the second value is verbatim in the blocks it cites; otherwise the hold stays with the reason ("second read disagrees", "not found"). Holds for other causes (day/month order, grounding, OCR) are never second-read. Synthetic run: 52 of 67 accepted; 74,735 input and 4,078 output tokens for 8 shipments (about $0.38).
- **Held values and reconciliation (prototype, with `agent_prototype` on).** A held value that a compare rule finds equal to the confident agreed value is accepted for checking: its review item closes, and `field.accepted_for_checking` keeps the hold reason. Where no rule compares that document, it is compared directly with the confident values on the others. A held value that disagrees, or that no other document carries, raises a "check this reading" card (Reading is right · Not on document · Open document), never a problem: C4 is unchanged, a held value still raises no finding by itself. The person's answer is the Review step (confirm as printed, or remove).
- **Results (no reviewer, 8 shipments):** planted problems found 6 → 8 of 10; held values 76 → 17 left for a person (24 after the unit and second read, 7 of them accepted for agreeing); the control MRS-4468 keeps 0 problem cards and gets 5 reading checks.
- **If the owner disagrees:** unset `LLM_SECOND_READ_MODEL` to stop second reads; with the prototype off, held values feed reconciliation exactly as before.

### D-44 — One root cause, one finding; open findings keep current evidence (Nov 2026)
- **Format rules (R7 check digit, R9 HS format; version 1.1.0)** raise one finding per field slot (e.g. the first container), not one per document: on the first document in the rule's issuing order (its issuer owns it), with every document carrying the bad value as evidence. It resolves when the slot verifies on every document. One bad container number on 7 documents was 7 findings and 4 cards; it is now 1 and 1. Findings opened per document before 1.1.0 are not migrated (development data only).
- **An open finding's evidence, title and detail are refreshed** on each reconciliation when they change (more documents agree, or carry the bad value), with a `finding.evidence_refreshed` audit entry. No state change and no new notice; subject and owner stay as opened.

### D-45 — The cockpit page is dropped; the WhatsApp simulator stays (prototype, Nov 2026; amends the brief's surfaces)
- **The dark cockpit (`/cockpit`) is removed.** Decision cards reach a person in a chat: the WhatsApp simulator now, the Cloud API next. The detailed work stays in the existing web app.
- **The simulator (`/sim/whatsapp`) stays**, development only, as the stand-in for WhatsApp until a real number is connected, and as the demo surface after.
- **The signed-in decision pages move** to `/decisions/confirm/:id` and `/decisions/not-an-error/:id` (D-35 unchanged: a Send or Not an error tap opens them; they link back to the shipment). The API moves from `/cockpit*` to `/decisions*`.
- **Channels:** nothing writes `chosen_via = 'cockpit'` now; the database still accepts it for old rows, so no migration. The case timeline stays in the API (`GET /decisions/cases/:shipmentId`) with no page yet.
- If you disagree: restore the page and `CockpitView` from the commit before this one; the API only needs the paths renamed back.
- **Superseded (19 Nov 2026):** the chat code described here was deleted ([[docs/archive/STALE-CHAT-CODE]]). WhatsApp stays as outlook-connector built it; Telegram will be rebuilt as an internal-only channel on a new `packages/channels` (Phase 2), through the ApprovalGate. Kept as history.

### D-46 — Chat channels: one handler for the simulator and WhatsApp (prototype, Nov 2026)
- **One port, two adapters.** `packages/channels` holds the `PersonChannel` port, the simulator adapter and the WhatsApp Cloud API adapter, the webhook's signature check and parser, and the tables. What a message means lives in `packages/agent/src/chat.ts`. The simulator posts to `/sim/whatsapp/inbound`, which runs the same `handleInbound` as the webhook, so a flow that works in the simulator works on a phone.
- **Cards as reply buttons, links for the signed-in steps.** A card goes out once per channel with one reply button per option (at most three, 20 characters each). Send and Not an error answer with a link to `/decisions/...` (D-35 unchanged); every other option is recorded from the chat with `chosen_via` = `whatsapp_sim` or `whatsapp`. A typed 1, 2 or 3 picks an option on the latest card. Other text and voice notes get one line saying they are not read yet.
- **Allowlist and tenancy.** Only verified, opted-in `person_channel` rows are heard; anything else is dropped without a reply. A webhook finds the company through `channel_registry`, which sits outside row-level security and holds only a hash of the number. One number belongs to one company. A tapped card is looked up with the person's own shipment visibility, and confirming a reading needs `finding.resolve`, as on the web.
- **24-hour window.** Outside it, only the pre-approved template goes (at most once a day); the cards follow when the person writes.
- **Idempotency.** A message Meta delivers twice is handled once (unique provider id). Card delivery holds an advisory lock per channel, so a poll and a webhook never send the same card twice.
- **Not yet:** adding a number from the web (a script comes next), questions in your own words, voice notes, moving webhook handling onto the job queue.
- If you disagree: the simulator can go back to reading cards directly (the commit before this one); the tables and the webhook are unused without WhatsApp settings.
- **Superseded (19 Nov 2026):** the chat code described here was deleted ([[docs/archive/STALE-CHAT-CODE]]). WhatsApp stays as outlook-connector built it; Telegram will be rebuilt as an internal-only channel on a new `packages/channels` (Phase 2), through the ApprovalGate. Kept as history.

### D-47 — outlook-connector merged into main; agent migrations renumbered (Nov 2026)
- `outlook-connector` (Outlook, departments and the five-department workflow, demo seed, tariff HS database) merged into `main` after the agent prototype. Every conflict was additive and both sides were kept: API controllers, public routes (`/auth/register` and `/webhooks/whatsapp`), module-boundary lists (`module-workflow`, `agent`, `channels`), scripts and dependencies.
- **Migrations:** outlook-connector had taken 0026 to 0031 after D-34 was written, so the agent's `0026_agent_cases` and `0027_person_channels` are now **0032** and **0033** (content unchanged apart from the header comment). A database that already applied them under the old names has those names in `schema_migration`: reset it ([[docs/archive/DEV-DB-RESET]]), or rename the two rows by hand, before migrating.


### D-48 — WhatsApp chat: one card at a time, files from the chat, corrected documents (prototype, Nov 2026)
- **Built from `docs/WHATSAPP-PLAN.md` (deleted 19 Nov 2026; in git history)** for the spec `docs/WHATSAPP-USE-CASES.md` (deleted 19 Nov 2026; in git history) (owner's G1 answers, 16 Nov 2026): reading checks carry a picture; a name, address or bank change always goes to the web; the plan's three departures from the spec stand.
- **One card at a time.** The chat sends the most pressing waiting card and the next one only after an answer. A reply that quotes an older card answers that card. A card moved to someone else since it was sent answers with where it went, and records nothing.
- **Files from the chat.** Forwarded documents and photos are held per person (`chat_intake`, migration 0034) and batched for 60 seconds. They are filed by a reference in a caption, or typed around the batch; otherwise a list of recent shipments plus "File it later on the web" (`/mail/unfiled`). Printed-number matching moves to later: a file is read only once it is on a shipment.
- **A push loop in the worker** sends the next card, batch acknowledgements, the status snapshot and reply notices, inside WhatsApp's 24-hour window. `status <reference>` returns the snapshot; every number in it comes from the shipment record.
- **Corrected documents.** An incoming replacement gets a preview. Accept is offered only for at most two changes that touch no name, address or bank detail; anything else is Open document and Not now. A finding closes only through reconciliation after Accept (D-05); an unaccepted correction no longer closes or supersedes a problem.
- **Reading checks** carry a crop of the printed value's region as the card's picture. A money or bank reading check carries no value and no confirm option: it goes to the web (rule 6).
- **Sends.** Nothing reaches an outside party from the chat (D-35): Check and send opens the signed-in confirm page. No reply goes to a number that isn't linked, and a webhook delivered twice has one effect.
- **Status.** Every hard gate of the plan holds (`docs/evals/WHATSAPP-EVAL.md` (deleted 19 Nov 2026; in git history)). The phone test on Meta's test number is blocked: Meta locked the test WhatsApp Business Account pending business verification (code 131031), and there is no company to verify for the demo. The simulator runs the same code. The open points the eval lists for the owner stand: purge reach for forwarded files and card images, managers seeing only their own unfiled forwards, the push backstop covering only the latest batch, the sender's email in `message.reply_received`, and the unbuilt "already sent" rule.
- If you disagree: the chat falls back to all-at-once delivery by reverting this commit; migration 0034 has a rollback.
- **Superseded (19 Nov 2026):** the chat code described here was deleted ([[docs/archive/STALE-CHAT-CODE]]). WhatsApp stays as outlook-connector built it; Telegram will be rebuilt as an internal-only channel on a new `packages/channels` (Phase 2), through the ApprovalGate. Kept as history.

### D-49 — Telegram as a second chat channel (prototype, Nov 2026)
- **Why.** The WhatsApp phone test is blocked (D-48: Meta wants business verification, and the demo has no company to verify). A Telegram bot needs no verification and, with long polling, no public address. Built from `docs/TELEGRAM-PLAN.md` (deleted 19 Nov 2026; in git history); set up with `docs/TELEGRAM-SETUP.md` (deleted 19 Nov 2026; in git history).
- **Same chat, second adapter.** Cards, intake, the snapshot and the push loop are the WhatsApp ones, reused. Telegram adds an adapter (`packages/channels`), a long-poll loop in the worker, one-time deep-link linking (`pnpm tg:link`, migration 0035: only a hash of the token is stored) and `/clear` (migration 0036: `person_channel.cleared_at`; the message log is kept). The owner's T-G1 answers stand: the bot ignores anyone not linked, and the spec's limits (3 buttons, 2-line cards) hold on Telegram too.
- **What it doesn't change.** WhatsApp stays the production target and its tests are unchanged, apart from the channel-neutral harness. Nothing leaves the company from the chat (D-35): Check and send still opens the signed-in confirm page. Telegram chats are not end-to-end encrypted, so synthetic documents only (D-08).
- **Tunnel sign-in fix.** Behind a cloudflared tunnel the sign-in redirect went to `https://<tunnel>:3000`, because Next fills `x-forwarded-port` with its own port. `publicOrigin` now keeps that port only over plain http.
- **Status.** Phone test (T-G2, 17 Nov 2026): linking, cards, buttons, `/status`, `/clear` and the links through the tunnel work. The webhook mode (T9) is not built.
- If you disagree: revert this commit; migrations 0035 and 0036 have rollbacks.
- **Superseded (19 Nov 2026):** the chat code described here was deleted ([[docs/archive/STALE-CHAT-CODE]]). WhatsApp stays as outlook-connector built it; Telegram will be rebuilt as an internal-only channel on a new `packages/channels` (Phase 2), through the ApprovalGate. Kept as history.

### D-50 — The accuracy gate runs on the synthetic corpus, against a committed baseline (Nov 2026)
What D-33 blocked: the golden gate ran the Argus lifecycle, but Argus is built on a real bill of lading, so its model output could never be recorded, and the test was skipped. Nothing guarded reading quality in CI.
- `packages/module-consistency/test/synthetic.golden.test.ts` replaces it. It processes the nine made-up shipments in `test-corpus-synthetic/` (tracked in git, one also as a scan), with the recorded model output in `fixtures/llm-cassettes/`, scores what was read against `ground-truth.json` (`src/eval/score.ts`, unit-tested), and fails if the result is worse than `fixtures/golden/synthetic.baseline.json`: overall by more than one check, any field by more than one, scanned documents by even one, or the clean control shipment gaining open problems. It never skips: with no baseline it fails and says how to create one.
- The baseline is refreshed on purpose with `UPDATE_GOLDEN_BASELINE=1 pnpm test:golden`, which also writes `docs/EVAL_REPORT.md`. A changed corpus is itself a failure until the baseline is refreshed.
- This measures regression on clean, synthetic documents. It does not tell you how good real phone photos are; that needs real, anonymised samples run through `pnpm eval:extraction`, and D-08 still governs what may reach a model.
- The Argus test file is deleted. `pnpm corpus:argus` still runs the lifecycle locally for a look.
- **If the owner disagrees:** loosen `DEFAULT_TOLERANCE` in `score.ts`, or add a corpus to `MODEL_ALLOWED` once D-08 is decided for it.

### D-51 — One Channels layer for chat; the agent prototype tables are dropped (Nov 2026)
WhatsApp and Telegram share `packages/channels`: adapters do transport only, identity/tools/delivery sit above them ([[docs/guides/channels]]).
- A chat address is bound to a person once, by a one-time code or deep link made while signed in on the web (`channel_link_token`, `person_channel`). An unbound sender gets a "link your account" reply and nothing else. The older WhatsApp-only link tables (0048) are replaced by these and left unread.
- The bot runs only fixed, tenant-scoped tools. A model may at most choose among them, with validated arguments; it never writes SQL. Anything outside freight work gets one refusal.
- WhatsApp: free-form inside 24 hours, templates only outside; replies beyond Meta's free tier are billable (owner's note, unverified). Telegram is internal only and refuses any outside recipient, with or without an approval.
- `0058` dropped `agent_case`, `agent_decision`, `company_setting.agent_prototype` and `channel_message.decision_id` after row counts in every database used (all zero; the doc-handler databases are at 0025 and never had the tables). `scheduled_action` has no per-kind constraint, so nothing was narrowed.
- **If the owner disagrees:** the rollback `0058_drop_agent_prototype.down.sql` recreates the tables empty.


### D-52 — Alerts can go to a person's own Telegram and email; a draft can be approved from Telegram in two taps (Nov 2026)
Approved alert rules, scheduled reports, task assignments, customs holds, arrival changes, sanctions hits and drafts waiting can be sent to the person's **own** linked Telegram chat and/or their **own** verified email address, plus a daily digest at the hour they choose. **Internal only**, as decided: no customer, partner or other address, ever.
- **Opt-in, per person.** Everything is off until the person turns it on (Account → "Get my alerts on Telegram and email"), per kind and per channel (`notice_pref`). Telegram needs a linked chat, email a confirmed address.
- **The address is read from the account** (`app_user.email` when verified, `person_channel` when verified and opted in), never from an alert, a document or a mail. A person with no chat or no verified address, or who is deactivated, is skipped with a reason. Messages carry a reference and a short line, never a document or an attachment. At most 20 an hour per channel; the rest stay in the app.
- **A separate mailer.** The sign-in mailer (confirm your email, reset your password) still carries no shipment content and is still unreachable from the worker. Alert email uses `packages/mail/src/notice-mailer.ts` (`NOTICE_MAIL_URL`, else `SYSTEM_MAIL_URL`), imported only by the worker's notice pass; `apps/api/test/no-auto-send.unit.test.ts` pins that, and that it has no cc, bcc or attachment.
- **Telegram approval of a draft is two taps through the Send route.** The alert for a status update or a payment reminder (the two customer drafts the automation writes) offers "Read and approve". Tap 1 shows the exact recipient, subject and text and notes its hash (`draft_approval_step`). Tap 2 ("Yes, send this"), only if that step is still open (30 minutes, used once), by the same person, and the draft still hashes the same, calls the **same Send route** as the web button, as that person. The route makes the ApprovalGate approval for that hash and applies Sandbox, the hourly cap, the mailbox and every other rule; the hook never claims, marks or sends a message itself. The customer gets an email from the person's own mailbox, as ever: Telegram never carries a message to the customer. Other drafts (quotations, RFQs, booking confirmations) are still sent on the web.
- Production receives Telegram by webhook, which is where the hook is wired. The local polling worker has no hook, so a tap there cannot send.
- **If the owner disagrees:** switch the mailer off by leaving `NOTICE_MAIL_URL` and `SYSTEM_MAIL_URL` unset, or remove the hook (`onButton` in the Telegram webhook); `0085_notice_delivery.down.sql` drops the tables.

### D-66 — The app runs with LLM_MODE=fallback: recordings answer when there are any, the model for the rest, nothing is recorded (Nov 2026)
Builds on D-60 (replay by default) and D-08 (data residency, still open). **Why:** replay alone cannot read a document it has never seen, so a pilot would read nothing new; `live` would pay again for documents that already have a recording and give a different answer from the saved one; `fill` replays and calls the model but WRITES every new answer into `fixtures/llm-cassettes/`, which would put what a customer sent into the repository. **What it does:** `LLM_MODE=fallback` (`packages/kernel/src/llm-mode.ts`, `packages/platform/src/llm/cassette.ts`): a call whose exact text, model and prompt have a recording is answered from it, free and identical every time; any other call goes to the model and is not written anywhere. A change of model or prompt version leaves the old recordings unmatched, so those calls go to the model too. Mail and partner-quote reading already use the model whenever the mode is not replay and a key is set. **Cost:** every unrecorded document is a paid call (Haiku first, Sonnet only for the fields a trigger names, D-54); usage is metered per company (Plan and usage). **Before real customers:** D-08 (where the model runs and what may be sent to it) must be decided; until then use synthetic or your own documents. `.env` here is set to `fallback`; the tests ignore `.env` and stay on replay.

### D-65 — There is no Sandbox: every send goes to the recipients written on the message (Nov 2026)
Removes the Sandbox mode (Owner-switched redirect of every send to the Owner's address with "[SANDBOX]" in the subject). **Why:** the product is being tried locally against the mail test server ([[docs/guides/sales-flow-test]]), where every address is local, and the redirect hid how a real send looks; the pilot starts only when the app is as good as it will be. **What changed:** `sandboxOn`/`setSandbox`, `POST /settings/sandbox`, the Settings card, the confirm-dialog banner and the `sandbox` fields of the send, compose and Sales views are gone; `contentHash` no longer includes a sandbox flag; WhatsApp customer sending is no longer refused for Sandbox (it stays off until `WA_CUSTOMER_SENDING=on`). **What stays:** a person must press Send for every message, the hash of what they read, the hourly cap per mailbox (20), "new recipient" confirmation, the audit log. **Left in the database:** the columns `company_setting.sandbox_mode` and `outbound_message.sandbox` / `job_message.sandbox` (applied migrations are never edited, [[docs/reference/MIGRATIONS-RULE]]); new rows write `false` and nothing reads them. The port-adapter `sandbox` (a scripted tracking demo) is a different feature and stays. **Before a real customer:** test against a mailbox you own; there is no longer a switch that makes a send harmless.

### D-64 — Customer drafts follow the customer's language; internal text follows the reader (Nov 2026)
[[docs/records/ARABIC-UI]]. `client.language` (en, ar, both; default en) decides what chases, status updates (including milestone notices) and payment reminders are written in; a person can write ONE draft again in another language before approving it (`POST /jobs/:id/messages/:messageId/language`, which replaces the text). "Both" is English, a divider, then Arabic. Every kind has a template in both languages; a missing one stops the draft with a message naming the kind and the language (`DraftLanguageMissing`), never a silent fall back to English. A company's own approved template (Build with Alex) is looked up per language. Alerts, digests and notice emails to a person follow that person's `app_user.language`, saved when they switch language in the app. Quote follow-ups are not yet a separate kind (they go through the chase). WhatsApp status texts have no Arabic template: asked for in Arabic they stop with the same message.

### D-63 — The server sends message codes beside the English; the web translates them (Nov 2026)
[[docs/records/ARABIC-UI]]. The English template with `{param}` placeholders IS the code. `MESSAGE_TEMPLATES` is generated from the source (`pnpm messages:generate`; a test fails on drift). Errors (a global filter), timeline events and task titles/explanations carry `code` and `params` next to the unchanged English `message`, which stays in logs and for API clients. The web looks the template up in the same Arabic table as the rest of the interface.

### D-62 — Interface text is keyed by its English text; a lint rule, a parity test and a browser check enforce Arabic (Nov 2026)
[[docs/records/ARABIC-UI]]. Brief rule 4 and section 8: Arabic complete, no hard-coded strings. The web app's text moved from a hand-keyed dictionary (kept, 817 strings) to gettext-style keys: `<T>English</T>`, `tr('English')`, `uiText('English')` with `<TD>`, and `apps/web/lib/ar-strings.ts` for the Arabic. The lint rule `marsa/no-hardcoded-ui-text`, `i18n-parity.unit.test.ts` and the Arabic browser check `rtl.spec.ts` fail the build on a literal, a missing or stale Arabic entry, a placeholder mismatch, a screen that is not right to left, or a known interface string shown in English outside a written, shrinking list of gaps. **All Arabic is AI-written and unreviewed** (END-CHECKLIST N). **Server-composed text is not translated** (API and workflow messages, timeline events, emails, alerts, task titles, department and stage names); doing it means message codes or both languages from the API and a decision on the language of emails to customers. **If the owner disagrees:** the old dictionary still works unchanged; `<T>` shows the English when an entry is missing (the parity test stops that from shipping).

### D-61 — The audit head is anchored daily outside the database, in a bucket with a locked retention (Nov 2026)
Closes the limit of D-58. `packages/kernel/src/anchors.ts` defines an `AnchorStore` (create-only: a second write for the same key is refused) and the anchor `{company, day, head link number, head hash}`; `packages/platform/src/storage/anchors.ts` has the Google Cloud Storage store (create-only through `ifGenerationMatch: 0`, signed in as the worker's service account, which needs create, read and list and **no delete**) and a folder store for a developer machine (not tamper-proof; never for a pilot). The worker's hourly pass runs `runAuditAnchoring` once a day per store: one object per company with a chain, the first head of the day stands, a failure is a log line and an operator-audit row and is retried the same day. **Off until `AUDIT_ANCHOR_BUCKET` (or, in development, `AUDIT_ANCHOR_DIR`) is set.** `pnpm audit:verify` and the daily verification compare every chain with every anchor: the link an anchor names must still exist with the same hash (`anchor_mismatch`), and a store that cannot be read or holds junk is a finding (`anchor_unreadable`), never a quiet pass. Tested: a rewrite with every hash recomputed passes the chain alone and fails against the anchors; so does a chain cut off below an anchor. The bucket, its retention policy and its lock are created with gcloud (END-CHECKLIST L); the lock cannot be undone. **Not verified here:** the GCS store against a real bucket (a test double stands in; no gcloud or bucket on this machine) and the gcloud commands. **If the owner disagrees:** leave `AUDIT_ANCHOR_BUCKET` unset; the chain works on its own as in D-58.

### D-60 — Determinism without `temperature`; LLM_MODE defaults to replay; a baseline may only drop with a written entry (Nov 2026)
**Temperature 0 cannot be sent.** Verified on 22 Nov 2026 with one call each (a few tokens, under a cent): `claude-haiku-5-5` and `claude-sonnet-5-5` both answer 400 "`temperature` is deprecated for this model", with and without other parameters, and accept the same call without it. So `packages/platform/src/llm/sampling.ts` is the one place every call site (extraction, classification, vision, the JSON readers, the Batch API) takes its sampling parameters from; it sends `temperature: 0` only to a model named in `LLM_TEMPERATURE_ZERO_MODELS` (empty), and a test fails if a call site builds its own or sets temperature, top_p or top_k. Repeatability rests on strict structured output, low effort, grounding checks in code, the extraction cache and the recorded cassettes every test and golden run replays (D-07 said the same earlier). **`LLM_MODE=replay` is the default** (`cassette` is an alias; an unknown value is an error); `record`, `fill` and `live` cost money and are chosen per command. `.env` and `.env.example` say `replay`. **Baselines:** `tools/dev/baseline-guard.mjs` (CI step; `pnpm baselines:check`) compares every `fixtures/**/*baseline*.json` with the base commit and fails when a score dropped and `docs/EVAL_REPORT.md` has no entry added since, naming the file and every dropped score with a reason; the routing drop of 21 Nov (146 to 145) has its entry. **If the owner disagrees:** none of this changes a result.

### D-59 — Air and road enquiries have their own reader; pieces, rounding and the break comparison are the company's settings (Nov 2026)
[[docs/guides/quotes]], [[docs/records/AIR-ROAD-ENQUIRY-EVAL]]. Migration 0095. **Reading:** a mail about air or road cargo (English or Arabic words) goes to its own reader task (`enquiry_cargo`, own schema and instructions, so the sea reader's recordings stay valid); a sea mail is read exactly as before, and an Arabic sea enquiry still goes to a person. The reader and its rules fallback take mode (AIR, FTL, LTL; a road mail that says neither full truck nor part load leaves the mode blank and is asked, not guessed), pieces (quantity and length x width x height in cm, optionally each piece's weight), pallets, trucks, weight, airports and places (the loaded UN/LOCODE table; Arabic names of those places are a short list in `enquiry.ts`; IATA codes are not mapped), and urgency (kept on the job, changes nothing by itself). Within air or road a place the table names once ("Doha") is that place, not a question (it is a question for sea). **Pieces** are a `pieces` column on the job and the booking (copied when a booking is made from a quote) and the quote keeps the pieces and the whole working on its build snapshot (`partner_quote.build.air`); volumetric weight is the pieces' volume over the divisor. **Per company, both on by default:** `air_round_up_kg` (the chargeable weight is rounded up to a multiple of it; default 0.5; 0 turns it off) and `air_compare_next_break` (when a higher break costs less, charge at it: every higher break is considered, the cheapest is used, both figures are shown); set on the Air freight settings screen (`/settings/air`) or with `POST /rates/settings`. The quote's warnings, the quote API response and the customer PDF (English and Arabic) show the pieces, which weight governed, the rounding and the break. **Changes a result:** with the comparison on, a 900 kg job on the sample sheet is now charged 3,500 (the 1,000 kg break) instead of 3,510. **Not done:** amendments by mail do not track pieces; a booking made from a mail (not from a quote) does not read pieces. **If the owner disagrees:** `air_compare_next_break: false` and `air_round_up_kg: 0` give the earlier figures; the down migration drops the columns.

### D-58 — The audit log is hash-chained per company, verified daily, and the app role can only read the chain (Nov 2026)
Approved by the owner (crypto/auth change). Migration 0094. Each `audit_entry` gets one `audit_chain` row (written by a trigger that runs as the schema owner, under a per-company row lock) holding the previous link's hash and its own: sha256 over the previous hash and the entry's id, company, time, actor, action, entity, entity id and data, computed by the database (`audit_row_hash`) so there is one definition. Chain order is the order the trigger ran, not id order. Existing rows were chained in the migration (inserts only; `audit_entry` is untouched and stays append-only). `marsa_app` can **read** `audit_chain` and `audit_chain_head` and **add** checkpoints; it has no write privilege on the chain at all, and triggers stop an update or delete by anyone, so an attacker has to disable a trigger first, which verification then notices. `pnpm audit:verify` walks the chain; the worker verifies once a day from the last checkpoint (the whole chain on Sundays), records each company's head hash in the operator audit, and alerts `OPERATOR_ALERT_EMAIL` / `OPERATOR_ALERT_TELEGRAM_CHAT` about a break (retried until a channel accepts, repeated daily). Detected (tested by tampering as the schema owner): a changed entry, a deleted entry, an entry deleted with its link, an entry written around the trigger, the end cut off, and a full rewrite with every hash recomputed **once a checkpoint exists**. **Not detected:** someone with write access to the whole database who rewrites chain, head and checkpoints together; keeping the daily head hash outside the database (the run logs it and the alert carries it) closes that. Cost: audit writes in one company serialise on the head row for the length of their transaction. [[docs/guides/runbooks]] has the response to a break. **If the owner disagrees:** down migration `0094_audit_hash_chain.down.sql` drops the three tables and the trigger; `audit_entry` is unchanged.

### D-57 — Encrypted values name their key; several keys are active; a job rotates them (Nov 2026)
Approved by the owner (crypto/auth change). `packages/kernel/src/keyring.ts`. Two-step sign-in secrets, mailbox tokens and IMAP passwords (the only encrypted columns: `user_mfa.secret_ciphertext`, `mailbox.token_ciphertext`, `mailbox.password_ciphertext`; a test fails if another `*_ciphertext` column appears without being added to the job) are stored as `v2.<keyId>.<iv>.<tag>.<ciphertext>`, AES-256-GCM with the purpose and key id bound in as additional data. Per purpose, `MFA_KEY` / `MAIL_TOKEN_KEY` is the original key (id `default`), `MFA_KEYS` / `MAIL_TOKEN_KEYS` (`id=base64,...`) add more, `MFA_KEY_ACTIVE` / `MAIL_TOKEN_KEY_ACTIVE` picks the sealing key (default: the first listed). Records from before key ids still open (each loaded key is tried) and are rewritten by `pnpm keys:reencrypt` (dry run unless `--yes`; changes a row only if it still holds the value that was read; one audit row per company with counts, never a value; a value that cannot be opened is reported by table and id and left alone). `pnpm keys:status` shows how many values each key seals. The OAuth state signature is made with the active mail key and accepted with any loaded one. Production start is refused with a malformed key list. Rotation steps: [[docs/guides/runbooks]] section 3. **If the owner disagrees:** a single key in `MFA_KEY` / `MAIL_TOKEN_KEY` still works as before; only the record prefix differs.

### D-56 — Air and road quotes come only from the company's own sheets, by the same wizard (Nov 2026)
[[docs/guides/quotes]]. The sheet wizard, UN/LOCODE places, Incoterm build and margin rules are the sea ones, with three more modes: **AIR** (a weight-break line per lane: rate per kg from each break, a minimum; chargeable weight is the greater of actual and volumetric weight, the volumetric divisor a company setting, default 6000; fuel and security are per-kg surcharge lines), **FTL** (a rate per truck for a truck type) and **LTL** (per kg, per pallet or per CBM, each an option of its own). GCC cross-border charges are **sheet surcharge lines** that apply only when the lane crosses a border; MARSA ships no rate, no border charge and no airline rounding. The break-point comparison is built and **off**. Migration 0093 relaxes the mode checks (additive; rollback refuses while rows use the new modes). *If the owner disagrees:* the divisor and the comparison are settings, and an airline's rounding is a parameter.

### D-55 — Scan escalation reads the page image; a failed format check is never auto-applied (Nov 2026)
[[docs/guides/model-routing]]. Builds on D-54. For a scan, the fields a trigger names go to the escalation model as **images** (the full page, then an enlarged close-up of each field's region), because a stronger model handed the same wrong OCR text cannot fix it. **Format validators** (container ISO 6346 check digit, reference shape, dates, amounts, weights, currency, and the same value in two fields) are the `failed_check` trigger; a field whose check still fails after escalation is capped below auto-apply even if the stronger model confirms the same value. The result stays person-confirmed as in D-54. OCR input is chosen per page by confidence: a PDF page also at higher resolution, a low-resolution image also enlarged 2x. *If the owner disagrees:* `LLM_ROUTING` can remove the escalation of a task; a page image goes to the model API, so synthetic documents only until D-08 is closed.

### D-54 — Models are routed by one table; escalation is per field; no Opus in the live pipeline (Nov 2026)
[[docs/guides/model-routing]]. Haiku 5.5 is the primary everywhere except HS suggestion and declaration draft (Sonnet 5.5); Sonnet 5.5 is the escalation for structure (scan), vision, supplier invoice (scan), hard forwarded threads and ambiguous line matches, only for the fields a trigger names, accepted only on agreement (D-43). Opus is refused unless an eval sets `LLM_ALLOW_OPUS=1`; the Sonnet-to-Opus server-side refusal fallback is removed. Price defaults are built in (replacing "no price is built in" of the usage guide) because the owner supplied them from Anthropic's page; `LLM_PRICES` overrides per environment. Thresholds are uncalibrated: synthetic. **Changes D-43:** when the escalated reading disagrees with the first and is verbatim in its cited blocks, it replaces the first value as something a person confirms (capped below auto-apply, first value kept in the reasons); a critical field a scan's first read left empty is asked for by name; nothing read by the stronger model alone is ever auto-applied.

### D-53 — Alex and Build with Alex let a model choose, inside fixed limits, with the rules as the fallback (Nov 2026)
Alex's tool is chosen by the model (Haiku, the JSON reader with cassettes, as for the mail sorter and the Channels layer) and Build with Alex's proposal is read by the model; neither can do anything the rules could not.
- **Alex:** the model names one of the 11 fixed tools and its arguments; the tool must be one of the 11, the arguments must pass that tool's schema, and a reference must appear in the question (a model cannot invent one). "Unknown", a failure, no recording or a refusal leaves the choice to the rules. Tools run as the person, cite their records, make drafts and the person's own tasks, never send. The question text is sent to the model (it carries references, not documents).
- **Build with Alex:** the model's proposal is checked against a **strict schema for the five setting types**; an extra field, a value outside its list or a malformed one makes it invalid and it is not used. A request neither the model nor the rules can place is logged as a change request (`invalid_proposal`, or the model's reason: integration, calculation, new screen, permission, other) and nothing is changed. Preview, plan impact and the Owner's approval through the ApprovalGate are unchanged.
- Accuracy is measured on made-up English and Arabic sets, with the held-out set reported apart from the one the prompt was tuned on: [[docs/records/ALEX-TOOL-CHOICE-EVAL]], [[docs/records/ALEX-BUILD-EVAL]].
- **If the owner disagrees:** `LLM_MODE=cassette` with no recording, or no `ANTHROPIC_API_KEY`, gives rules only; nothing else changes.
