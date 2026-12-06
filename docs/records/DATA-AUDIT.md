# DATA-AUDIT: is each company's data clean enough to be its own AI dataset (decision 47)

Read-only audit. Sources: `packages/db/migrations/0001` to `0051` (reconstructed in order, later ALTERs folded in) and the writers in `packages/*/src` and `apps/api/src`.

- The migration files skip 0011, 0013, 0014, 0021, 0030 and 0032. This is only a numbering gap.
- No migration uses `COMMENT ON` (0 hits). No column has a description anywhere, and no data dictionary exists.
- Decision 47 text: "Each company's data is kept clean and structured to best practice, so the company can use its own dataset for AI later. Per company only; nothing is pooled across companies. The export goes to the Owner."

Legend for the tables below:
- **Code**: a code list or CHECK exists (Y), partly (P), or not at all (N).
- **Prov**: provenance. "who/when/how" means a column records it.
- **Gap** names the fix.
- Sizes: S is at most half a day, M is 1 to 2 days, L is 3 or more days.

## Corrections and status (round 1.4, 6 Dec 2026)

Errors found in this audit while building from it:
- The audit read migrations 0001 to 0051; 0052 (learning entries) was already present. The counts of tables and columns in the dictionary (DATA-DICTIONARY.md) are the current ones.
- Section 1 and the build list say `inbound_ledger.intent` should be a list "new_enquiry, partner_reply, customer_answer, change, cancellation". The values the code really writes are `linked`, `partner_reply`, `partner_reply_unverified`, `customer_mail_unverified`, `customer_answer_confirmed`, `customer_answer_early` and `customer_<read intent>` (accept, reject, question, conditional, counter, change, cancel, other). The list `ref_mail_intent` holds those. Because the column is open-ended by design it has no foreign key.
- Section 2.5 says a partner quote's `status` can be `selected` or `rejected`. Nothing in the code ever sets either: a partner quote is "chosen" through `rfq.chosen_option_id` and the option's `partner_quote_ids`. The new `partner_quote.outcome` (won, lost, withdrawn, expired) is derived from that.
- Section 5 says `cancelled` and `expired` reasons are optional, "the code defaults `expired` to `no_response`". True for expired; a cancelled RFQ had no default, so `recordOutcome` now records 'other' when a person gives none.
- Section 6 says `ref_fx_rate` is written by nothing: confirmed, and its write grant is now revoked.
- The audit counted `rfq_party.country` and `partner_route.*_country` as list candidates; existing tests and the sanctions blocked-list check deliberately use codes such as ZZ there, so they were left without a key.

Status of the build list in section 11 (details and reasons in REVIEW-LATER.md, rows "1.4 data"): 1 done; 10 done; 3 done except the keys named there; 5 done (dictionary: 0058, export classes, generator, gate test); 2 done; 8 done (flags, not merges); 7 done (Owner export); 4 done for charge types (rules, on lines read from mail and typed; old rows by script), the unit vocabulary is `ref_unit`; 6 done except alias history; 9 done (dictionary says UTC or company day for every time column; IANA check on company_setting.timezone); 11 not built; 12 done for the RFQ link; 13 not built; 14 not built.

## 0. Headline findings

1. **Tenancy is sound.** Every company-owned table carries `tenant_id` with ENABLE and FORCE RLS (policy `tenant_id = app_current_tenant()`). The exceptions are listed in section 6 and are mostly intentional. Nothing is pooled by design. One caveat: `ref_fx_rate` is shared reference data, but `spot_app` holds INSERT and UPDATE on it. The code does not read it any more (it reads the per-company `fx_rate`). Revoke the write grant or drop the table.
2. **Outcomes exist but are not enforced.**
   - `rfq_outcome` has outcome (won, lost, expired, cancelled), `reason_code`, `how` and `recorded_by`. A CHECK forces a reason on `lost`.
   - Nothing ties `rfq.status` to a row in `rfq_outcome`, or to `closed_at`.
   - `cancelled` and `expired` reasons are optional. The code defaults `expired` to `no_response`.
   - `rfq.lost_reason` and `customer_quote.lost_reason` are free text with no CHECK. They duplicate `rfq_outcome.reason_code`.
   - Partner quotes have no won, lost or withdrawn outcome and no reason.
3. **Code lists are the weakest area.**
   - Ports are good (FK to `ref_unlocode`).
   - Currency has a list (`ref_currency`, 85 rows) but only `fx_rate` references it.
   - There is no table for countries, charge types or container types. Incoterm is a CHECK on `rfq` only.
   - There are three different unit vocabularies (partner quote `unit`, rate `basis`, tariff `basis`).
   - Equipment is jsonb with a free container type.
4. **Provenance is partial.**
   - Strong: `partner_quote` (read_by, entered_by, confidence, evidence sentences, image confirm), `rfq_confirmation`, `review_log`, `customer` name fields, `rfq_party`, `fx_rate`.
   - Weak: the `rfq` header fields (goods, weight, volume, incoterm, flags, dates) have no per-field "read by model, confirmed by person, typed" marker.
   - `*_by` columns mix `text` (`user:<id>`, `system:<x>`, or a bare name) and `uuid` FKs.
   - No row links to the model, version or prompt that produced it. `llm_usage` has task and model but no row or RFQ link.
5. **Time is mostly sound.**
   - All instants are `timestamptz`, which is UTC-safe.
   - Calendar `date` columns (`ready_date`, `needed_by`, `valid_until`, `etd`, `valid_from`, `valid_to`) carry no zone. They mean the company's local day under `company_setting.timezone`, which is a single mutable value with no history.
6. **Duplicate protection is thin.**
   - `customer.name_norm` has a non-unique index. Uniqueness is only an app-level check (a race), and a customer name check is also done in `customers.controller.ts`.
   - `customer_contact` has no uniqueness and no dedupe.
   - `freight_partner` has `UNIQUE (tenant_id, name_norm)`.
   - `company_port_alias` has `UNIQUE (tenant_id, alias_norm)`.
   - Nothing is flagged or mergeable for customers, contacts or partners.
7. **Mail text and model output are stored in a few known columns** (section 8). The two worth knowing about:
   - `partner_reply.body` holds up to 20,000 characters of partner mail.
   - `rfq_message.body` holds drafts and sent text, plus the footer snapshots.
   - Ledger and triage rows no longer write sender or subject. Migration 0038 purged the old values, and the current INSERTs write neither.

## 1. Existing code lists and identifiers

