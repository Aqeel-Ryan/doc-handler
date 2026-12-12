# ROUND 7.3 (agent part): onboarding both sets, reefer details, LCL note, model reading of reefer / flat rack / open top

Checked against DECISIONS.md (71, 72, 23, 30, 40, 63 read; none changed; "Confirm request details" untouched).

## Built
- Onboarding, both permissions: `packages/kernel/src/onboarding.ts` (`OnboardingWho`, `onboardingSets`, `onboardingWhoFor`; `onboardingPatch` takes 'both'), `apps/api/src/modules/settings/settings.controller.ts` (role from the two permissions; patch split by field list to the System and Policy routes; each set marked done or skipped on its own; state done only when both are), `apps/web/lib/onboarding.ts`, `apps/web/app/(app)/setup/page.tsx`, `apps/web/components/features/settings/Onboarding.tsx`, one Arabic string in `apps/web/lib/ar-strings.ts`. Note: the data model still gives one role per login, so no real account holds both yet.
- Reefer details: they ALREADY existed as lane equipment fields (`REEFER_OPTIONAL` in `apps/web/lib/rfq.ts`, partner text in `request-text.ts`); CHANGES-SINCE-BATCH-5 row 6 was out of date. No migration 0079 written (a first draft was reverted). Gap fixed: `equipmentText` showed raw keys; now words ("Ventilation (cbm per hour): 25"). They are not in readiness.
- LCL with a temperature: already built (round 5.0, `CargoFlags.tsx` `lcl-cold-note`, `lclCold` from the colleague controller, Ask a colleague beside it, Arabic present). Unchanged. No spec found that names it.
- Model reader: `packages/intake/src/read/enquiry.ts`. `modelContainerType` reads the model's own phrases ("40ft reefer", "reefer 40ft", "20 flat rack", "40FR", "40 open top"); `containerTypeAppears` gained FR, the long words and the reversed order; 45 foot RF/OT/FR is never made; FCL mode grounding accepts open top, flat rack, "reefer 40", FR; `assemble` sets the request's reefer mark when the container is a reefer and no temperature check is open.
- Tests: `packages/intake/test/read-reefer-model.unit.test.ts` (13: three phrasings each of reefer, flat rack, open top through `groundModel` and `readEnquiry` with a fake reader; drops; flag behaviour), "both permissions" block in `packages/kernel/test/onboarding.unit.test.ts`, one in `apps/web/test/onboarding.unit.test.ts`, optional-reefer block in `apps/web/test/rfq.unit.test.ts`.
- Docs: HAND-CHECKS-BATCH-7.md "Round 7.3", REVIEW-LATER.md 5 rows (W12 table), DECISIONS-TESTS.md rows 71 and 72.

## Decisions (all logged in REVIEW-LATER)
Both sets from permissions; no migration for the fields; code not prompt for the model's container phrases; reefer mark follows a reefer container unless the temperature check is open; wider FCL mode words.

## Prompt change proposed
None needed. Optional only: the `container_type` schema description ("for example 20GP, 40GP, 40HC") could add "20RF, 40RF (reefer), 20OT, 40OT (open top), 20FR, 40FR (flat rack)". Code now reads the model's phrases either way, so I did not make it; if made, it changes the enquiry schema text and means re-recording the enquiry cassettes (about 82 cases for the enquiry eval plus the cargo-blind and WhatsApp reads that use the same task).

## Tests run (output in /private/tmp/claude-501/s/690864046184/scratchpad/)
- `vitest --project unit packages/intake packages/kernel apps/web/test/onboarding.unit.test.ts apps/web/test/rfq.unit.test.ts`: all pass except `air-iata.unit.test.ts` ("by AIR from Shanghai (PVG)": CNSGH vs CNPVG; AIR rules only, not touched by this round, probably the data or another agent's change).
- `apps/web/test/i18n-parity.unit.test.ts`: fails on two unused Arabic entries ("Ask about an RFQ, or how to do something", "Success"), not mine.
- `--project db apps/api/test/onboarding.db.test.ts`: 8 of 8 pass.
- `tsc --noEmit`: apps/web, apps/api, packages/kernel clean; packages/intake one error in existing `test/enquiry.unit.test.ts:302` (not mine).
- `pnpm evals` (no live cost): enquiry 82/82, mail-classify 7/7, cargo-facts-merged 77/81, cargo-facts-blind 57/81, whatsapp 107/119 as before. The run FAILS on other items that fail the same with the original `enquiry.ts` (checked): cargo-facts-product 70/81 vs baseline 73 (FELL), vision-read and vision-second-read SHRANK, plain-request-aqeel LOST, sorter-final-cargo no recording. No money figure involved. The run rewrote `evals/SCOREBOARD.json` (tracked file, dirty).
- No browser specs run. No live model call, no git write.

## Left
- No spec for the LCL note or the reefer details on screen (a browser check is on the hand list).
- CHANGES-SINCE-BATCH-5 row 6 (6.4) is out of date; 7.4 guides should say the fields exist.
