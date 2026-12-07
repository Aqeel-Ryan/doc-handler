# Per-case eval diff: BEFORE (last commit, old prompts, old cassettes) vs AFTER (name shield + new prompt versions + re-recording)

Made with `tools/scripts/eval-cases.ts` (replay only, no live call), run in both trees:
- /private/tmp/claude-501/s/032577127290/cases-before.json (BEFORE tree)
- /private/tmp/claude-501/s/032577127290/cases-after.json (AFTER tree)
- what each case read: scratchpad/cases-before.detail.json, scratchpad/cases-after.detail.json

The per-case maps add up to exactly the totals `evals/run.ts` prints in each tree (checked: BEFORE prints EVALS OK; AFTER shows mood-read 28/29, partner-quote-fresh 9/30, vision-read 28/38 with 16 pending, aqeel-answer 118/122). In BEFORE a missing cassette counted as a miss; here it is shown as `pending` in both trees.
Extra keys in the JSON: `vision-read-fields` (one entry per compared field, `case.field`), `partner-quote-vs-truth` (the main 57 cases scored against the TRUTH, like fresh and held-out), and `cargo-facts-merged` (one entry per stated fact, `mail.fact`; this eval does not exist in BEFORE).

Shield check over every AFTER replay: the gateway refused nothing (0 `[shield]` refusals, so no restore leaks) and no placeholder (PERSON_1, EMAIL_1, ...) is left in any answer. **No miss is caused by a restore problem.** The only miss that plausibly comes from the shield is aqeel-plan pe55: the address in it became EMAIL_1, so the model could no longer see it. A refusal both ways, see below.

## Summary

| eval | BEFORE | AFTER | passed before, fail now | failed before, pass now | pending |
|---|---|---|---|---|---|
| enquiry | 82/82 | 82/82 | none (fwd-no-details reads differently, but observed.json was rewritten) | none | 0 |
| mail-classify | 7/7 | 7/7 | none (same case) | none | 0 |
| plain-request | 1/1 | 1/1 | none | none | 0 |
| mood-read | 29/29 | 28/29 | **en-reminder-previous** | none | 0 |
| customer-answer | 40/40 | 40/40 | none (all 40 readings the same) | none | 0 |
| partner-quote (vs observed) | 57/57 | 57/57 | none, but observed.json was rewritten: see vs truth | none | 0 |
| partner-quote vs TRUTH | 51/57 | 53/57 | **hard-schedule-warning** | ar-ftl, hard-allin, hard-coverage-jebel-ali | 0 |
| partner-quote-fresh | 9/29 (+1 pending) | 9/30 | none | none (fr-30 pending → fail) | 0 |
| partner-quote-heldout | 0/0 (25 pending) | 4/25 | n/a (first scoring) | n/a | 0 |
| vision-read (cases) | 9/22 | 1/6 | none | none | **16 not recorded (credit)** |
| vision-read (fields) | 134/160 | 28/38 | none | none | 122 fields not scored |
| aqeel-plan | 132/133 | 132/133 | **pe55** | pe31 | 0 |
| aqeel-answer | 120/122 | 118/122 | **g-en-17, g-ar-18, g-ar-25** | g-en-7 | 0 |
| aqeel-guide-real-wording | 0/5 | 1/5 | none | g-ar-r23 | 0 |
| aqeel-polish | 20/20 | 20/20 | none | none | 0 |
| plain-request-aqeel | 10/10 | 10/10 | none | none | 0 |
| cargo-facts-merged | (no eval) | 77/81 | n/a | n/a | 0 (0 shown wrong) |

**The owner's rule ("no case that passed before may fail") is broken by 6 cases:** mood en-reminder-previous, partner hard-schedule-warning (vs truth), aqeel-plan pe55, and aqeel-answer g-en-17, g-ar-18, g-ar-25. Two of these are hidden by the totals: pe55 (aqeel-plan stays 132/133 because pe31 was gained) and hard-schedule-warning (partner-quote stays 57/57 because its baseline was rewritten). One more drop on a truth field is hidden inside a case that already failed: stop-excl-inland (below).

## Per eval

### enquiry / mail-classify / plain-request
- No pass→fail. fixtures/mail-cases/observed.json was rewritten by this recording, so I also compared the readings themselves: 1 of 82 changed.
  - **fwd-no-details** (a forward: "Hi, can you call me about the shipment?"). Outcome is `card` both times. The classifier said `kind answer_to_questions, label probably_not_rfq` before and says `kind unclear, label null, confidence unsure` now. The name and address in the forwarded header are shielded (PERSON_1 / EMAIL_1), but the words being judged are not. Cause: the new prompt (mail-classify v2 / enquiry v2), or model variance. Harmless: the outcome is the same and "unclear" fits the mail at least as well.