| List | Where | Identifiers | Enforced where |
|---|---|---|---|
| UN/LOCODE places | table `ref_unlocode` (loaded by `pnpm unlocode:import`; the committed seed `packages/kernel/src/reference-data/unlocode-seed.csv` has only 56 rows) | `code` (5 characters, regex `^[A-Z]{2}[A-Z2-9]{3}$`), `country`, `iata`, `functions`, `timezone` | FK from `rfq_lane`, `rfq.via_hub_locode`, `lane_review.stops_at_locode`, `partner_route`, `destination_tariff`, `rate_line`, `rate_surcharge`, `company_port_alias` |
| Port code twins | `SEA_CODE_ALIASES` in `kernel/src/ports/port-codes.ts` (for example CNSHA and CNSGH) | canonical code | TS only |
| Place aliases | `company_port_alias` (starter set in `starter-aliases.ts`) | `alias_norm` to `locode`, `source` (starter, confirmed, manual) | per company |
| Currencies | table `ref_currency` (85 rows: ISO 4217 code, name, `minor_units`) | `code` char(3) | FK only from `fx_rate` |
| Incoterms | CHECK on `rfq.incoterm` | EXW, FCA, FAS, FOB, CFR, CIF, CPT, CIP, DAP, DPU, DDP | `rfq` only. `quote_option.incoterm` is free text. |
| Modes | CHECK literal repeated in 7 tables | FCL, LCL, AIR, FTL, LTL | `rfq_lane`, `assignment_rule`, `partner_route`, `margin_rule`, `destination_tariff`, `rate_sheet`. No list table. |
| Container sizes | `CONTAINER_SIZES` in `rates/src/types.ts` | 20GP, 40GP, 40HC | TS list. CHECK only on `destination_tariff.equipment_key`. |
| Lost reasons | `LOST_REASON_CODES` in `outcome/src/reasons.ts` (with en and ar labels) | price, timing, competitor, no_response, customer_cancelled, cannot_serve, duplicate, other | CHECK on `rfq_outcome.reason_code` only |
| Outcomes | `OUTCOMES` in `outcome/src/reasons.ts` | won, lost, expired, cancelled | CHECK on `rfq_outcome.outcome` and `rfq.status` |
| Roles | CHECK on `app_user.role` and `auth_token.role` | owner, coordinator, manager, admin | |
| Rate units | `partner_quote.unit` | per_container, per_cbm, per_kg, per_truck, per_pallet, lump_sum | CHECK |
| Rate-line basis | `rate_line.basis` | per_container, per_cbm, per_kg, per_truck, per_pallet, per_shipment, per_awb | CHECK |
| Surcharge basis | `rate_surcharge.basis` | as rate lines, plus percent_of_freight | CHECK |
| Tariff basis | `destination_tariff.basis` | as rate lines, plus per_bl | CHECK |
| Sections and kinds | CHECKs on `rate_line`, `rate_surcharge`, `freight_partner`, `partner_route` and others | origin, freight, destination (`rate_line.section`); surcharge, border, fee (`rate_surcharge.kind`); agent, shipping_line, nvocc, airline, haulier, co_loader (`freight_partner.kind`) | CHECK |
| Mail intents and kinds | `inbound_ledger.intent` is free text. CHECK on `triage_item.kind`, `model_kind`, `label`. | | |
| Signals | CHECK on `rfq_signal.kind` | urgent, reminder, unhappy, calm | |
| Choices | `kernel/src/choices.ts` (ask-once, stored in `user_choice`) | key and value regex only | |

## 2. Table groups: codes, provenance, outcome, duplicates, tenancy

RLS in every table below means "tenant_id present with FORCE RLS", unless stated.

### 2.1 Company, settings, users, mailboxes

| Table | Code gaps | Provenance, time, unit gaps | Duplicates | Tenant |
|---|---|---|---|---|
| `company` | `country` char(2) with no country list | `created_at` is UTC | none | `tenant_id` is generated as the `id` column; RLS |
| `company_directory` | none | none | none | `tenant_id` only. No RLS, because it is the lookup directory used before the company is known. |
| `company_setting` (1 row per company) | `quote_currency` char(3) with no FK; `blocked_countries` char(2)[] with no list; `timezone` free text (no IANA check); `min_margin_pct` jsonb keyed by free keys; `approval_markup_policy` CHECK (Y) | `updated_by` is free text and the previous value is not kept (the audit log holds changes). `default_margin_pct` is nullable since 0050. Values carry units in their names (`_pct`, `_days`, `_hours`) but have no description. | n/a | RLS |
| `company_domain` | `domain` regex (Y) | `created_at` only; no `created_by` | `UNIQUE (tenant, domain)` | RLS |
| `company_holiday` | none | `note` free text; no who | PK (tenant, day) | RLS |
| `company_branding` | colour regex (Y) | `updated_at` only, no `updated_by` | n/a | RLS |
| `company_port_alias` | `locode` FK (Y); `source` CHECK (Y) | `confirmed_by` is free text (not a user FK); `confirmed_at` is overwritten, so there is no history. `alias_norm` is the only evidence of what was written (no source sentence or RFQ link). | `UNIQUE (tenant, alias_norm)`. Two spellings can point at one place, which is intended. Two different places cannot share an alias. | RLS |
| `app_user` (personal data) | `role` CHECK (Y); `language`, `status` CHECK (Y) | `created_by` text; `email_verified_at`; `manager_id` FK | `UNIQUE (email)` is global, so one email cannot belong to two companies. `handle` is unique per company among active users. | RLS |
| `auth_credential`, `auth_session`, `auth_token`, `auth_mfa_challenge`, `user_mfa`, `user_recovery_code`, `account_lockout`, `signin_fail`, `rate_hit`, `oauth_state_use` | security tables | holds hashes, IP and user agent. Not business data, so out of the export. | | RLS only on `user_mfa`, `user_recovery_code`, `account_lockout`. The others are pre-tenant (section 6). |
| `user_footer`, `user_choice`, `user_notice_seen`, `common_dismissal`, `possible_dismissal`, `rfq_user_view` | `user_choice.key` and `value` are regex-only (no code list at the DB; the list is `choices.ts`) | UI state; `answered_at` is UTC | PKs | RLS |
| `mailbox` | provider, kind, status, security, `mail_tier` CHECKs (Y); `status_reason` free text; `preset` free text | `connected_at`, `updated_at` UTC; `paused_by` text; secrets are ciphertext | unique address per company while connected | RLS; `mailbox_registry` has no RLS |
| `email_template` | `kind` and `language` CHECK (Y) | `updated_by` uuid | `UNIQUE (tenant, kind, language)` | RLS |
| `assignment_rule`, `margin_rule` | `mode` CHECK; countries char(2) with no list; `cargo_type` CHECK | `created_at` only; no `created_by` | none. Overlapping rules are ordered by `position`. | RLS |

