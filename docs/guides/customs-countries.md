---
type: guide
status: current
summary: "Customs for Qatar, the UAE and Saudi Arabia: one engine, each country's rules a versioned profile, the clearance country derived from the port, and tariff editions with source and date."
known-issues:
  - "The starting profiles carry only what MARSA can source: the national system's name for all three, and, for Saudi Arabia, the figures of one real clearance procedure (declaration target, manifest timing, SABER Shipment Certificate date, the status set). Every value is marked 'not confirmed' with its source and date. The Owner confirms them with the authority (docs/END-CHECKLIST.md F16)."
  - "No official tariff is loaded for any country yet. Until one is, a code is answered from the bundled tariff, named 'GCC – source unknown, imported before versioning', with its rates marked 'source unknown – re-import from official tariff'."
  - "Built so far: B1 (profile, country, tariff editions, 12-digit validation) and B2 (goods lines, customs value, duty and VAT estimate). What the profile's other fields DO (timeline, statuses, manifest step, four-eyes, free time, SABER checks) comes with B3 to B7."
aliases: ["Customs countries"]
tags: [marsa/customs]
---
# Customs countries (B1)

**One engine.** Country rules are data: a *profile* per country, and only where unavoidable a small country adapter (the filing-pack layout per national system, the payment reference format). Nothing in the general customs code branches on a country.

**Which countries.** Settings > Customs countries (Owner): the company turns on the countries it clears in. Turning one on creates version 1 of its profile from MARSA's template (every value marked "not confirmed", with a source and date). Only an enabled country's profile is loaded. Turning a country off keeps its versions.

**Which country a job is cleared in.** Derived, never guessed: the UN/LOCODE prefix of the customs port (import: where it arrives; export: where it leaves). `SADMM` is Saudi Arabia, `QAHMD` is Qatar. A port written as a name is resolved through the port reference first. A person with declaration rights can set the country by hand (a land border, a port the code does not show) with a reason; it is recorded on the job, in its history and in the audit log, and can be undone. For transit or transshipment, set the country where the declaration is made.

**No rules.** If the country is not enabled, has no profile, or cannot be derived, the customs step says "No rules configured for <country>" and applies nothing: no Saudi or Qatar defaults. The worksheet carries the same warning.

**Versions.** A profile edit (Owner) is a new version; every field needs its source. A worksheet records the profile version it was prepared under and keeps it when the profile changes; a worksheet prepared with no rules takes the rules once its country is on. The job page shows the country, where it came from and the version.

**Tariff editions.** `pnpm tariff:import -- --country QA --name ... --source ... --from 2027-01-01 --file tariff.csv` loads one country's official tariff as an edition (`--dry` only reads). Every code must be exactly 12 digits (spaces and dots are removed); a bad row, a repeated code or a non-number duty stops the whole import and names the rows, so nothing partial is stored. A newer edition closes the previous one the day before it starts; older editions stay. A lookup uses the edition in force for the country on the day. The tariff bundled before versioning is one edition of unknown source (no dates, rates marked "source unknown – re-import from official tariff"); it answers only for a country that has no edition of its own, and a code missing from a country's own edition is "not found", never answered from another source.

Code: `packages/kernel/src/country-profile.ts` (templates, port to country), `packages/module-workflow/src/customs-country.ts`, `packages/module-requirements/src/tariff-editions.ts`, `apps/api/src/modules/jobs/customs-country.controller.ts`. Tests: `packages/module-workflow/test/customs-country.db.test.ts`, `packages/module-requirements/test/tariff-editions.db.test.ts`. Plan: [[docs/plans/CUSTOMS-GCC]].

## Goods lines and the customs value (B2)

On the job's customs step, the declarant enters the goods line by line (description in English and Arabic, 12-digit code, origin, quantity, unit, value, net weight), or fills the lines from what the invoice's reading found and confirms them (nothing is saved until they save). A line without its code or value is listed as missing on the worksheet.

The customs value is built from the invoice terms, never defaulted: the Incoterm says what the invoice price already includes (EXW/FCA/FAS/FOB: neither freight nor insurance; CFR/CPT: freight; CIF/CIP: both; DAP/DPU/DDP: delivered, both, with a note that charges after arrival may need to come out); freight and insurance that the terms do not include must be entered, or the estimate says it cannot be made. Currency conversion needs an exchange rate **with its source and date**, entered by a person. The country profile's `customs_currency` says what to convert to. Added costs are allocated to the lines by value. Duty is each line's CIF times the rate of its code in the job's country's tariff edition (a code with a duty per unit is named as not estimated). Import VAT is (CIF + duty) times the profile's `import_vat_percent`, only when the Owner has entered it; an `insurance_percent_of_goods` in the profile, if entered, stands in for an insurance that was not given and says so. The estimate is not what customs charges.

Code: `packages/kernel/src/customs-value.ts` (the arithmetic), `packages/module-workflow/src/declaration-lines.ts`, `apps/api/src/modules/jobs/customs-country.controller.ts` (`jobs/:id/declaration/lines`, `.../lines/from-invoice`, `.../valuation`). Tests: `packages/kernel/test/customs-value.unit.test.ts`, `apps/api/test/declaration-lines.db.test.ts`.