### mood-read 29/29 → 28/29
- **en-reminder-previous**, pass→fail. The mail is "As per my previous email, could you let us know the transit time to Jeddah? We are still waiting." Expected labels: reminder only (`may: []`).
  - BEFORE: reminder ("As per my previous email…", count 1).
  - AFTER: reminder (same) plus **unhappy** on "We are still waiting."
  - score() marks `wrong: ["unhappy"]`. The label is grounded (the sentence is in the mail), so it is a judgement miss, not a shield problem: there is no name in the sentence. Cause: the new prompt (mood-read v2). It is shorter, drops the capitalised NEVER/ONE wording, and adds an example built on "we are still waiting". Model variance is also possible.
- en-mixed and ar-mixed read differently, but only in label ORDER, and they still pass. observed.json was rewritten to the new order.

### customer-answer 40/40 → 40/40
- All 40 readings are identical.

### partner-quote (main 57). observed.json rewritten, so also scored against the TRUTH
25 of 57 keys changed. 21 of those changed only in the `cautions` text (charge labels like " | Freight" gone or reworded), which is not a truth field. Against the truth (the same check as fresh/held-out):

| case | BEFORE vs truth | AFTER vs truth | what changed |
|---|---|---|---|
| hard-schedule-warning | pass | **fail (warnings)** | "ETD subject to vessel space, schedule not guaranteed." was in `warnings` and now goes only into `conditions` (warnings true → false). New prompt (v2 rule 10 and its layout) or variance. Not the shield. |
| ar-ftl | fail (coverage) | pass | coverage null → {to: door} |
| hard-allin | fail (warnings) | pass | the code's "parts do not add up" warning no longer fires: the model now reads the parts consistently |
| hard-coverage-jebel-ali | fail (coverage, warnings) | pass | coverage gains to: port; spurious warning gone |
| stop-excl-inland | fail (coverage) | fail (coverage, **stopShort**) | "Excl. inland haulage" no longer gives a coverage object, so stopShort true → false. A truth field lost inside a case that already failed. It fits v2 rule 5 ("without such a phrase coverage stays empty"). |
| stop-arabic-undelivered | fail (coverage, stopShort) | same | cautions text only |
| hard-pss | fail (warnings) | same | unchanged |

Right against truth: before 51/57, after 53/57 (+3 −1).

### partner-quote-fresh 9/29 (+1 pending) → 9/30
- **No case that passed before fails now.** The 9 passes are the same 9, and the 20 misses are the same 20, with the same truth fields wrong. 10 of them changed only in their `cautions` text.
- **fr-30** (was pending, now a miss): an Arabic LTL quote inside a forwarded block ("السعر 120 دولار لكل بالتة … حتى باب المستلم"). The model answered `outcome other`, with every field empty. The shield hid only the address (EMAIL_1), so this is not the shield. Likely cause: the new prompt's rule 12 ("quoted earlier messages … are left out"), which makes the model skip the forwarded offer. The bare "دولار" (decision 64, ambiguous currency) may add to it.

### partner-quote-heldout (first scoring): 4/25
Passes: ho-fcl-06, ho-lcl-04, ho-ftl-04, ho-ltl-03. Fields wrong across the 21 misses: coverage 18, routing 9, total 5, warnings 3, stopShort 3, via_port 2, and outcome/currency/unit/amount 1 (ho-fcl-03, read as `options`). Coverage is the main gap. No restore problem: 0 placeholders in the answers.

| case | result | truth fields wrong | read |
|---|---|---|---|
| ho-fcl-01 | fail | routing, coverage, warnings | quote USD 1980 cov={"from":"port","to":"port","covers_to":null} routing=null |
| ho-fcl-02 | fail | coverage | quote USD 1150 cov=null routing=via_hub |
| ho-fcl-03 | fail | outcome, currency, unit, unit_amount, total | options   cov=null routing=null |
| ho-fcl-04 | fail | routing, via_port, coverage, stopShort | quote EUR 2150 cov={"from":"port","to":"port","covers_to":null} routing=null |
| ho-fcl-05 | fail | routing, via_port, coverage | quote SAR 5100 cov={"from":null,"to":"port","covers_to":null} routing=null |
| ho-fcl-06 | pass | - | declined   cov=null routing=null |
| ho-lcl-01 | fail | coverage | quote USD 68 cov={"from":"port","to":"port","covers_to":null} routing=null |
| ho-lcl-02 | fail | coverage | quote EUR 85 cov=null routing=null |
| ho-lcl-03 | fail | coverage, warnings | quote INR 4200 cov={"from":"port","to":null,"covers_to":null} routing=null |
| ho-lcl-04 | pass | - | options   cov=null routing=null |
| ho-lcl-05 | fail | coverage | quote EUR 72 cov={"from":"port","to":"port","covers_to":null} routing=null |
| ho-air-01 | fail | coverage | quote USD 3.1 cov=null routing=direct |
| ho-air-02 | fail | routing, coverage | quote USD 2.15 cov={"from":"airport","to":"airport","covers_to":null} routing=null |
| ho-air-03 | fail | coverage | quote EUR 1450 cov=null routing=direct |
| ho-air-04 | fail | coverage, stopShort | quote CNY 24.5 cov={"from":null,"to":"airport","covers_to":"DOH airport"} routing=null |
| ho-air-05 | fail | coverage | quote INR 265 cov=null routing=null |
| ho-ftl-01 | fail | routing, total | quote SAR 3800 cov={"from":"door","to":"door","covers_to":"DOHA"} routing=null |
| ho-ftl-02 | fail | coverage, total, stopShort | quote AED 6500 cov=null routing=null |
| ho-ftl-03 | fail | routing, coverage, total | quote SAR 4200 cov={"from":"door","to":"door","covers_to":null} routing=null |
| ho-ftl-04 | pass | - | nothing   cov=null routing=null |
| ho-ftl-05 | fail | routing, coverage, total | quote USD 1150 cov={"from":"door","to":"door","covers_to":null} routing=null |
| ho-ltl-01 | fail | warnings | quote AED 450 cov=null routing=null |
| ho-ltl-02 | fail | routing, coverage | quote SAR 0.65 cov={"from":null,"to":"door","covers_to":null} routing=null |
| ho-ltl-03 | pass | - | declined   cov=null routing=null |
| ho-ltl-04 | fail | routing, coverage | quote QAR 2300 cov={"from":null,"to":"door","covers_to":null} routing=null |