### 2.2 Customers and contacts

| Table.column | Code | Provenance, time, unit | Duplicates | Tenant |
|---|---|---|---|---|
| `customer.name`, `name_norm` | | Strong: `name_source` (signature, request, domain, contact, person), `name_confirmed`, `name_confirmed_by`, `name_confirmed_at`. `name_norm` is only lowercase with single spaces. | `customer_name_idx` is NOT unique. The app checks `name_norm` before insert (`customers.controller.ts:73`, `customer-name.ts:51`, `rfqs.controller.ts:322`), so a race can create two. "ABC Trading", "ABC Trading LLC" and "ABC Trdg" all pass. No domain, email or tax-number match. No `merged_into`. No flag column. | RLS |
| `customer.country` | char(2), no list | no source | | |
| `customer.language` | CHECK (Y) | | | |
| `customer.account_owner_id` | FK | no who or when | | |
| `customer.terms_kind`, `terms_days` | CHECK (Y) | no who or when set | | |
| `customer.credit_limit`, `credit_currency`, `credit_note`, `credit_review_on` | currency char(3) with no FK; a CHECK forces a currency with a limit (NOT VALID) | no who or when set; amount and currency are paired (good) | | |
| `customer.created_by` | text actor | | | |
| `customer_contact.name`, `email`, `phone` (personal data) | email is lowercased by CHECK; phone free text and not normalised to E.164 | no `created_by` or `source` (who typed it, or from which mail) | No uniqueness on (customer, email). The same email can sit on two customers or twice on one. Only an index on (tenant, email). No flag, no merge. | RLS |

### 2.3 RFQ header and lanes

| Table.column | Code | Provenance, time, unit | Duplicates | Tenant |
|---|---|---|---|---|
| `rfq.reference` | regex (Y) | `rfq_counter` per year | unique per company | RLS |
| `rfq.goods` | free text, no commodity code (no HS code column) | model or person unknown | | |
| `rfq.weight_kg`, `volume_cbm` | unit in the name (good) | per-field source unknown. Partly covered by `rfq_confirmation` and `review_log` (what a person confirmed) and `image_read_fields` jsonb. | | |
| `rfq.pieces` jsonb | free shape; dimension and weight units are not named at column level | | | |
| `rfq.incoterm` | CHECK 11 (Y) | | | |
| `rfq.customer_role`, `customer_role_set_by` | CHECK; the setter is text (`default` or `user:<id>`) (good) | | | |
| `rfq.ready_date`, `needed_by` | `date`, no zone (local day of the company) | | | |
| `rfq.transshipment_pref`, `via_hub_locode` | CHECK; FK (Y) | | | |
| `rfq.stage`, `status` | CHECK (Y) | | | |
| `rfq.lost_reason` | free text, no CHECK. The code writes a reason code here, so it duplicates `rfq_outcome.reason_code`. | | | |
| `rfq.assignee_id`, `assigned_how`, `assigned_note`, `assigned_at`, `passed_from_id` | CHECK (Y) | strong | | |
| `rfq.created_by_id`, `forwarded_by_id`, `requested_by_id`, `requested_by_email`, `requested_by_name`, `forwarded_by_email` (personal data) | | partial; names and addresses are typed or read | | |
| `rfq.source`, `source_mailbox_id`, `source_ledger_id`, `thread_message_id`, `thread_subject` | `source` CHECK (Y) | the channel is recorded; `thread_subject` is mail text | `rfq_thread_idx` is not unique | |
| `rfq.customer_email`, `customer_email_source`, `customer_email_confirmed_at/by`, `mentioned_emails`, `customer_name_read`, `customer_ref`, `unverified_sender` | `customer_email_source` CHECK 7 (Y); trigger clears confirmation when the email changes (good) | strong for the email | `rfq_dup_idx` (customer_email, created_at) | |
| `rfq.flags`, `assumptions`, `open_questions` (jsonb, items hold a `text` of at most 300) | no code on each item | model output. Which model, which version and which prompt are not recorded. | | |
| `rfq.image_read_fields`, `image_confirmed_by/at` | jsonb | strong | | |
| `rfq.coverage_confirmed`, `chosen_ack` | jsonb | | | |
| `rfq.possible_duplicate_of`, `held_reason`, `hold_released_at/by`, `hold_release_note` | `held_reason` free text, so the duplicate hold has no code | | The one duplicate flag that exists for RFQs | |
| `rfq.pause_reason`, `paused_by/at` | free text | | | |
| `rfq.margin_pct`, `margin_set_by/at` | | good | | |
| `rfq.rfq_deadline`, `sourcing_started_at`, `compared_at`, `won_at`, `lost_at`, `closed_at` | | `timestamptz` (good). `closed_at` is nullable (the archive uses `coalesce(closed_at, updated_at)`). | | |
| `rfq.selected_quote_id`, `chosen_option_id` | | | | |
| `rfq_lane.mode` | CHECK; nullable since 0004 ("unknown mode") | | | |
| `rfq_lane.origin_locode`, `dest_locode` | FK (Y). Null until a person confirms. | who confirmed is not recorded on the lane (only `added_by` text); the alias table holds the confirmation | | |
| `rfq_lane.origin_text`, `dest_text` | what was written (kept; good for training) | | | |
| `rfq_lane.equipment` jsonb | keys: `container_type` (free text, 20GP, 40GP, 40HC in the TS list but not enforced), `count`, `truck_type` (free), `cbm`, `kg`, `pieces`, `chargeable_kg`, `pallets`, `trucks`. Keys are normalised to snake case at read. No ISO 6346 type codes (no 20RF, 40RF, 40OT). | | | |
| `lane_review` | `kind`, `state`, `answer`, `basis` CHECK (Y) | `evidence_text` is the partner's or customer's sentence (at most 300 characters); `answered_by` text | | RLS |
| `rfq_party` (personal data) | `role` CHECK; `country` regex; `source` CHECK (mail, person) | `read_by` text; `created_by`, `updated_by` | `UNIQUE (rfq_id, role)` | RLS |
| `rfq_confirmation` | `field` regex (dependency map in `kernel/src/confirmations.ts`); `basis` CHECK (Y) | strong: `by_user`, `at`, `text_hash`, `text_shown` (at most 300 characters), `evidence`, `source_id`, `ended_*` | | RLS |
| `review_log` (append-only) | `kind` and `field` regex; `via`, `basis` CHECK | strong: `user_id`, `system_answer` and `person_answer` jsonb (at most 1,200 bytes), `agreed`, `seen`, `evidence`. This is the best existing source for a model-versus-person dataset. | | RLS |
| `rfq_signal` | `kind` CHECK | `sentence` (at most 300 characters) is mail text; `mail_ref` is a hash or ID | `UNIQUE (rfq, mail_ref, kind)` | RLS |
| `rfq_counter` | | | | RLS |

