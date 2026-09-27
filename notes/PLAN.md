# MARSA v1 — Modular Verification Pipeline
*(v1.2 — added a model-choice note for `classify`/`replies` (Jev via Vercel AI Gateway), 25 Sep 2026; see §2.1. v1.1 corrected domain assumptions on VGM and SI provenance against IMO/carrier sources, 23 Sep 2026, see §0. Everything not called out there is unchanged from v1.0.)*

## Context

MARSA is a document verification and follow-up engine for GCC sea freight forwarders, specified in `A-product-and-industry.pdf` (v2.0, 14 Sep 2026). The project directory is currently empty apart from that PDF — this is a greenfield build.

**The problem.** An ocean shipment file accumulates 15–30 documents from 6–10 organisations, all describing the same cargo. Each is checked individually, by eye, by one coordinator holding ~40 files. Nobody compares them against each other. Errors therefore exist only *between* documents, where no one is looking — and surface downstream as B/L amendment fees (USD 30–500), customs fines (AED 500 fixed, published), demurrage, and 60–75% first-presentation LC rejection.

**The insight driving the architecture.** Three upstream documents (commercial invoice, packing list, shipper's letter of instruction) plus the carrier's booking confirmation are the source of nearly every number in a file. Everything downstream is a copy of a copy. So verification is: *did the copy faithfully derive from its source, within the tolerance that matters?*

**Intended outcome of this plan.** A modular Python pipeline where upstream source documents flow into one canonical shipment model, a declarative rules engine cross-checks derived documents against their sources and against deadlines, and a scheduler chases the responsible party until each finding closes. Built so each module is independently testable and replaceable, and so the same lineage graph that powers verification now powers document generation in Phase 4.

**Decisions already made (confirmed with user):**
- **Python** 3.12, pyenv + Poetry (matches existing environment setup)
- **Local fixture folder first** for ingestion — real sample PDFs as committed test fixtures before any live mailbox auth
- **Hybrid extraction, text-layer first** — pdfplumber/PyMuPDF text layer → LLM structures the text → vision fallback for scans. Chosen because the text layer yields word-level coordinates (required for click-through evidence) and enables a hard hallucination guard: reject any value not literally present in the source text.

---

## 0. Domain assumption audit (v1.1, 23 Sep 2026)

The original plan's Context section claimed: *"Three upstream documents … plus the carrier's booking confirmation are the source of nearly every number in a file. Everything downstream is a copy of a copy."* That framing is directionally right and stays — but v1.0 also baked two more specific domain claims into the **rules layer itself** (not just the narrative), and those don't hold up against how VGM and SI actually work industry-wide. Both are corrected below, with sources. Everything else in v1.0 — the L0/L1/L2 model, module boundaries, tolerance-kind taxonomy, lineage-graph design — is unaffected and carries forward unchanged.

### 0.1 R3 (VGM consistency) assumed a formula that only holds half the time — corrected

**v1.0 claim:** `rules/R3.yaml` computed VGM as a formula — `pl.cargo.gross_weight + container.tare_weight = vgm.cargo.verified_gross_mass`, tolerance `±5% hard (SOLAS practice)` — implying VGM is *always* derivable from the packing list plus a tare constant, and that 5% is a fixed regulatory ceiling.

**What's actually true, per IMO/SOLAS regulation VI/2 and every carrier's own VGM guidance [verified — consistent across IMO circular MSC.1/Circ.1475 and carrier FAQs (Maersk, OOCL, Hapag-Lloyd)]:**
- There are **two independent, equally valid methods** for a shipper to arrive at VGM:
  - **Method 1** — weigh the fully packed, sealed container on a calibrated weighbridge. VGM is a **direct physical measurement**, with no arithmetic relationship to the packing list at all.
  - **Method 2** — weigh cargo + packaging + dunnage separately, add the container's printed tare weight. This is the *only* case where `packing_list.gross_weight + tare = VGM` is a meaningful comparison.
- The MSC.1/Circ.1475 guidance is explicit that Method 2 is *inappropriate* for some cargo (e.g. bulk/unpackaged loads) and Method 1 must be used instead — so a formula-only rule doesn't just miss precision, it is **structurally inapplicable** for a real subset of shipments.
- **There is no SOLAS-mandated tolerance figure.** SOLAS itself sets no margin of error; that's left to each flag state / port authority. Carriers and freight guides consistently report a **2–5% variance being commonly tolerated in practice**, but this is jurisdiction- and carrier-specific, not a global hard rule [estimated — consistently reported across carrier and freight-forwarder sources, but not traceable to a SOLAS clause]. Maersk's own VGM FAQ states plainly that the shipper is solely responsible for the VGM figure and that the carrier does not verify it — reinforcing that VGM is an independently asserted value, not a computed one.

**Consequence for v1.0 as written:** for any shipment where the shipper used Method 1 (weighbridge), R3 would either (a) have no packing-list-derived comparison to run at all, or (b) if implemented naively, silently compare the wrong two numbers and raise a false "mismatch" — which is precisely the failure mode §6.1 calls the single biggest existential risk ("one finding that turns out to be an artifact costs more trust than ten correct findings earn"). This is a case of the plan itself introducing the false-positive risk it warns against.

**Fix, carried into §1 and §3.1 below:**
- Add `field_def` entry `cargo.vgm_method` (enum: `method_1|method_2`, subject `container`), sourced from the VGM declaration when it states its method, or left `unknown` when it doesn't (many declarations don't state the method explicitly — flag this as an extraction question for Week 0, not an assumption).
- R3 becomes **conditional on method, not a single formula**:
  - `method_2` (or `unknown` with formula inputs present) → run the formula comparison as before.
  - `method_1` → **no comparison is possible** between packing list and VGM; the rule's job shrinks to *presence and deadline* (is a VGM on file, before VGM cutoff) via R15, not a value cross-check. Emit `not_applicable`, not `pass` and not `fail`.
- Tolerance moves from a hardcoded "hard SOLAS 5%" to a **per-tenant/per-corridor configurable value** in `registry/cost_refs.yaml`'s sibling `registry/tolerances.yaml`, defaulted to 5% but tagged `[estimated]`, with a note that it reflects common carrier practice, not regulation. This also means the false-positive dashboard (§6.1) should track R3 separately by method, since a Method-1 shipment can never fail this rule under the corrected design — a spike in R3 findings should track only Method-2 shipments, or the metric is meaningless.

### 0.2 Shipping Instruction provenance — two real submission models, not one