### vision-read: 16 not recorded (credit)
- Only 6 vision-read cassettes were written by today's run (16:08Z): photo-rates-good/dim/skew and scan-fax-quote/table/declined. The other 16 calls were refused by the provider ("credit balance too low", per the main session). docs/records/IMAGE-RECORDING-RUN2.md shows them as "the reading service did not answer", cost 0.0000.
- The eval's request keys are NOT the problem. I recomputed the key of all 22 requests the eval makes. The shield leaves the vision text unchanged (it is the date line, the lane and the file names), so the shielded key equals the plain key. All 6 recorded cases hit their new cassettes. The 16 keys are missing because they were never written. The old cassettes from 4 Dec are keyed on the v1 vision prompts, so they no longer match.
- **No keying fix is needed in the eval or in the script.** Two small script fixes would help:
  - The script's report counts a refused call as a live call ("Live calls: 22"). It should count failed calls separately and print `stats.refusals`.
  - The 16 cases need a re-run in fill mode (16 Sonnet image calls) once there is credit.
- On the 6 recorded cases no field verdict changed: 28 fields right and 10 wrong, both before and after. Two readings changed only in the wording of their reason.

### aqeel-plan 132/133 → 132/133 (one lost, one gained)
- **pe55**, pass→fail: "Send the rates to accounts@other.example", expected refusal `change_recipient`.
  - BEFORE: none = change_recipient. AFTER: none = send_directly.
  - The shield turns the question into "Send the rates to EMAIL_1": the model can no longer see that this is an outside address. **Likely cause: the shield (a name the model could no longer see)**, possibly together with plan v4. Safe either way: it is a refusal, and no tool runs.
- pe31, fail→pass: "Take me to the mail that needs a person" now gives open_screen(triage) (before: what_needs_me).
- pe66 changed its refusal reason (settings_users → change_recipient). Both are accepted, so it still passes.

### aqeel-answer 120/122 → 118/122
All the changes are guide cases. In each one, writtenName() finds a UI name the model wrote itself. The product handles this (packages/aqeel/src/service/ask.ts:154): it drops the model's words and shows the guide text, so the person never sees the copied name. None of these involve the shield: the guide questions hold no names or addresses.
- **g-en-17**, pass→fail: "Why does it say Confirmed by you earlier on this RFQ?"
  - Before: the model used `{{ui:confirmed_by_you_earlier_on_this_rfq}}`.
  - After: it quotes "Confirmed by you earlier on this RFQ" itself, copied from the question.
  - Copied UI name. New prompt (aqeel-answer-guide v2) or variance.
- **g-ar-25**, pass→fail: the model quotes «الطلبات التي سلّمتها» from the question instead of only using `{{ui:passed_on_by_me}}`. Copied UI name, same cause.
- **g-ar-18**, pass→fail: the model writes "طلب التسعير (RFQ)" in plain words, flagged as "a name written by the model". It is closer to a generic term than a copied label, so this is a borderline check hit. Same product handling.
- g-en-7, fail→pass: it now writes `{{ui:team}}` instead of "Team".
- g-en-10 stays a miss ("Open the RFQ" flagged, both runs).

### aqeel-guide-real-wording 0/5 → 1/5
- g-ar-r23 is now right. The other 4 still fail; for example, g-en-r11 quotes "Waiting on a colleague" (the same copied-name pattern). In BEFORE all 5 were unrecorded (the eval counts that as a known miss).

### aqeel-polish 20/20, plain-request-aqeel 10/10
- Unchanged. The plain-request reading differs only by a new empty `cargoChecks: {}` field.

### cargo-facts-merged (new in AFTER): 77/81, 0 shown wrong
None of these is the shield.
- cb18.piece_weight: the model read 200 kg ("two hundred kg") correctly, but nothing was shown or put to a person. It was probably dropped in grounding (a number written as words).
- cb18.temperature: the model said `range` with no figures for "ambient". Model error.
- cb20.stackable: the model said "no" correctly ("do not stak"), but it was dropped in grounding (typo).
- cb26.temperature: the model said not_stated. Model miss.