### 2.4 Mail, inbox and messages

| Table | Code | Provenance, time | Duplicates | Tenant |
|---|---|---|---|---|
| `inbound_ledger` | `outcome` CHECK (received, handled, rfq, person, noise); `intent` free text (should be a list: new_enquiry, partner_reply, customer_answer, change, cancellation); `reason` free sentence (at most 400 characters) | `from_addr` and `subject` columns still exist but current INSERTs do not write them. `message_key` is a sha256. No model or version recorded for `intent`. | `UNIQUE (tenant, mailbox, message_key)`. The same mail arriving in two mailboxes (common and personal) gives two rows. | RLS |
| `triage_item` | `kind`, `state`, `label`, `model_kind` CHECK (Y). `signs` text[] is free. `reason` is a sentence. | `from_addr`, `from_name`, `subject` were purged in 0038 and are not written now. `resolved_by` text. `model_kind` is model output with no confidence or model. | | RLS |
| `rfq_mail_link` | `kind`, `role` CHECK | hashes only | `UNIQUE (tenant, kind, key_hash)` | RLS |
| `rfq_mail_ref` | `role`, `direction` CHECK | provider and message IDs (a pointer back to the mail, no text) | partial uniques | RLS |
| `rfq_message` | `kind` CHECK (10 kinds after 0042), `status`, `recipient_basis`, `language` CHECK (Y) | `created_by` text; `approved_by` uuid; `sent_at` UTC; `error` free text; `to_addrs`, `cc_addrs` (personal data); `body`, `subject` (mail text); `footer_*` snapshots; `content_hash` | partial unique per (rfq, partner) for open partner requests | RLS |
| `aqeel_polish` | | `typed_body` and `polished_body` (model output) | | RLS |
| `partner_reply` | `source` (mail, pasted), `outcome` (quote, options, declined, question, nothing) CHECK (Y) | `read_by` text; `from_addr`, `subject`, `body` (up to 20,000 characters of mail text); `received_at` UTC. The decline reason is read by the model (`PartnerDecline.reason`) but has no column of its own. | `UNIQUE (rfq, partner, mail_hash)` | RLS |
| `partner_reply_file` | `status`, `read_status` CHECK (Y); `scan` free text | `filename`, `sha256`, `object_key`; files are in the object store | | RLS |

### 2.5 Partners, quotes, rates

| Table.column | Code | Provenance, time, unit | Duplicates | Tenant |
|---|---|---|---|---|
| `freight_partner.name`, `name_norm` (company name) | `kind` CHECK (Y); `country` char(2) with no list | `created_by` text | `UNIQUE (tenant, name_norm)` (Y). But "DHL" and "DHL Global Forwarding" are two partners. | RLS |
| `freight_partner.emails` text[], `contact_name` (personal data), `notes` free | | no provenance per address | The same address can appear on two partners (no check). No flag, no merge. | |
| `freight_partner.language`, `active` | CHECK (Y) | | | |
| `partner_route` | mode CHECK; `origin_country`, `destination_country` char(2) with no list; locodes FK (Y) | `created_at` only. It is unknown whether a route was typed or learned from a quote. | unique index with coalesce | RLS |
| `partner_quote.currency` | char(3), no FK or list | | | |
| `partner_quote.unit_amount`, `unit` | `unit` CHECK 6 (Y) | currency and unit sit beside the amount (good). `unit_said` is the partner's own word (kept; good). | | |
| `partner_quote.total_amount` | | for this shipment; the currency is implied by `currency` | | |
| `partner_quote.transit_days`, `etd`, `valid_until` | | `date`, no zone | | |
| `partner_quote.carrier`, `via_port`, `notes` | `carrier` free text with no carrier list (no SCAC or IATA code); `via_port` free text and not a locode | | | |
| `partner_quote.routing` | CHECK (direct, via_hub) | | | |
| `partner_quote.coverage`, `covers` jsonb | `from` and `to` values (port, airport, door) are a TS type only | | | |
| `partner_quote.charges` jsonb | each charge: `section` (freight, origin, destination, other), `label` (free), `currency`, `amount`, `basis` (free string, not the CHECKed rate basis), `said`, `evidence`, `qty`. There is no charge-type code (THC, BAF, DOC fee, and so on). | the evidence sentence is kept | | |
| `partner_quote.charge_notes`, `warnings` jsonb | free text | | | |
| `partner_quote.status` | received, selected, rejected, superseded (CHECK) | no `won`, `lost`, `withdrawn` or `expired` state; no reason for being rejected | | |
| `partner_quote.source` | read, hand, sheet (CHECK) | | | |
| `partner_quote.confidence` | certain, likely, unsure (CHECK) | | | |
| `partner_quote.read_by`, `entered_by`, `evidence`, `read_from_image`, `image_confirmed_by/at`, `image_files` | `read_by` is text with no CHECK (rules, model, rules+model are the TS values) | strong. A source mail link exists via `reply_id`. No model name or version. | | |
| `partner_quote.sheet_*`, `lane_id`, `lane_ids`, `needs_lane` | | | no unique key, so the same quote can be stored twice | |
| `quote_option` | `status`, `routing` CHECK (Y); `currency` char(3) with no FK; `incoterm` free text; `ineligible_reason` and `not_suggested_reason` free text, while `incomplete_reasons` jsonb already uses `{code, component, text}` (so the codes exist and are not shared) | `built_at` UTC; computed, no person | | RLS |
| `margin_rule`, `customer_quote`, `fx_rate`, `rate_sheet`, `rate_line`, `rate_surcharge`, `destination_tariff` | see 2.6 | | | |
| `rate_sheet` | `mode`, `status` CHECK; `currency` char(3) with no FK | `created_by` text; `valid_from`/`valid_to` are dates | `UNIQUE (tenant, name, version)` | RLS |
| `rate_line` | locodes FK (Y); `equipment_key` free (at most 40 characters); `basis` CHECK 7; `section` CHECK | amount and basis are paired. Currency is on the sheet (implicit). `min_charge` has no unit stated. `label`, `carrier`, `scope`, `note` are free text. | `UNIQUE (sheet, line_no)` only. Two lines for the same lane and equipment are allowed. | RLS |
| `rate_surcharge` | `kind`, `section`, `applies_to`, `basis` CHECK; `label` free (no charge-type code); `from_country`/`to_country` char(2) with no list | `currency` is null only for percent_of_freight (CHECKed) | | RLS |
| `destination_tariff` | locode FK; mode CHECK; `equipment_key` CHECK (3 values); `basis` CHECK 8 (includes per_bl, not per_awb in the other lists); `label` free text; `section` fixed to destination | `created_by` text; `valid_from`/`valid_to`; currency beside amount (good) | unique on (locode, mode, equipment, label, valid_from) | RLS |
| `fx_rate` | `base`/`quote` FK to `ref_currency` (Y) | `entered_by` uuid, `entered_at` UTC, `as_of` date, `source_note` free text. No direction note (it is base to quote). | multiple entries per day by design | RLS |

