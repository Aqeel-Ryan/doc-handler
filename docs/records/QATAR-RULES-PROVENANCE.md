---
type: record
status: current
summary: "Every rule that was hard-coded in module-requirements/jurisdictions.ts, where it came from, and what became of it (migration 0075: rows in the rules store, UNVERIFIED until a person confirms)."
known-issues:
  - "No primary source document (an Al Nadeeb or customs-authority publication) is in the repository for any of these rules. Their only provenance is the basis text written into the code and the project notes below."
tags: [marsa/customs, marsa/rules]
---
# The built-in Qatar rules: provenance (20 Nov 2026)

Before migration 0075, `packages/module-requirements/src/jurisdictions.ts` held the only jurisdiction: **Qatar, import**. It decided which documents a shipment file expects. The file is deleted; its content is now rows of `customs_rule` in each company's rules store, the same store as uploaded CSVs ([[docs/guides/customs-sanctions]]).

**Git history:** the file first appears in commit `228f5d5` (2026-10-18, "Add MARSA Module 3 Phase 1 code under marsa-qatar/ for reference", at `marsa-qatar/packages/module-requirements/src/jurisdictions.ts`) and reached its last path in `e485ffa` ("2.0 revamp"). No later commit changed a rule. The commit messages cite no source document.

**Project notes that mention it:** `docs/reference/SPEC.md` §3 (jurisdiction layer pluggable, Qatar first; Customs is "Al Nadeeb single window, General Authority of Customs"; free zones "Ras Bufontas, Umm Alhoul: different document set and declaration type from mainland"); `test-corpus/README-AND-ANSWER-KEY.md` (Qatar specifics: Al Nadeeb, Hamad Port); the archived `docs/archive/STATE-OF-DOCUMENTS.md` ("Qatar mainland import only: commercial invoice, packing list, certificate of origin, bill of lading. Free zones, exports and others: none").

| # | Rule (key) | Applied when | Document types that satisfy it | Basis text in the code | Provenance | Status now |
|---|---|---|---|---|---|---|
| 1 | `commercial_invoice` | destination QA, import, mainland | `commercial_invoice` | "Al Nadeeb import declaration: commercial invoice (attestation may be required by origin)." | 228f5d5; no source document | unverified |
| 2 | `packing_list` | same | `packing_list` | "Al Nadeeb import declaration: packing list." | 228f5d5; no source document | unverified |
| 3 | `certificate_of_origin` | same | `certificate_of_origin` | "Al Nadeeb import declaration: certificate of origin (attestation may be required by origin)." | 228f5d5; no source document | unverified |
| 4 | `bill_of_lading` | same | `final_bill_of_lading` | "Transport document of title required for release and for the customs declaration." | 228f5d5; no source document | unverified |

**Behaviours that were also in the code** (kept as rows' scope, not as logic): free-zone shipments get **no** rules ("not modelled yet: return nothing rather than the mainland set"); exports and every country other than Qatar get none; mode (FCL/LCL) was never used.

**What the migration did** (0075 wrote the columns and the intent; it found no companies because of row-level security, so 0080 created the rows, verified on a copy of the doc-handler database: 1 company, 4 unverified rules): for every existing company it created one rule set, "Qatar import documents (migrated from the built-in rules)", kind `migrated`, with these four rows, `verification = 'unverified'`, `verified_by`/`verified_at` empty. Rules still apply while unverified (so no company's document checks changed), and their basis shows "[unverified rule: not yet confirmed by a person]". Confirm them on **Customs rules > Confirm these rules** (Owner, Manager or declarant); the confirmation is kept with the person's name and time. New companies start with **no** rules and upload their own (a test/dev fixture with the same four rows is `fixtures/rules/qatar-import-documents.csv`).
