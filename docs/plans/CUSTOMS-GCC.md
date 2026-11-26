---
type: plan
status: current
summary: "B0 audit for the Customs module for Qatar, the UAE and Saudi Arabia: the 19 capabilities, each marked have / partial / missing against the code, with evidence."
known-issues:
  - "Audit only, written 26 Nov 2026; nothing was changed to write it. Claims are tagged [verified] (read in the code or the data, file given) or [unverified] (inferred, or not run)."
  - "The existing tariff is ONE GCC edition built from two PDFs (13,958 twelve-digit lines, headed 2022); it is not per country and carries no effective dates. Nothing here says it is current."
aliases: ["Customs GCC"]
tags: [marsa/customs]
---
# Customs for the GCC: audit (B0)

Today's Customs is a department step on a job (Qatar-shaped, built in phases 6 and 8): a declaration worksheet, a tariff lookup, company-uploaded rules, sanctions, and the filing record. Files: `packages/module-workflow/src/{customs,declaration,customs-rules,bonded}.ts`, `packages/module-requirements/src/tariff-lookup.ts`, `tools/customs-lookup/README.md`, `docs/guides/customs-sanctions.md`.

| # | Capability | Status | Evidence |
|---|---|---|---|
| 1 | Intake of customs requests (email / WhatsApp / upload) routed to declarants | **missing** | Inbox routing targets are `sales`, `operations` and `manager` only (`route_function` check in `0065_inbox_summary_chase.sql:9`), there is no customs request intent, and a job can only start in Sales or from a file [verified]. Documents arriving on a job's file are read, but nothing creates a customs job from them. |
| 2 | Extraction of customs fields with evidence boxes | **partial** | The document catalogue reads invoice, packing list, B/L and certificate-of-origin fields with evidence (`docs/reference/DOCUMENT-FIELDS.md`) [verified for existence]. Per-line invoice items (quantity, unit, value, origin per line), CoO data and permits as fields: [unverified, probably not per line]. The declaration reads one goods description, one origin and one invoice value for the whole job (`DeclarationData`, `declaration.ts:23-33`) [verified]. |
| 3 | Tariff data at 12 digits with duty rates and per-code requirements, versioned with source | **partial** | 13,958 twelve-digit lines with `duty_percent`, `is_prohibited`, `is_special_goods`, English and Arabic text, one edition (`tools/customs-lookup/README.md`; `tariff-lookup.ts`) [verified]. Missing: a version, source and effective date per row, a per-country edition, specific (per-unit) duty, per-code requirements and permit authorities, any importer (the file is a bundled SQLite). |
| 4 | Tariff code suggestions (top 3 with justification) | **missing** | A person types a 12-digit code; the only helper is a flag (`flagHs`, `hs_status`) [verified]. No search-and-rank over the tariff exists beyond the lookup tool's full-text index. |
| 5 | Per-customer product library | **missing** | No table or code [verified by search]. |
| 6 | Per-customer standing instructions / SOPs, versioned | **missing** | No table or code [verified by search]. |
| 7 | Customs value (CIF from Incoterm, freight, insurance, currency conversion with source and date) | **missing** | The declaration holds the invoice value and currency as read (`invoice_value`, `invoice_currency`), no CIF build, no freight or insurance, no exchange rate [verified]. |
| 8 | Duty and import VAT estimate | **partial** | `duty_percent` x invoice value gives `duty_estimate` (`declaration.ts:31-32`; `dutyEstimate` in `department.controller.ts`) [verified]. No VAT, no CIF base, no specific duty. |
| 9 | Origin: GCC-origin duty-free and other preferences, where configured | **missing** | `country_of_origin` is a text field only [verified]. |
| 10 | Restricted / prohibited goods and required permits per code | **partial** | The tariff prints prohibited and special-goods markers (`tariff-lookup.ts`); required documents and permits come only from company-uploaded rules by HS prefix, direction and regime (`customs-rules.ts:11-47`), otherwise "No rule configured" (`customs-rules.ts:14`) [verified]. No permit attached-or-missing check per code beyond the document list. |
| 11 | Sanctions plus dual-use / controlled-goods flags | **partial** | Sanctions screening and the open-hit block on every outbound approval are built (`docs/guides/customs-sanctions.md`; `sanctions/guard.ts`) [verified]. No dual-use or controlled-goods list. |
| 12 | Cross-document consistency for customs | **partial** | The consistency engine compares documents on a file (quantities, weights, parties, ports) [verified for existence]. Customs-specific checks (line totals vs invoice total, origin vs certificate) [unverified; probably not]. |
| 13 | Declaration draft (header + lines) | **partial** | `buildDeclaration` makes a header worksheet with one goods line (`declaration.ts:39`), status draft / ready / submitted, `missing` list [verified]. No multiple lines. |
| 14 | Filing pack per national system; result recorded | **partial** | `declarationPack` (`declaration.ts:228`) is one generic pack gated by the ApprovalGate; the record has `recordSubmitted` (declaration number), `recordInspection` (a note), `recordDutyPaid` (amount, currency, receipt ref, writes payable and receivable charges), `recordReleased` (`declaration.ts:160-203`) [verified]. Missing: per-system field mapping and order, lane, release date, release documents read and matched, estimate-vs-actual finding, direct-filing adapter. |
| 15 | Pre-filing deadlines (e.g. Saudi 48 h before arrival) | **missing** | Cut-offs and last free day exist (`deadline` table); no pre-arrival filing deadline [verified]. |
| 16 | Regimes | **partial** | `DECLARATION_KINDS` = import, bonded entry, bonded release, transit, re-export, export (`declaration.ts:210`) [verified]. Missing: temporary admission, free zone in and out (a free-zone flag exists only on a customs rule, `0075`), per-regime document templates. |
| 17 | Post-filing audit with sampling and graded findings | **missing** | No audit sampling or post-filing checks [verified by search]. |
| 18 | Audit dashboard and per-customer audit pack | **missing** | None. |
| 19 | Customs feeding Quotes and Invoices | **partial** | Duty paid already becomes a payable and a receivable charge on the job (`declaration.ts:187-189`), so Accounts sees it [verified]. Nothing feeds quotes. |

**Country profiles (B1):** none exist; the code is Qatar-shaped (`0075` / `0080` seed Qatar import documents; the README of the tariff lookup says GCC). **National systems:** Al Nadeeb, FASAH, Dubai Customs and ATLP are named only in a seed comment (`0075_rules_provenance.sql:43`) [verified].

**Reusable as is:** sanctions and the ApprovalGate guard; the declaration lifecycle and its recording functions; the rules CSV importer (`parseRulesCsv`); the tariff lookup; the charges ledger; the document reading and findings engine; the job and handover model.

**Build order proposed for B1 to B7:** country profile and tariff importer with provenance first (everything else needs a loaded tariff), then declaration lines and CIF valuation, then the pre-filing checks as findings, then filing packs and result recording, then the audit, then intake and the module home, then the Quotes and Invoices links.