### 2.6 Customer quotes, answers, outcomes

| Table | Code | Provenance, time, outcome | Duplicates | Tenant |
|---|---|---|---|---|
| `customer_quote` | `currency` char(3), no FK; `status` CHECK 7 (draft, sent, accepted, rejected, expired, superseded, withdrawn); `language` CHECK; `terms` jsonb CHECK on kind | `margin_confirmed_by` and `_at` (good); `created_by` uuid; `sent_at`; `valid_until` is a date; `lost_reason` is free text with no CHECK, and is set to the RFQ's lost reason only when the RFQ is lost. A quote rejected inside an RFQ that is won to another version has no reason. Cost, margin and sell amount are in one currency (good). | `UNIQUE (rfq, version)`; one live (draft or sent) per RFQ | RLS |
| `customer_answer` | `intent` CHECK (accept, reject, question, conditional, counter, change, cancel, other); `read_by` CHECK (rules, model, rules+model) | `handled_by` text, `handled_at`. The text of the answer is not kept. A counter or conditional answer holds no structured counter figure. | | RLS |
| `amendment_proposal` | `kind`, `status` CHECK; `changes` jsonb | `decided_by` text | | RLS |
| `rfq_outcome` | `outcome` and `reason_code` CHECK; `how` CHECK (mail, hand, system) | `recorded_by` text actor; `recorded_at`; `reopened_at`, `reopened_by` (history is kept as a row). Lost requires a reason. Cancelled and expired do not. Not captured: who the competitor was, the winning price, the final booked value, and the actual cost. | none | RLS |
| `approval_request` | `kind`, `status` CHECK; `decision_reason` at most 500 characters | strong: `requested_by`, `decided_by`, `decided_at`; `snapshot` jsonb | one pending per subject | RLS |
| `sanction_list`, `sanction_entry`, `sanction_screening`, `sanction_hit` | `format`, `type`, `result`, `status` CHECK; `party_role` free; `sanction_entry.country` free text | `imported_by` text; `decided_by` uuid; `note` | no unique on `sanction_entry (list, ref)` | RLS |

### 2.7 Audit, timeline, alerts, model use, Aqeel

| Table | Code | Provenance, time | Duplicates | Tenant |
|---|---|---|---|---|
| `timeline_event` (append-only) | `kind` free text (no list); `actor` text `user:<id>` or `system:<x>` | `at` is `clock_timestamp()` UTC; `data` jsonb | | RLS |
| `audit_entry`, `audit_chain`, `audit_chain_head` (append-only, hash-chained) | `action`, `entity` free text | strong. The hash is computed on UTC time. | | RLS |
| `alert` | `kind` free text; `text` is a reference plus a short line | | | RLS |
| `llm_usage` | `task` and `model` free text; `status` CHECK; currency char(3) | `at`, `cost`, `currency` (paired); `user_id`. No `rfq_id` or row link, so a model call cannot be tied to the field it produced. | | RLS; `tenant_id` is nullable, so rows with a null company are invisible to every tenant and drop out of any per-company export |
| `aqeel_conversation`, `aqeel_message`, `aqeel_question_log`, `aqeel_card` | `channel`, `role`, `action`, `state` CHECK; `result_code` free | `aqeel_message.text` (at most 4,000 characters) is user and model text; `refs` jsonb holds our IDs; `tainted` flag | | RLS |
| `ref_unlocode`, `ref_currency`, `ref_fx_rate`, `ref_dataset` | the reference lists | `ref_unlocode.source` (seed or import) and `ref_dataset.version` and `loaded_at` | | none. Shared reference data (see section 6). |

## 3. Free text that should be a code (consolidated)

| What | Today | Target |
|---|---|---|
| Ports and places | FK to `ref_unlocode` on lanes, routes, rate lines and tariffs. Free text on `partner_quote.via_port`, `rate_line.via_port`, `quote_option.via_port`, and `rfq_lane.*_text` (kept on purpose). | `via_port` becomes a locode column |
| Countries | char(2) in about 12 tables with no list | `ref_country` and FK |
| Currencies | list exists, FK on `fx_rate` only | FK (or CHECK) on `partner_quote`, `quote_option`, `customer_quote`, `rate_sheet`, `rate_surcharge`, `destination_tariff`, `customer.credit_currency`, `company_setting.quote_currency`, `llm_usage` |
| Incoterms | CHECK on `rfq` only | `ref_incoterm` and FK; also `quote_option.incoterm` |
| Charge types | none | `ref_charge_type` (code, section, label), used by `charges` jsonb, `rate_surcharge.label`, `rate_line.label`, `destination_tariff.label`. The partner's own `said` text stays beside it. |
| Charge basis and unit | three vocabularies | one `ref_unit` list (per_container, per_cbm, per_kg, per_truck, per_pallet, per_shipment, per_awb, per_bl, percent_of_freight, lump_sum). Map `lump_sum` and `per_shipment`. |
| Equipment | `container_type` and `truck_type` free; `equipment_key` mixed | `ref_equipment` (ISO 6346 size-type code, label, mode). Today 20GP, 40GP, 40HC only. |
| Modes | CHECK literal in 7 tables | one `ref_mode` table, or keep the CHECK but generate it from one list |
| Lost, cancelled and expired reasons | code list in TS and a CHECK on `rfq_outcome` only | `ref_outcome_reason` and FK; cover `rfq.lost_reason`, `customer_quote.lost_reason`, `rfq.pause_reason`, `held_reason`, `approval_request.cancelled_why` |
| Partner quote reject reasons | none | new list (price, transit, validity, coverage, other) |
| Mail intents | free text `inbound_ledger.intent` | CHECK list |
| Roles | CHECK (Y) | none needed |
| Statuses | CHECK nearly everywhere (Y) | none needed |
| Timeline, audit and alert kinds | free text | registered list (the data dictionary can carry it) |
| Carriers | free text | optional: SCAC or IATA code column (L, later) |
| Commodity | free text `rfq.goods` | optional HS code column (later) |