**v1.0's implicit assumption** (via the `lineage.yaml` sketch and the product doc's own Stage 8 narrative — *"the forwarder writes a shipping instruction"*) is that the SI is always **compiled by the forwarder** from the shipper's invoice/packing list/LOI plus the carrier's booking confirmation, then submitted by the forwarder to the carrier. That is the scenario R1 is built around, and it is a real, common model — but it is not the only one.

**What's actually true, per carrier and DCSA documentation [verified — consistent across MOL, DCSA Bill of Lading 3.0 standard, and multiple forwarder glossaries]:** the SI can be submitted either:
1. **Forwarder-compiled** — the forwarder aggregates the shipper's source documents into one SI and submits it under its own carrier account (typical when the forwarder is the NVOCC / the named shipper on the MBL). This is the model R1 and the `lineage.yaml` sketch assume, and for MARSA's target segment (NVOCC posture, per the product doc §2.1) it is almost certainly the dominant case.
2. **Shipper-direct** — the shipper (or their own customs broker) submits the SI straight to the carrier's portal, with the forwarder cc'd or not involved in that specific step at all, particularly in agent-posture bookings.

**Consequence:** this doesn't invalidate R1 for MARSA's primary NVOCC customer segment, but it **sharpens, rather than creates,** the risk already flagged in v1.0 §6.6 ("SI capture — the scope risk to settle early"). It confirms that risk is structural, not just an integration inconvenience: in the shipper-direct model, no party in MARSA's own ingestion surface (the forwarder's mailbox/WhatsApp) may ever see the SI at all, because it never passes through the forwarder's hands. §6.6's mitigation options (a)/(b)/(c) are unchanged and remain the right list, but this should be resolved as a **per-tenant posture flag** (`shipment.si_submission_model: forwarder_compiled | shipper_direct | unknown`), captured at onboarding, not discovered per-shipment — because it changes whether R1 is even *reachable* for that tenant's agent-posture files versus its NVOCC files, and the two may coexist in the same tenant (the product doc notes most GCC SME forwarders operate both postures depending on the client, §2.1).