## 4. Provenance gaps (who or what set it, source sentence, time and units)

| Gap | Where | Fix |
|---|---|---|
| No per-field "read by model, confirmed by person, typed" on the RFQ header | `rfq` goods, weight, volume, pieces, incoterm, dates, dangerous goods, reefer | `rfq_field_source` table (rfq_id, field, how, by_user, at, evidence_sentence, model_task) or use the existing `rfq_confirmation` and `review_log` for the "confirmed" half and add a "how read" half |
| Actor columns have mixed types | `text` in `created_by`, `confirmed_by`, `decided_by`, `read_by`, `recorded_by`, `imported_by`, and `uuid` FK in others | one convention: `actor text` as `user:<id>` or `system:<x>` (already used in `timeline_event`), or two columns (`by_user`, `by_system`). Document it in the dictionary. |
| No model or version on any read | `partner_quote.read_by` only says rules or model. `llm_usage` has `model` but no row link. | add `llm_usage_id` (or `model`, `prompt_version`) on `partner_quote`, `partner_reply`, `customer_answer`, `triage_item`, `inbound_ledger`, `rfq_signal` |
| `company_port_alias` | `confirmed_by` text; `confirmed_at` overwritten; no source sentence or RFQ | add `confirmed_by_user`, `rfq_id`, keep history in an alias log |
| `customer_contact`, `freight_partner`, `partner_route`, `customer.country`, `terms_*`, `credit_*`, `account_owner_id` | no `created_by`, `source`, or when set | add `source` (typed, mail, import) and `created_by`, `updated_by`, `updated_at` |
| Source mail link | `partner_quote.reply_id` to `partner_reply`; RFQ to `rfq_mail_ref`, `rfq_mail_link`, `source_ledger_id` | adequate. A row-to-mail pointer should be an export column (id only), never the text. |
| Source sentences | kept at most 300 characters in `evidence`, `evidence_text`, `text_shown`, `sentence`, `flags[].text`. Not kept for RFQ fields. | acceptable. Mark them as mail text in the dictionary (see section 8). |
| Calendar dates have no zone | `ready_date`, `needed_by`, `etd`, `valid_until`, `valid_from`, `valid_to`, `as_of`, `list_date`, `credit_review_on` | state "company local date, `company_setting.timezone`" in the dictionary. Add `timezone_effective` history, or snapshot the zone onto `rfq` at creation. |
| `company_setting.timezone` has no IANA check; `ref_unlocode.timezone` is text | | CHECK against `pg_timezone_names` or a list |
| `rate_line.min_charge`, `rate_line.amount` | currency only on the sheet (implicit) | name the currency in the export (join to `rate_sheet`) |
| `customer_quote.lost_reason`, `rfq.lost_reason` | free text duplicate of `rfq_outcome.reason_code` | drop or derive; FK to the code list |
| `partner_quote.total_amount` | currency implicit | the dictionary says "in `currency`" |
| `fx_rate` | no explicit "1 base = rate quote" statement | dictionary |
| `llm_usage` | no RFQ link; nullable `tenant_id` | add nullable `rfq_id`; decide on null-tenant rows |
| `partner_quote.read_by`, `customer_answer.read_by` | free text vs CHECK | CHECK on `partner_quote.read_by` |

## 5. Outcome and reason gaps

| Entity | Has today | Missing | Fix |
|---|---|---|---|
| RFQ | `rfq.status` (open, paused, won, lost, expired, cancelled) plus `rfq_outcome` row (outcome, reason_code, reason_note, how, recorded_by, reopened_*). `lost` requires a reason code. | A won, lost, expired or cancelled RFQ is not forced to have an `rfq_outcome` row or `closed_at`. `cancelled` and `expired` can have no `reason_code`. `rfq.lost_reason` is free text. | CHECK or trigger: closed status implies `closed_at` and an `rfq_outcome` row, and `reason_code` is not null for lost, cancelled, expired. Backfill existing rows. Drop `rfq.lost_reason` (or CHECK it to the code list). |
| RFQ never quoted | `cannot_serve`, `duplicate`, `customer_cancelled` codes | no separate "no quote" reason | add codes `no_rate_found`, `out_of_scope`, `sanctions_blocked` as needed |
| Customer quote | `status` (accepted, rejected, expired, withdrawn, superseded). `lost_reason` text set only when the RFQ is lost. | a code for why a quote was declined, expired or withdrawn; counter figure in `customer_answer` | `outcome_reason` code on `customer_quote`; optional `counter_amount`, `counter_currency` on `customer_answer` |
| Partner quote | `status` (received, selected, rejected, superseded) | no `won`, `lost`, `withdrawn`, `expired`; no reason | new `outcome` and `reason_code` columns (won when selected and the RFQ is won; lost when not chosen or RFQ lost; withdrawn when the partner pulls it; expired when `valid_until` passes) |
| Partner reply | `outcome` (quote, options, declined, question, nothing) | decline reason as a code | `decline_reason` code |
| Quote option | `ineligible_reason`, `not_suggested_reason` free text; `incomplete_reasons` jsonb has codes | one code list | use the codes from `incomplete_reasons` |
| Chosen option | `rfq.chosen_option_id`, `chosen_ack` jsonb | why the suggested option was not taken | `chosen_reason` code |
| Win data | `won_at`, `rfq_outcome` | final booked sell amount, actual cost, competitor, winning price | optional columns on `rfq_outcome` (not asked of a person today) |
| Pause and hold | `pause_reason`, `held_reason` free text | code | code list |
| Mail | `inbound_ledger.outcome` (received, handled, rfq, person, noise) with `reason` text; CHECK forces a reason when finished | `reason` is a sentence, not a code | add `reason_code` |

## 6. Tenant scoping

All business tables carry `tenant_id` with ENABLE and FORCE RLS. Tables without RLS:

| Table | Carries tenant_id | Why no RLS | Risk or action |
|---|---|---|---|
| `ref_unlocode`, `ref_currency`, `ref_dataset` | no | shared reference, read-only to the app | none (public data). |
| `ref_fx_rate` | no | shared, but `spot_app` has INSERT and UPDATE | revoke the write grant or drop it. The code reads the per-company `fx_rate`. |
| `company_directory` | yes | lookup used before the company is known | holds company IDs only |
| `mailbox_registry` | yes | looks up a mailbox by ID before the company is known | IDs only |
| `auth_credential`, `auth_session`, `auth_token`, `auth_mfa_challenge` | yes | looked up before the company is known (sign-in, invite) | hold hashes, email, IP. Out of the export. |
| `signin_fail`, `rate_hit`, `oauth_state_use` | no | throttle and nonce tables | no business data |
| `llm_usage` | yes, nullable | RLS applies, so a null-tenant row is invisible to everyone | decide whether null-tenant rows are allowed |

Tables where `tenant_id` is derived: `company.tenant_id` is a generated column equal to `id`. Child tables use composite (tenant_id, id) FKs, so a company cannot point at another company's rows. The migration audit (`docs/records/MIGRATIONS-RLS-AUDIT.md`) notes that two backfills (0022, 0031) would do nothing on a populated database because they run with no tenant set.

## 7. Duplicates: what can arise and what exists

| Entity | Can duplicate how | Exists today | Missing |
|---|---|---|---|
| Customer | near-identical names (suffix, abbreviation, spelling); the same company created from two mails; race on insert | `name_norm` (lowercase, single spaces) checked in app code; `name_confirmed` and `name_source`; `customer_pick_needed` on the RFQ | unique index on `(tenant_id, name_norm)`; a stronger key (domain, tax number); `possible_duplicate_of` or a duplicates view with a similarity score; a merge (`merged_into_id`) |
| Contact | same email on the same or different customers | email lowercase CHECK; index on `(tenant, email)` | partial unique `(tenant, customer, email)`; flag when an email is on two customers; phone normalisation |
| Partner | similar names; the same address on two partners | `UNIQUE (tenant, name_norm)`; import path in `partners.ts:188` merges emails on an existing name | check on shared addresses; flag; merge |
| Place alias | two spellings of one place; one alias pointing at two places | `UNIQUE (tenant, alias_norm)`; `source` | alias history; a report of aliases with one locode |
| Place (lane text) | the same place written many ways | resolver and `company_port_alias` | none beyond locode confirmation |
| RFQ | the same enquiry re-sent or forwarded | `possible_duplicate_of`, `held_reason`, `hold_released_*` (needs a person to release); `rfq_dup_idx` (customer_email, created_at); `rfq_mail_link` unique keys; ledger `message_key` | the duplicate rule is rule-based on email and time (see `intake/src/service/rfq.ts` and `readiness.ts`); no similarity score or flag on the dataset; `duplicate` is both a lost reason and a hold, which should be linked |
| Customer quote | a re-send | `UNIQUE (rfq, version)`; one live quote per RFQ | none |
| Partner quote | the same reply read twice; the same price from two replies | `partner_reply` unique on `mail_hash`; `superseded` status | no unique on `partner_quote` per (reply, lane, option) |
| Rate line | two lines for one lane and equipment | `UNIQUE (sheet, line_no)` | unique or warning on (sheet, origin, dest, equipment, basis, break) |
| Sanction entry | the same entry twice | `entry_hash` | unique `(list, ref)` |

## 8. Personal data and mail text

### 8.1 Tables with personal data (names, emails, phones)

| Table | Columns | Export without mail text? |
|---|---|---|
| `app_user` | email, display_name, handle, signature | yes. Export the user ID, role and a pseudonymous label. Names and emails only if the Owner asks. |
| `customer_contact` | name, email, phone | yes (no mail text). Export with a flag. |
| `customer` | company name (a business, not a person); `credit_note` free text | name yes; `credit_note` may hold a person's words, so exclude it |
| `freight_partner` | `emails`, `contact_name`, `notes` | yes, except `notes` |
| `rfq` | `customer_email`, `requested_by_email`, `requested_by_name`, `forwarded_by_email`, `mentioned_emails`, `customer_name_read` | yes (columns only). Exclude `thread_subject`. |
| `rfq_party` | name, address_text | yes |
| `rfq_message` | `to_addrs`, `cc_addrs` | addresses yes; body no |
| `partner_reply` | `from_addr` | address yes; body and subject no |
| `user_footer`, `company_branding.contact_line`, `app_user.signature` | names and phones in signature text | exclude (free text) |
| `auth_session` | IP, user agent | exclude (not business data) |
| `sanction_entry` | names, dob, id_numbers | exclude (third-party list data) |
| `aqeel_message` | user words | exclude |

### 8.2 Columns holding mail text or model output (must NOT be in the export)

| Column | Kind |
|---|---|
| `partner_reply.body`, `subject`, `from_addr` | mail text |
| `rfq_message.body`, `subject`, `footer_text`, `footer_html`, `error` | drafts and sent mail text (some model-polished) |
| `aqeel_polish.typed_body`, `polished_body` | person and model text |
| `aqeel_message.text` | person and model text |
| `rfq.thread_subject`, `goods` (typed from mail), `flags`, `assumptions`, `open_questions`, `image_read_fields` (at most 300-character mail sentences), `customer_name_read`, `lanes_note` | mail sentences or model output |
| `rfq_lane.origin_text`, `dest_text` | words from the mail. Keep in the export only if the Owner agrees, since they are useful for the alias dataset. |
| `partner_quote.evidence`, `notes`, `charges[].evidence`, `charges[].said`, `charge_notes`, `warnings`, `unit_said`, `image_files` | the partner's sentences and model output |
| `lane_review.evidence_text`, `rfq_confirmation.text_shown`, `evidence`, `review_log.evidence`, `system_answer`, `person_answer`, `rfq_signal.sentence` | mail sentences (at most 300 characters) |
| `triage_item.reason`, `signs`, `inbound_ledger.reason` | generic sentences. Not mail text since 0038. |
| `customer_answer` | no text kept (intent only) |
| `timeline_event.data`, `audit_entry.data`, `alert.text`, `approval_request.snapshot` | jsonb; may carry names or words; export whitelisted keys only, or exclude |
| `quote_option.warnings`, `incomplete_reasons[].text` | generated text |
| `sanction_hit.note`, `rfq_outcome.reason_note`, `amendment_proposal.note`, `approval_request.decision_reason` | typed notes; the Owner can export them with a choice flag, default off |

## 9. Data dictionary: where descriptions should live

There is no description today. Recommended: one source of truth, **`COMMENT ON TABLE` and `COMMENT ON COLUMN` in a migration** (so Postgres holds them and `pg_description` can be read with one query), plus an optional `packages/db/dictionary/*.yml` carrying only what Postgres does not (export class, personal-data flag, mail-text flag, code list name, unit, zone).

- The dictionary is generated by joining `information_schema.columns`, `pg_description` and the YAML.
- A test fails when a company column has no description (like the existing migration tests).
- Migrations are never edited after applying (checksums), so the comments go into new migrations (for example 0052), not into 0001.
- Export classes to carry per column: `export` (as is), `export_pseudonym`, `export_opt_in`, `never` (mail text, model output, secrets).

## 10. Owner's dataset export (proposal)

- One ZIP per company, built under that company's `tenant_id` only (the RLS session), by the Owner, with an audit entry (who, when, which classes).
- Format: one CSV (UTF-8) or Parquet per table, plus `dictionary.csv` and a `manifest.json` (schema version, row counts, hashes, export time in UTC, time zone, code list versions). `packages/outcome/src/csv.ts` already has the Excel-safe CSV writer.
- Dates: instants as ISO 8601 UTC; calendar dates as `YYYY-MM-DD` with the company time zone in the manifest.
- Tables and columns to include (IDs, codes, numbers, timestamps, status and actor class only):

| Group | Tables | Notes |
|---|---|---|
| Core | `rfq`, `rfq_lane`, `rfq_party` (no address), `rfq_outcome`, `customer_quote` (not `pdf_key`), `customer_answer`, `quote_option` (not `warnings` text), `partner_quote` (not evidence, notes, warnings, image files), `partner_reply` (id, partner, outcome, times; no body, subject, from address), `lane_review`, `rfq_signal` (kind and time, no sentence), `rfq_confirmation` (field, basis, state, times; no text) | the training spine |
| Parties | `customer`, `customer_contact` (opt-in for name, email, phone), `freight_partner` (opt-in for emails), `partner_route`, `company_port_alias` | |
| Prices | `rate_sheet`, `rate_line`, `rate_surcharge`, `destination_tariff`, `fx_rate`, `margin_rule` | |
| Behaviour | `review_log` (ids and codes; `system_answer` and `person_answer` only for coded fields), `timeline_event` (kind, actor class, time; no `data`), `llm_usage` (aggregated) | |
| Reference | the code lists in use, copied with their version | |
| Excluded | every column in 8.2, secrets, sessions, auth, mail IDs and hashes (or keep `rfq_mail_ref` ids only if the Owner wants a pointer) | |

Role check: the Owner sees no RFQ on screens (DECISIONS role definition), so the export is a separate Owner-only endpoint, audited, and rate-limited.

## 11. BUILD LIST (prioritised)

Sizes: S is at most half a day, M is 1 to 2 days, L is 3 or more days. Migrations are new files (0052 onward); applied migrations are never edited.

| # | Item | Why | Size |
|---|---|---|---|
| 1 | **Outcome and reason on every RFQ.** CHECK or trigger: a closed status implies `closed_at` and an `rfq_outcome` row; `reason_code` required for lost, cancelled and expired. Backfill. FK `rfq_outcome.reason_code` to a `ref_outcome_reason` table. Drop or CHECK `rfq.lost_reason` and `customer_quote.lost_reason`. Add `outcome_reason` to `customer_quote`. | decision 47 core; the outcome label is the training target | M |
| 2 | **Partner quote outcome.** Add `outcome` (won, lost, withdrawn, expired) and `reason_code` to `partner_quote`, set when the RFQ closes or the partner withdraws. Add `decline_reason` code on `partner_reply`. | closes the gap in section 5 | M |
| 3 | **Code lists as tables with FKs.** `ref_country`, `ref_incoterm`, `ref_mode`, `ref_unit` (one vocabulary), `ref_charge_type`, `ref_equipment`, `ref_outcome_reason`, `ref_mail_intent`. FK or CHECK `currency` on 9 tables. `via_port` to a locode. | structured, joinable data | L |
| 4 | **Charge types and units.** Map `partner_quote.charges[].label` and `basis` to `ref_charge_type` and `ref_unit`, keeping `said`. Unify `lump_sum` and `per_shipment`, `per_bl` and `per_awb`. | the most valuable pricing signal | L |
| 5 | **Data dictionary.** `COMMENT ON` every table and column (migration), export-class YAML, generator script, a test that fails on a missing description. | requested; the export needs it | L (about 330 columns; most are one line) |
| 6 | **Provenance columns.** `rfq_field_source` (how read, by whom, when, evidence); `model` and `prompt_version` (or `llm_usage_id`) on read rows; one actor convention; `created_by`, `source` on `customer_contact`, `freight_partner`, `partner_route`; alias history. | who or what set the value | L |
| 7 | **Owner dataset export.** Owner-only endpoint, ZIP with per-table CSV, `dictionary.csv`, `manifest.json`; whitelist of columns (section 10); audit entry; test that no 8.2 column appears and no other company's row appears. | decision 47 deliverable | L |
| 8 | **Duplicate flags for customers and partners.** Unique index on `customer (tenant_id, name_norm)`; unique `(tenant, customer, email)` on contacts; a duplicates view or table (similarity on name, shared domain or email); `merged_into_id`; flag shared partner addresses; flag in the export. | section 7 | M |
| 9 | **UTC and zone clarity.** Dictionary notes for every `date` column; CHECK on `company_setting.timezone`; snapshot the zone onto `rfq` at creation. | section 4 | S |
| 10 | **`ref_fx_rate`.** Revoke INSERT and UPDATE from `spot_app`, or drop the table. | "nothing pooled" | S |
| 11 | **`inbound_ledger.reason_code`, `triage_item.signs` list, `intent` CHECK.** | | S |
| 12 | **`llm_usage` link to RFQ and row; decide on null-tenant rows.** | | S |
| 13 | **Unique keys for dedupe on `partner_quote`, `rate_line`, `sanction_entry`.** | | S |
| 14 | **Optional later:** HS code, carrier code (SCAC or IATA), competitor and winning price on `rfq_outcome`, counter figure on `customer_answer`, `chosen_reason`. | richer AI use | M |

Suggested order for the round: 1, 10, 3, 5 (descriptions first), 2, 8, 7, then 4, 6, 9, 11 to 14.