### 0.3 Everything else checked and left as-is
Also checked against current carrier/IMO sources and found consistent with v1.0 as written, no changes: the B/L-is-derived-from-SI relationship generally (DCSA's own Bill of Lading 3.0 standard: *"the Bill of Lading is usually prepared based on Shipping Instructions"* — matching R1's design intent once §0.2's caveat is applied); the existence and purpose of the four-to-six cutoff structure; the general shape of package-count/weight discrepancies as the dominant error class. No changes needed to the module boundaries, the L0/L1/L2 assertion model, the tolerance-kind taxonomy, or the build order.

---

## The one architectural law

> Side effects live **only** at the two edges — `connectors` (in) and `dispatch` (out). Everything between `project` and `scheduler` is a pure function of stored state.

This is what makes the following possible, and none of it can be retrofitted:
- Replay 90 days of a tenant's mail under a new ruleset
- `diff-rulesets A B` — measure findings gained/lost before shipping a rule change
- Golden-file testing at every stage
- The retroactive audit (the sales motion) using the identical code path as production

Enforce mechanically with an `import-linter` contract in week 1: `domain` imports nothing; `rules` may not import `project`, `findings`, or anything touching DB/network; `scheduler` may not import `compose` or `dispatch`.

---

## Stack

| Concern | Choice | Rationale |
|---|---|---|
| Language | Python 3.12, Poetry | Document/OCR ecosystem, Pydantic for strict schemas |
| Store | Postgres 16, JSONB for values + provenance | One store; JSONB avoids a schema migration per field |
| Blobs | S3-compatible | Raw artifacts retained indefinitely |
| Queue | Postgres `FOR UPDATE SKIP LOCKED` | No Kafka, no Celery broker to operate at 2 engineers |
| API | FastAPI | |
| Migrations | Alembic | |
| Tests | pytest + golden files | The fixture corpus *is* the domain asset |

Text extraction: `pdfplumber` (word coordinates) with `PyMuPDF` fallback. LLM structuring behind an `Extractor` Protocol — assume the provider gets swapped twice in year one.

---

## 1. Data model — documents assert, they never overwrite

**The central decision.** The naive model has one `shipment` row with a `gross_weight` column that each document updates. **That model cannot express the product** — the entire value is in the *disagreement* between documents, and last-write-wins destroys exactly the information being sold.

Three layers:

| Layer | Contents | Mutability |
|---|---|---|
| **L0 Artifacts** | Raw bytes, envelope metadata | Immutable, append-only |
| **L1 Assertions** | Every claim, keyed by (document, field, subject), with provenance | Append-only; superseded, never updated |
| **L2 Projection** | Resolved best-estimate view + agreement state | Derived, rebuildable, **never authoritative** |

Findings are computed from L1. UI and (later) generation read L2. **If a rule ever reads L2 for both sides of a comparison, that is a bug.**

Cost: a 25-document file produces ~600–900 assertions. Irrelevant at this scale.

### Core tables

```sql
CREATE TABLE artifact (
  id uuid PRIMARY KEY, tenant_id uuid NOT NULL,
  content_sha256 text NOT NULL, blob_uri text NOT NULL,
  mime text, page_count int, inbound_item_id uuid,
  UNIQUE (tenant_id, content_sha256)        -- exact-duplicate defence
);

CREATE TABLE document (
  id uuid PRIMARY KEY, tenant_id uuid NOT NULL,
  shipment_id uuid REFERENCES shipment,     -- NULL until file-matched
  family_id uuid NOT NULL,                  -- groups revisions of the same doc
  version int NOT NULL,                     -- monotonic within family
  doc_type text NOT NULL, doc_type_conf numeric NOT NULL,
  artifact_id uuid NOT NULL REFERENCES artifact,
  doc_date date, received_at timestamptz NOT NULL,
  superseded_by uuid REFERENCES document,
  UNIQUE (family_id, version)
);

-- THE CENTRAL TABLE
CREATE TABLE assertion (
  id uuid PRIMARY KEY, tenant_id uuid NOT NULL,
  shipment_id uuid NOT NULL, document_id uuid NOT NULL,
  field_key text NOT NULL REFERENCES field_def,
  subject_type text NOT NULL,      -- shipment|container|cargo_line|party_role|charge_line
  subject_key  text NOT NULL,      -- 'shipment'|'MSCU1234567'|'role:shipper'
  raw_value  text,                 -- exactly as printed on the page
  norm_value jsonb,                -- {"n":23700,"unit":"kg"} | {"t":"...","tz":"Asia/Dubai"}
  confidence numeric NOT NULL,
  provenance jsonb NOT NULL,       -- {"page":2,"bbox":[...],"span":"Total row"}
  extractor_version text NOT NULL, normaliser_version text NOT NULL,
  created_at timestamptz NOT NULL,
  UNIQUE (document_id, field_key, subject_type, subject_key)
);
CREATE INDEX ON assertion (shipment_id, field_key, subject_type, subject_key);
```

**Keep both `raw_value` and `norm_value`.** `raw_value` is what the coordinator sees ("the page says 1,120"); `norm_value` is what rules compare. A finding displaying normalised values reads as a software bug to a domain expert.

### Field registry — the backbone that lets rules be data

```sql
CREATE TABLE field_def (
  key text PRIMARY KEY,            -- 'cargo.gross_weight', 'party.shipper.name'
  datatype text NOT NULL,          -- number|string|date|datetime|enum|code|party_ref
  unit_dimension text,             -- mass|volume|length|currency|count
  canonical_unit text,             -- 'kg','cbm','AED'
  subject_type text NOT NULL,
  normaliser text                  -- 'party_name'|'hs_code'|'container_no'|'datetime_tz'
);
```

Closed set, ~180 fields for the 8 Phase-1 document types. Seeded from `registry/fields.yaml`. Adding a field is a migration + a normaliser test, not a code change in the engine.

### Subjects — the part that is easy to get wrong

A claim is never just `gross_weight`; it is *gross weight of what* — the shipment total, container `MSCU1234567`, or cargo line 1. **Subjects must be aligned before values are compared.**

- **Container** — aligns cleanly on container number (validate ISO 6346 check digit). Easy.
- **Party role** — aligns on role, then needs identity resolution on the name (§6.2). Medium.
- **Cargo line** — aligns *badly*. The invoice has 3 commercial lines, the packing list has 24 pallets, the B/L has one "said to contain" block. **Do not attempt line-level alignment in v1.** Compare aggregates at `subject_key='shipment'`; defer to Phase 3 with R6/LCL.

That deferral is the single biggest v1 scope saver.

**New in v1.1 — two fields the field registry was missing:**
- `cargo.vgm_method` (enum `method_1|method_2|unknown`, subject `container`) — needed for R3's conditional logic (§0.1, §3.1). Extraction question for Week 0: check whether the top carriers' VGM declaration formats state the method at all, since many don't.
- `shipment.si_submission_model` (enum `forwarder_compiled|shipper_direct|unknown`, subject `shipment`) — captured at tenant onboarding, not per-file, per §0.2. Drives whether R1 is reachable for a given file at all.

### Projection and deadlines

```sql
CREATE TABLE canonical_value (     -- materialised, rebuildable from scratch
  shipment_id uuid, field_key text, subject_type text, subject_key text,
  chosen_assertion_id uuid, value jsonb,
  agreement_state text,            -- unknown|single_source|agreed|disagreed
  source_count int, projection_version text,
  PRIMARY KEY (shipment_id, field_key, subject_type, subject_key)
);

-- resolution is declared as data, not coded:
-- field_precedence(field_key, doc_type, rank)
--   cargo.gross_weight: packing_list(1), commercial_invoice(2), draft_bl(3)
--
-- v1.1 correction: vgm_declaration is NOT a source for cargo.gross_weight's
-- precedence. VGM is a different quantity — cargo + dunnage/securing + container
-- TARE — not cargo weight alone [verified: carrier VGM guidance is explicit VGM
-- "does not have the same meaning" as the cargo weight declared on the B/L].
-- It gets its own field, cargo.verified_gross_mass, subject container, and is
-- compared to gross_weight only via R3's formula (§3.1), never picked as a
-- higher-precedence source for gross_weight itself. Conflating the two is a
-- category error that would silently overwrite a correct cargo weight with a
-- number that includes the container's own tare.

CREATE TABLE deadline (            -- indexed by instant for the scheduler
  shipment_id uuid, kind text,     -- si_cutoff|vgm_cutoff|cy_cutoff|dg_cutoff|booking_cutoff
  due_utc timestamptz NOT NULL,
  due_local_raw text,              -- '16 Sep 10:00' exactly as printed
  source_tz text,                  -- 'Asia/Dubai'
  source_assertion_id uuid, confidence numeric,
  PRIMARY KEY (shipment_id, kind)
);
```

### Findings and parties

```sql
CREATE TABLE finding (
  id uuid PRIMARY KEY, tenant_id uuid, shipment_id uuid,
  finding_key text NOT NULL,       -- stable identity, see §3.4
  rule_id text, rule_version int,
  severity text,                   -- blocking|high|advisory
  state text,                      -- open|chasing|resolved|accepted|waived|superseded|suppressed
  owner_contact_id uuid, due_utc timestamptz,
  cost_estimate jsonb,             -- [{kind:'bl_amendment',ccy:'USD',amount:75}]
  evidence jsonb,                  -- assertion ids + provenance for click-through
  opened_at timestamptz, closed_at timestamptz,
  UNIQUE (tenant_id, finding_key)
);

CREATE TABLE finding_episode (     -- one row per open→close cycle; audit counts from here
  id uuid PRIMARY KEY, finding_id uuid,
  opened_at timestamptz, closed_at timestamptz, close_reason text,
  opened_by_document_id uuid, closed_by_document_id uuid
);

CREATE TABLE party (id uuid PRIMARY KEY, tenant_id uuid, canonical_name text,
                    country text, confirmed_by_user bool);
CREATE TABLE party_alias (tenant_id uuid, party_id uuid, alias_norm text,
                          first_seen_document_id uuid, confirmed_by_user bool,
                          PRIMARY KEY (tenant_id, alias_norm));
CREATE TABLE party_mention (document_id uuid, role text, raw_name text,
                            resolved_party_id uuid, match_score numeric);
```

---

## 2. Module boundaries

Contract shape everywhere: **immutable input → immutable output, no hidden state.** Listed in pipeline order.

| Module | Interface | Must not know | Tested by |
|---|---|---|---|
| `connectors` | `poll(cursor) -> Iterator[InboundItem]` | doc types, shipments, rules | recorded `.eml` / WABA JSON fixtures; no live mailbox in CI |
| `intake` | `ingest(item) -> IntakeResult` | anything domain-specific beyond "this is a file" | feed same item twice → zero new rows; revised invoice → `version=2` |
| `classify` | `classify(artifact) -> list[DocTypeGuess]` | field extraction, shipments | labelled corpus, per-class precision gate in CI |
| `extract` | `extract(artifact, doc_type, pages) -> list[RawAssertion]` | rules, other documents, shipments | golden files per document, scored field-by-field |
| `normalise` | `normalise(raw, field, ctx) -> NormValue` | documents, rules, the database | pure unit tests, hundreds of them |
| `resolve` | `match_to_shipment(...)`, `align_subjects(...)` | rules, findings | labelled emails with known correct file assignment |
| `project` | `build_snapshot(shipment_id, as_of) -> ShipmentSnapshot` | rules, findings, messaging | snapshot serialisation round-trip |
| `rules` | `evaluate(snapshot, ruleset, thresholds) -> list[RuleOutcome]` | **all I/O; the clock except `snapshot.as_of`** | `fixtures/rules/<case>/{snapshot,expected_outcomes}.json` |
| `findings` | `reconcile(existing, outcomes, now) -> list[FindingMutation]` | how messages are sent or worded | lifecycle transition tables |
| `calendar` | `next_send_window(after, locale, cal) -> datetime` | findings, messaging | ~200 table-driven cases |
| `scheduler` | `plan_sends(findings, contacts, cal, now, ledger) -> list[PlannedSend]` | message wording, transport | freeze `now`, assert exact planned sends |
| `compose` | `draft(bundle, template, tone) -> MessageDraft` | scheduling, transport | slot-integrity: every number in output appears in source bundle |
| `dispatch` | `send(planned, draft) -> SendReceipt` | rules, findings | idempotency on `(bundle_id, step, channel)` |
| `replies` | `classify_reply(msg, thread) -> ReplyClass` | rules | closed-set label tests |
| `audit` | `retroactive_report(tenant_id, window) -> AuditReport` | — | runs the identical production pipeline |

### Key type sketches

```python
@dataclass(frozen=True)
class RawAssertion:
    field_key: str
    subject_hint: str | None      # e.g. container no. as printed
    raw_value: str
    confidence: float
    provenance: Provenance        # page, bbox, span label — MANDATORY, not optional

@dataclass(frozen=True)
class ShipmentSnapshot:           # the complete, serialisable input to the rules engine
    shipment: ShipmentFacts
    documents: tuple[DocumentFacts, ...]
    assertions: tuple[Assertion, ...]
    canonical: Mapping[FieldRef, CanonicalValue]
    deadlines: tuple[Deadline, ...]
    parties: Mapping[str, PartyRef]
    as_of: datetime
```

`ShipmentSnapshot` being a frozen, JSON-serialisable dataclass is what makes golden-file rule testing possible. Protect this property.

### Extraction specifics for the hybrid approach

```python
class Extractor(Protocol):
    version: str
    def extract(self, artifact: Artifact, doc_type: str,
                pages: PageRange) -> list[RawAssertion]: ...
```

Pipeline inside the text-layer implementation:
1. `pdfplumber` → words with `(text, x0, y0, x1, y1, page)`.
2. If total extracted text below a threshold → the page is a scan → route to vision fallback.
3. Send plain text to the LLM with a per-doc-type Pydantic schema; temperature 0, pinned model.
4. **Hallucination guard:** for each returned value, string-match it back to the word list. No match → **reject the field** (do not emit an assertion) and log to the extraction-improvement queue.
5. Match position → `provenance.bbox`. This is the click-through evidence.

The guard is the cheapest available mitigation for risk #1 (false positives) — it eliminates invented values entirely on the digital-PDF path, which is most carrier and customs documents.

### 2.1 Model choice for `classify` and `replies` — Jev via Vercel AI Gateway (design note, v1.2, not yet built)

> **v1.3 (26 Sep 2026):** Jev is now called direct via the TypeSafe API (`typesafe-sdk`, key `JEV_KEY`) after Vercel free-tier 429s; rate limit and model live in `config/jev.toml`. The Vercel-specific details below are historical.

`classify` and `replies` are the two modules in the table above that are structurally different from `extract`: they're **closed-set decisions**, not open-ended field extraction.

- `classify(artifact) -> list[DocTypeGuess]` — which of a fixed set of document types is this (booking confirmation / commercial invoice / packing list / SLI / VGM declaration / ...)?
- `replies.classify_reply(msg, thread) -> ReplyClass` — which of a fixed set of reply labels does this message get (confirmed / dispute / unclear / ...), where `unclear` is the designed escalation path (§6.1's confidence hysteresis, `τ_surface`/`τ_ignore`).

That shape — messy text in, one typed answer + a confidence number out, evaluated against a fixed label set — is exactly what [TypeSafe AI's Jev model](https://vercel.com/ai-gateway/models/jev) is built for, and it's available through the same Vercel AI Gateway path the project already plans to use for LLM calls. Jev returns typed `Choice`/`Score`/`Boolean` answers with probabilities directly (no prose to parse), and TypeSafe's own benchmarks claim large latency/cost wins over a general chat model for this exact kind of task — which matters here because `classify` and `replies` sit on a per-document and per-reply hot path, unlike `compose`, which is explicitly pinned to a single deliberate model call per §6.1.

**Where it would NOT apply:** `extract`'s `RawAssertion` values (vessel names, dates, arbitrary strings) are open-ended, not a closed label set — that stays on the current Claude-based hybrid extraction path (§ "Extraction specifics"). Jev is a `classify`/`replies` swap-in candidate only.

**Sketch, if/when built** (model id `typesafe-ai/jev`, called via the AI SDK's `experimental_evaluate`, auth via `AI_GATEWAY_API_KEY`):

```python
result = experimental_evaluate(
    model="typesafe-ai/jev",
    state=artifact.text,
    questions=[{"id": "doc_type", "type": "choice", "options": DOC_TYPES}],
)
# -> DocTypeGuess(doc_type=result.doc_type.value, confidence=result.doc_type.probability)
```

Same shape for `replies.classify_reply`, with `options=REPLY_CLASSES` and the confidence value feeding straight into the existing `τ_surface`/`τ_ignore` gate instead of a new one.

**Status:** design note only. Per README.md/WEEK0.md, no part of `src/marsa/` — including `classify` or `replies` — gets built before the Week 0 gate passes on a real (non-synthetic) carrier corpus. Revisit this note when weeks 1–2 (walking skeleton) or weeks 3–6 (detection breadth) actually reach these modules.

---

## 3. Rules as data, not code

### 3.1 Rule schema — `rules/R*.yaml`, reviewed like code

```yaml
# rules/R3.yaml — a formula rule, CONDITIONAL ON VGM METHOD (v1.1 correction — see §0.1)
# SOLAS permits two independent ways to arrive at VGM (IMO MSC.1/Circ.1475):
#   Method 1: weigh the packed, sealed container directly — VGM has no formula
#             relationship to the packing list at all.
#   Method 2: sum cargo + dunnage weights and add container tare — THIS is the
#             only case the formula below applies to.
# A declaration that doesn't state its method is common; treat as unknown, not method_2.
id: R3
version: 2
name: vgm_consistency
severity: blocking
requires:
  - {role: pl,  doc_type: packing_list}
  - {role: vgm, doc_type: vgm_declaration}
subject_scope: container
applies_when: "vgm.cargo.vgm_method in ('method_2', 'unknown')"
# vgm_method == 'method_1' -> status: not_applicable. R15 still checks
# presence-before-cutoff; this rule has nothing to compare in that case,
# and must not silently fall through to a value comparison.
comparisons:
  - formula:
      expr: "pl.cargo.gross_weight + container.tare_weight"
      target: "vgm.cargo.verified_gross_mass"
      tolerance: {kind: numeric_pct, pct_ref: "tolerances.vgm_variance_pct", hard: false}
      inputs_required: [pl.cargo.gross_weight, container.tare_weight,
                        vgm.cargo.verified_gross_mass]
owner_resolution: {party_role: internal, contact_tag: operations}
cost_model: [{ref: gate_rejection, basis: per_event}]
```

`tolerances.vgm_variance_pct` lives in `registry/tolerances.yaml`, default `5.0`, tagged `[estimated — common carrier/port practice, not a SOLAS-mandated figure]`, overridable per tenant or per POL. Track R3 false-positive rate (§6.1) filtered to `vgm_method='method_2'` shipments only — a Method-1 shipment can never fail this rule under the corrected design, so mixing them into one FP metric hides the real signal.

```yaml
# rules/R15.yaml — deadline rule, no document pair
id: R15
version: 2
name: document_vs_deadline
severity: blocking
requires: [{role: bc, doc_type: booking_confirmation}]
subject_scope: shipment
deadline_checks:
  - {deadline: si_cutoff,  requires_doc: shipping_instruction, state: submitted}
  - {deadline: vgm_cutoff, requires_doc: vgm_declaration,      state: submitted}
  - {deadline: cy_cutoff,  requires_doc: gate_in_receipt,      state: received}
  - {deadline: dg_cutoff,  requires_doc: dg_declaration, state: submitted,
     only_if: {cargo.is_dangerous: true}}
ordering_checks:
  - {tolerance: {kind: date_order}, earlier: si_cutoff,  later: etd}
  - {tolerance: {kind: date_order}, earlier: vgm_cutoff, later: etd}
owner_resolution: {party_role: internal, contact_tag: file_owner}
```

R1 (SI → draft B/L, ~16 fields, zero tolerance, `cost_model: bl_amendment_pre_release + manifest_correction`), R2 (invoice ↔ packing list, `numeric_pct 0.5` weights / `count_exact` packages), R4, R5, R7 (invoice ↔ customs declaration, exact on value/currency/HS/origin/incoterm/quantity, cost `dubai_wrong_declaration AED 500`) follow the same shape.

### 3.2 Tolerance kinds — a closed set of twelve

`exact` · `exact_normalised` · `numeric_pct` · `numeric_abs` · `count_exact` · `date_equal` · `date_order` · `set_equal`/`set_subset` · `enum_equal` · `formula` · `derived_equal` · `verbatim_strict` · `presence`

**Do not build a general expression language.** Twelve tested functions parameterised by data covers R1–R15 and everything added in year one. `formula` is the single escape hatch, restricted to a whitelisted AST (`+ − × ÷`, field refs, literals) — no function calls, no branching. A Turing-complete rule DSL is how two engineers lose a quarter.

`verbatim_strict` exists for R14/UCP 600: whitespace-normalised only, **no** case/synonym/number-format tolerance, flags singular-vs-plural divergence.

Note that tolerance lives on the **comparison**, not the field: an address gets `exact_normalised` under R1 but `verbatim_strict` under R14, because a bank rejects what a carrier tolerates.

### 3.3 Missing-side semantics

`RuleOutcome.status`:

| Status | Meaning | Finding? |
|---|---|---|
| `not_applicable` | filtered out by `applies_when` | No |
| `waiting` | required document absent, expected later | No |
| `blocked_missing` | required document absent **and** its governing deadline is inside the chase window | Yes — distinct `missing_document` class |
| `pass` | all comparisons within tolerance | No |
| `fail` | one or more breached | Yes |
| `indeterminate` | fields present but confidence below `τ_surface` | **No** — suppress, but always log |

`waiting` → `blocked_missing` is decided by R15's deadline map, not by the individual rule. That is how "the SI hasn't arrived" becomes urgent exactly 120h before the SI cut-off and not before.

`indeterminate` is precision-over-recall made concrete. Suppress, but **always log**, to measure the recall being paid for.

### 3.4 Stable finding identity — the anti-flapping mechanism

```python
finding_key = sha256("|".join([
    str(tenant_id), str(shipment_id), rule_id,
    subject_type, subject_key, ",".join(sorted(field_keys)),
]))
```

**Values are deliberately excluded.** 1,100-vs-1,120 becoming 1,100-vs-1,130 is the *same* finding with an updated value, not a new one. Without this the message cap lies and the coordinator sees the same problem three times — the documented death of the product.

Three anti-flap mechanisms:
1. **Version-gated close.** A finding auto-closes only on a `pass` computed from a document version *newer* than the one that opened the current episode. A `pass` from re-running old inputs under a new extractor version queues human review instead.
2. **Reopen as a new episode.** Reuse the `finding` row, append a `finding_episode`. Audit counts from episodes; caps and UI from the finding.
3. **Confidence hysteresis.** Surface above `τ_surface`, stop surfacing only below `τ_ignore < τ_surface`.

### 3.5 Re-evaluation

On every new document version: rebuild the snapshot and **re-evaluate every rule for the whole file.** Under 30 documents × under 20 rules = milliseconds. Use the lineage graph for *explanation*, never for incremental-evaluation optimisation — incremental rule evaluation is a classic source of silent staleness and buys nothing at this scale.

### 3.6 Cost refs — `registry/cost_refs.yaml`

```yaml
bl_amendment_pre_release:  {ccy: USD, low: 30,  typical: 75,  high: 150, tag: verified}
bl_amendment_post_release: {ccy: USD, low: 150, typical: 300, high: 500, tag: estimated}
manifest_correction:       {ccy: USD, typical: 40,  tag: verified}
dubai_wrong_declaration:   {ccy: AED, typical: 500, tag: verified,
                            source: "Dubai Customs fee schedule"}
gate_rejection:            {ccy: AED, typical: 900, tag: estimated,
                            basis: "re-trucking + storage"}
detention_40rf_per_day:    {ccy: AED, typical: 550, tag: verified}
```

Every cost carries a source and a `verified|estimated` tag, mirroring the product document's own discipline. The value report is generated from these refs plus `finding_episode`, so every number in a sales conversation traces to a published tariff.

---

## 4. The lineage graph — one table, read both directions

```sql
CREATE TABLE lineage_edge (
  target_doc_type text NOT NULL, target_field_key text NOT NULL,
  source_doc_type text NOT NULL, source_field_key text NOT NULL,
  transform  text NOT NULL,     -- copy|sum|concat|formula:<expr>|lookup:<table>
  precedence int  NOT NULL,     -- fan-in: lower wins
  required   bool NOT NULL,
  notes text,
  PRIMARY KEY (target_doc_type, target_field_key, source_doc_type, source_field_key)
);
```

**Fan-out needs no separate structure** — it is the reverse index of the same table. The many→one / one→many asymmetry is a single relation read in two directions.

**Fan-in — the shipping instruction**, seeded in `registry/lineage.yaml`:

```
shipping_instruction.party.shipper.name    ← commercial_invoice.party.shipper.name   copy  p1 req
                                           ← shipper_loi.party.shipper.name          copy  p2
shipping_instruction.party.consignee.name  ← commercial_invoice.party.consignee.name copy  p1 req
shipping_instruction.party.notify.name     ← shipper_loi.party.notify.name           copy  p1 req
shipping_instruction.transport.vessel      ← booking_confirmation.transport.vessel   copy  p1 req
shipping_instruction.transport.voyage      ← booking_confirmation.transport.voyage   copy  p1 req
shipping_instruction.transport.pol/.pod    ← booking_confirmation.transport.pol/.pod copy  p1 req
shipping_instruction.container.number      ← gate_in_receipt.container.number        copy  p1
                                           ← booking_confirmation.container.number   copy  p2
shipping_instruction.container.seal        ← gate_in_receipt.container.seal          copy  p1 req
shipping_instruction.cargo.package_count   ← packing_list.cargo.package_count        sum   p1 req
shipping_instruction.cargo.gross_weight    ← packing_list.cargo.gross_weight         sum   p1 req
shipping_instruction.cargo.measurement     ← packing_list.cargo.measurement          sum   p1 req
shipping_instruction.cargo.description     ← commercial_invoice.cargo.description     copy  p1 req
shipping_instruction.cargo.marks_numbers   ← packing_list.cargo.marks_numbers        concat p1
shipping_instruction.commercial.freight_terms ← quotation.commercial.freight_terms   copy  p1 req
```

Eight source document types, one target. **This table is the picture of why errors are created at the SI.**

**Fan-out from one field** — same table, queried by source:

```sql
SELECT target_doc_type, target_field_key, transform FROM lineage_edge
WHERE source_doc_type='packing_list' AND source_field_key='cargo.gross_weight';
-- vgm_declaration      cargo.verified_gross_mass  formula:+container.tare_weight
-- shipping_instruction cargo.gross_weight         sum
-- customs_declaration  cargo.gross_weight         sum
-- draft_bl             cargo.gross_weight         copy   (transitively, via SI)
```

Gives two user-visible features for free: **blast-radius display** on a finding ("this wrong number has already propagated to three documents") and a severity multiplier for the cost model.

### The unification

Most of R1 and all of R5 are *derivable* from lineage — for each target field with an actual assertion, compare against `apply(transform, source assertions)`. So:

- **Lineage-derived rules** (R1, R4, R5, R8, R11): generate the comparison list from `lineage_edge`; YAML declares only severity, ownership, cost, and tolerance overrides.
- **Explicit rules** (what lineage cannot express): R3 formula, R9 derived formula, R14 verbatim-strict against external credit text, R15 temporal, R12/R13 charge-line sets.

### Phase 4 generation, from the same graph

```python
def generate(shipment_id: UUID, target_doc_type: str) -> GenerationResult:
    # 1. all required edges have source assertions?      else -> blocked(missing)
    # 2. every source field agreement_state == 'agreed'?  else -> blocked(disputed)
    # 3. apply transforms -> values, each carrying source assertion ids
    # 4. render into target template
```

The gate is the valuable part: **you cannot generate a document from fields that are in disagreement.** Verification is not a detour on the way to generation — it is the precondition, expressed as a function signature.

---

## 5. Build order

### Week 0 — Phase 0 validation, before any production code

Not a sprint, a measurement. Collect 5 booking confirmations from each of the top 8 carriers (40 documents). Hand-label the cut-off set (SI, VGM, CY, DG, booking) plus ETD, vessel, voyage. Run the text-layer + LLM path over them with a throwaway script and measure **field-level exact-match accuracy on the datetime fields specifically.**

**Exit criterion: ≥95% exact match on SI/VGM/CY cut-off datetimes for the top 4 carriers.** Below that, the deadline engine's premise is unsound and the architecture must change *before* it is committed to. Two days of work that can invalidate the design — which is why it comes first.

Deliverable: the labelled corpus becomes the permanent extraction regression suite.

### Weeks 1–2 — Walking skeleton

One thin slice, end to end:

```
fixture connector → intake → classify (booking_confirmation only) → extract
  → normalise → shipment (manual job-no match) → project
  → R15 (deadline presence + ordering) → finding → email send (manual approval)
```

Plus, from day one:
- **Replay harness:** `marsa replay --tenant X --from DATE --ruleset-version V`
- Append-only artifact/assertion store
- `import-linter` boundary contract

Retrofitting determinism later never happens. Build it now.

### Weeks 3–6 — Detection breadth

- Doc types 2–8: commercial invoice, packing list, shipper's LOI, draft B/L, VGM declaration, gate-in receipt, certificate of origin
- Normalisers with full unit coverage (units, number formats incl. Arabic-Indic digits, ambiguous dates, container check digits, HS 6/8/10/12-digit)
- File matching with a human triage queue
- Party identity resolution + alias-confirmation UI
- **Rules R2 and R3** — self-contained, numeric, need no SI capture
- **Findings UI with click-through to highlighted evidence.** Non-negotiable and easy to postpone; don't.
- **Resolve SI capture with the design partner now** (see risk §6.6) — it gates R1 in week 9

### Weeks 7–8 — The retroactive audit *(before the follow-up engine)*

Run the pipeline over 90 days of a design partner's historical mailbox; produce the audit report.

Sequencing rationale: needs no scheduler, no calendar, no messaging, no WhatsApp. It is the sales motion that closes the design partner, it validates detection against real history, and it generates the labelled data that improves extraction. **Detect → prove value → then chase.**

### Weeks 9–11 — R1, the highest-value check

- SI capture (whatever path week 3 settled on)
- `lineage_edge` populated for SI and draft B/L
- Lineage-derived comparison generation
- **Rules R1, R4, R5**

### Weeks 12–14 — The follow-up engine

- `calendar` module + its ~200-case suite
- `scheduler`: cadence T−120/72/48/24/6h, bundling, 3-per-contact-per-day cap
- `compose` with slot-integrity validation
- **Every message human-approved in Phase 1.** Ship an approval queue, not autonomy. Measure approval-edit rate; graduated autonomy is Phase 2, earned per template.
- `replies` classification; `party_hold` on `dispute`
- Per-tenant false-positive dashboard with hard ceiling and auto-narrowing

### Explicitly deferred

| Deferred | Until | Why |
|---|---|---|
| Cargo-line alignment; **R6** HBL↔MBL | Phase 3 | Harder than everything else combined; the product doc itself flags it as an open question |
| **R14** LC module | Phase 3 | Needs parsed credit text + `verbatim_strict`; separate sale, separate willingness to pay |
| **R7** customs declaration | Late Phase 1 | Needs broker-side documents; pull forward if the partner's broker cooperates (AED 500 fines = high value) |
| **R12/R13** charge reconciliation | Phase 2 | Adjacent to Expedock; not the differentiator |
| Direct carrier APIs | Phase 3 | Per-carrier cost, no rule-coverage gain — email already carries everything |
| Document generation | Phase 4 | Requires trusted canonical model + agreement gating |
| Air freight, eBL, Saudi/Qatar calendars | Phase 3+ | Different documents, different deadlines |
| Tracking aggregation | Phase 2 | Buy it, pass through with margin |

---

## 6. Risks and mitigations

### 6.1 Extraction confidence vs the false-positive ceiling
In a generation product, extraction errors get caught at a human review gate. **Here, extraction errors are the output.** One finding that says "shipper name mismatch" and turns out to be an OCR artifact costs more trust than ten correct findings earn.

- The **hallucination guard** (§2) eliminates invented values on the digital-PDF path
- **Two thresholds per `(doc_type, field_key)`**, not one global number: `τ_surface`, `τ_ignore`. Calibrated on the Week-0 corpus, stored as data, tunable per tenant
- **Rule-level confidence floors** — a zero-tolerance comparison needs higher extraction confidence than a ±5% one, because with zero tolerance any extraction noise becomes a finding
- **Shadow mode for every new rule** — evaluate and record, do not surface, until observed FP rate over ≥100 firings is under target
- **Per-tenant FP rate as a first-class metric with a hard ceiling.** A one-click "not a real problem" button on every finding is both the coordinator's escape valve and the only source of FP labels. On breach, auto-narrow that tenant to R1–R4 and alert
- **R3 specifically: segment the FP metric by `vgm_method` (v1.1, §0.1).** Method-1 shipments never produce an R3 comparison under the corrected design, so blending them into one FP rate for R3 dilutes the signal exactly where it matters most — Method-2 shipments, where the formula genuinely runs
- **Dual extraction on R1's zero-tolerance fields** — disagreement between two extractors downgrades to `indeterminate` rather than emitting a finding

### 6.2 Party identity resolution
"AL NOOR CERAMICS FZE" / "Al Noor Ceramics F.Z.E." / "ALNOOR CERAMICS FZE" / "Al Noor Ceramic Ind. LLC". Treat variants as different → false findings on every file. Treat different entities as the same → suppress real ones, including the mis-release risk R6 exists to catch.

**No ML. Three deterministic stages:**
1. **Normalise** — uppercase, strip punctuation/diacritics, transliterate Arabic, collapse whitespace, strip a curated legal-suffix list (`FZE FZCO LLC DMCC PVT LTD CO LTD GMBH …`), retain a token multiset
2. **Block and score** — block on first significant token + country; score with token-set ratio, Jaro-Winkler tiebreak
3. **Tenant-scoped alias table with human confirmation** — auto-link above a high threshold; in the ambiguous band create a *provisional* link and ask the coordinator once, inline with the finding; below, treat as distinct. **Never auto-merge in the ambiguous band.**

The alias table is tenant-scoped (each forwarder knows its own counterparties) and becomes a proprietary asset that improves the longer a tenant uses the product.

### 6.3 Timezone and calendar correctness
The deadline engine *is* the product. An off-by-one-timezone error on an SI cut-off is a missed sailing the tenant will blame on us, correctly.

- **Store three things per deadline:** the UTC instant, the original local string as printed, and the source timezone. Display the local string; compute on the UTC instant
- **Never compute in local time.** All scheduler arithmetic in UTC; convert only at the final send-window check
- **Beware the implicit timezone.** "16 Sep 10:00" usually means port-local at the load port — but not always. Derive from POL by default, maintain a **per-carrier override table**; this is exactly the carrier-specific knowledge that is the moat
- **Calendar as versioned data with an expiry:** `calendar/v2026.1/{ae,sa,qa,in,cn}.yaml`, each with `valid_until`. **Ramadan dates are maintained, never computed.** Alert when any calendar file is within 60 days of expiry — a silently stale Ramadan window means messaging people at 02:00 during Ramadan, the exact failure the doc warns about
- **Send in the recipient's locale, not the tenant's.** `SendLocale` is a property of the contact, resolved from party country

### 6.4 Idempotency, duplicates, revisions
The same PDF arrives three times — direct, reply-all, and forwarded by the shipper. Naively that is three documents and a self-comparison finding: a document disagreeing with itself.

- **Three-level dedup:** `external_id` → exact no-op; `content_sha256` → new `inbound_item`, existing `artifact`, no new assertions; near-duplicate (same family, ≥0.98 field overlap) → flag for review, never auto-version
- **Document families** keyed on `(shipment_id, doc_type, issuer_ref)` where `issuer_ref` is the document's own number (invoice no., B/L no., booking no.). Same family + different content ⇒ new `version`, prior assertions superseded, full re-evaluation
- **Rules only ever read the latest non-superseded version per family** — enforce in `project`, once, not in every rule
- **Nothing is ever deleted.** A wrongly-matched document is detached by writing a new match record

### 6.5 Replayability and determinism
Without replay you cannot answer *"would the new ruleset have caught more with fewer false positives?"* — the only question that matters when tuning the moat.

- **Append-only inbound log;** raw blobs retained indefinitely. Everything downstream is derived
- **Version-pin every derived stage:** `extractor_version`, `normaliser_version`, `projection_version`, `ruleset_version`, `calendar_version`, recorded on every assertion and finding
- **`marsa diff-rulesets A B --tenant X --window 90d`** — runs both over the same corpus, reports findings gained/lost/changed. **The single most valuable internal tool to build.** It converts rule-writing from opinion into measurement, and is only possible because the §0 law holds
- **Golden fixtures at three levels:** extraction (PDF→assertions), rules (snapshot→outcomes), scheduler (findings+frozen clock→sends). Every production miss becomes a fixture. **The test corpus is the 600-rule domain asset, in executable form**
- **LLM non-determinism fenced to two places:** `compose` (pinned model, temp 0, schema-validated, numbers injected not generated, template fallback on validation failure) and `replies` (constrained decode over the closed label set; `unclear` escalates). Neither sits on the detection path — **a finding's existence never depends on a model call**

### 6.6 SI capture — the scope risk to settle early
The shipping instruction is submitted through a carrier portal, so we may never receive a copy — and R1, the highest-value rule, is blocked without it. **This is structural, not just an integration gap (v1.1, §0.2):** in the shipper-direct submission model, the SI legitimately never passes through the forwarder's mailbox at all, because the shipper files it straight to the carrier. R1 is only reachable on files where the forwarder compiles and files the SI itself — expected to be most files for MARSA's NVOCC-posture segment, but not all, since the product doc notes most GCC SME forwarders operate both agent and NVOCC postures depending on the client (§2.1). Capture `shipment.si_submission_model` as a tenant-level default at onboarding, confirm or override per file once enough data exists. Options in order of preference for the forwarder-compiled case: (a) the coordinator forwards the portal confirmation email; (b) parse the portal's own confirmation PDF; (c) the coordinator pastes it. For the shipper-direct case, R1 is `not_applicable`, not `blocked_missing` — don't chase a document that was never going to arrive. **Resolve the submission-model split with the design partner in week 3, not week 9.**

---

## 7. Directory layout

```
marsa/
├── pyproject.toml
├── src/marsa/
│   ├── domain/            # frozen dataclasses, zero deps: Assertion, Snapshot, Finding
│   ├── connectors/        # fixture/, email/, whatsapp/, upload/
│   ├── intake/            # dedup, explode, artifact store, families
│   ├── classify/
│   ├── extract/
│   │   ├── protocol.py    # Extractor Protocol
│   │   ├── textlayer.py   # pdfplumber words + LLM structuring + hallucination guard
│   │   └── vision.py      # scan fallback
│   ├── normalise/         # units, dates, party, hs_code, container, ports
│   ├── resolve/           # file matching, subject alignment, party identity
│   ├── project/           # snapshot builder, precedence, deadline materialisation
│   ├── rules/
│   │   ├── engine.py      # pure: evaluate(snapshot, ruleset, thresholds)
│   │   ├── tolerances/    # one tested function per tolerance kind
│   │   └── loader.py      # YAML -> RuleSet, schema-validated
│   ├── lineage/           # graph queries, transforms, generation (Phase 4)
│   ├── findings/          # identity, lifecycle, owner resolution, cost model
│   ├── calendar/          # pure send-window logic
│   ├── scheduler/         # pure cadence planning
│   ├── compose/           # LLM-bounded drafting
│   ├── dispatch/          # idempotent sending, send ledger
│   ├── replies/           # closed-set classification, party_hold
│   ├── audit/             # retroactive report, value report
│   ├── api/               # FastAPI
│   └── cli/               # replay, diff-rulesets, backfill
├── rules/                 # R1.yaml … R15.yaml   — DATA, reviewed like code
├── registry/
│   ├── fields.yaml  precedence.yaml  lineage.yaml  cost_refs.yaml  doc_types.yaml
├── calendar/v2026.1/      # ae.yaml sa.yaml qa.yaml in.yaml cn.yaml
├── fixtures/
│   ├── inbound/<case>.eml
│   ├── extract/<doc_type>/<case>/{input.pdf,expected.json}
│   ├── rules/<case>/{snapshot.json,expected_outcomes.json}
│   └── scheduler/<case>/{findings.json,now,expected_sends.json}
└── tests/
```

**`rules/`, `registry/`, and `calendar/` are the product.** They are data, they live in version control, and they get reviewed more carefully than `src/`.

---

## 8. Verification

### Week 0 gate
```bash
poetry run python scripts/phase0_accuracy.py --corpus fixtures/booking_confirmations
# asserts >=95% exact match on si_cutoff/vgm_cutoff/cy_cutoff for top 4 carriers
```
Fail this and stop — revisit the architecture before building on it.

### Per-module, in isolation
```bash
poetry run pytest tests/normalise      # pure, hundreds of cases, milliseconds
poetry run pytest tests/rules          # snapshot.json -> expected_outcomes.json
poetry run pytest tests/calendar       # ~200 table-driven, incl. Ramadan/Friday/holiday triple
poetry run pytest tests/scheduler      # frozen clock -> exact planned sends
poetry run pytest tests/extract        # golden files, scored field-by-field
```

### End-to-end on the fixture corpus
```bash
poetry run marsa ingest --connector fixture --path fixtures/inbound/tiles_jebelali_nhavasheva/
poetry run marsa show-shipment --job 4471       # assertions, disagreements, deadlines
poetry run marsa findings --job 4471            # expect the seeded 1,100 vs 1,120 mismatch
```
Build the tiles shipment from this conversation as the first full fixture file: invoice (1,100 boxes), packing list (1,120 — seeded mismatch), booking confirmation with the four cut-offs, VGM declaration, gate-in receipt, SI, draft B/L with one seeded field error. It exercises R1, R2, R3 and R15 in one file and doubles as the demo.

### Determinism and regression
```bash
poetry run marsa replay --tenant demo --from 2026-06-01 --ruleset-version v1
# assert byte-identical findings across two runs

poetry run marsa diff-rulesets v1 v2 --tenant demo --window 90d
# every rule change reviewed through this, never merged on opinion alone
```

### Boundary enforcement
```bash
poetry run lint-imports    # import-linter contract; fails CI on a boundary violation
```
