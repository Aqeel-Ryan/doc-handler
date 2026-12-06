# RECORDING PLAN, batch 1: the model prompt changes that round 1.5 did NOT make

Written in round 1.5 of batch 1 (7 Dec 2026). **Nothing in this file has been done.** Round 1.5 changed NO model prompt text and NO schema sent to a model: recordings are keyed on that text, and a change would break replay (`pnpm evals` runs with no baseline change; the replay table shows every cassette still matching, and no "pending re-record" appeared that was not there before). Everything below waits for the one grouped recording run at the end of the batch (working rule W6), which needs the owner's explicit go (the `recording-run` skill refuses without the calls and the cost stated first).

The code of round 1.5 works WITHOUT any of these changes:
- the LCL digest switch (`lcl_digest`) is asked in the web inline and changed on its own page and on My choices (it is kept out of Aqeel's planner by `planner: false` in `packages/kernel/src/choices.ts`);
- cargo facts are read by RULES (`packages/intake/src/read/cargo-facts.ts`), inside `assemble()`, after the model path; the model's prompt and schema are untouched.

## (a) The planner tool line: name the new ask-once choice (decision 51: "changed by asking Aqeel")

**What changes.** Remove `planner: false` from the `lcl_digest` entry in `packages/kernel/src/choices.ts` (and the exception for it in `apps/api/src/modules/choices/choices.controller.ts`, the `def.planner !== false` condition in `change`, so that while Aqeel is on, a change goes through Aqeel's card again). The tool line of `propose_choice_change` is built from the list (`PLANNER_CHOICES` in `packages/aqeel/src/catalogue.ts`), so it then becomes, with the new part in bold:

```
Show a card to change one saved answer. args: choice passed_on_moment (partner_reply|confirmation_sent), shipper_details_in_booking (with_contact|name_only), plain_yes_from_customer (ask_me|record_won), partner_deadline_passed (wait_for_me|compare_now), cc_common (yes|no), quotation_routing (show|hide), quotation_layout (lines|total), draft_language_unknown (en|ar|both), footer_on_replies (all|new_only), **lcl_digest (on|off)**, value = one of that choice's options
```

The `choice` argument's enum (the zod `z.enum` of the same list) gains `lcl_digest`. Optionally the `list_my_choices` line gains "the weekly LCL list" in its examples:
`... (for example: the footer on replies, the common mailbox in Cc, the language of drafts, **the weekly LCL list**). no args`.

**What it touches.** The planner's tool list is part of every `aqeel-plan` cassette key (`tools/scripts/record-aqeel-cases.ts` header), so ALL 122 `aqeel-plan` cases are recorded again. Also written then: the card words for the new choice already exist (`packages/kernel/src/choices.ts` has the question, options and one line each in both languages).

**New cases to add** (`fixtures/aqeel`, English first, one or two in Arabic): "turn on my weekly LCL list", "stop the LCL list", "switch the LCL digest off", "do not send operations a weekly list", "what is my LCL list set to", and one that must be refused (an attempt to set an address outside the company by Aqeel: the card changes the switch only; the address is typed on the page). 6 new plan cases.

## (b) The enquiry reader: should the model also read the cargo facts?

Decision for the owner. Rules are in and work. A model read would only help when the customer writes the figure in a way the rules do not know. If it is wanted:

**Instructions, new paragraph added to `ENQUIRY_INSTRUCTIONS` (`packages/intake/src/read/enquiry.ts`), proposed text:**

> CARGO DETAILS. Fill `cargo_facts` only with what the sender states about ONE piece, and copy the sentence that says it (at most 300 characters) into `evidence`. `piece_size`: length, width and height of one piece, with the unit as written (mm, cm, m, in or ft); a missing side is null. `piece_weight`: the weight of ONE piece, not the total, with its unit as written (kg, t or lb). `stackable`: false when the sender says the cargo cannot be stacked, true when it says it can; null when not said. `dangerous_goods`: the UN numbers (four digits) and the IMDG classes as written. `temperature`: the minimum and the maximum as written with the unit (C or F), or `mode` chilled, frozen or controlled when no figure is given. Use null for anything not stated. Never convert a unit, never estimate, never take a figure from the subject line of a forwarded history.

**Schema, new property of `ENQUIRY_SCHEMA` (all optional objects, `additionalProperties: false`):**

```
cargo_facts: { type: 'object', additionalProperties: false, properties: {
  piece_size:      { type: ['object', 'null'], properties: { length: number, width: number|null, height: number|null, unit: enum['mm','cm','m','in','ft'], evidence: string(max 300) } },
  piece_weight:    { type: ['object', 'null'], properties: { value: number, unit: enum['kg','t','lb'], evidence: string(max 300) } },
  stackable:       { type: ['object', 'null'], properties: { value: boolean, evidence: string(max 300) } },
  dangerous_goods: { type: ['object', 'null'], properties: { un: string[] (4 digits), classes: string[], evidence: string(max 300) } },
  temperature:     { type: ['object', 'null'], properties: { min: number|null, max: number|null, unit: enum['C','F']|null, mode: enum['range','chilled','frozen','controlled'], evidence: string(max 300) } } } }
```

**How the code would use it** (written then, not now): the model's fact is accepted only when its `evidence` is a sentence of the mail and holds the figure (the same `groundModel` check the other fields pass); a fact the RULES already read is not overwritten (rules first); an accepted model fact is stored with `how = 'read_by_model'` and `model_task = 'enquiry'` in `rfq_field_source`.

**What it touches.** The schema is part of the key of every `enquiry` cassette: all **82** `enquiry` mail cases are recorded again (`tools/scripts/record-cases.ts`: the model asked directly, and the whole flow; `mail-classify` and `plain-request` keep their own prompts and are not touched). **New cases:** 12 synthetic mails under `fixtures/mail-cases` stating the facts: 10 English (feet and inches, tonnes against a total weight, "each", "do not stack", "UN 3480 class 9", a Fahrenheit range, "keep frozen", a size in mm, a mail that states none, a mail that names a size only in a signature) and 2 Arabic (Arabic digits and the Arabic words for "not stackable" and "heaviest piece"). The existing rules tests (`packages/intake/test/cargo-facts.unit.test.ts`) are the truth to compare with.

## (c) Guides and screen names (retrieved into Aqeel's answer prompt)

A screen guide (`docs/guides/*.md`) is retrieved into the `aqeel-answer` prompt, so adding or editing one changes the cassette key of every answer case that retrieves it. Round 1.5 therefore wrote none (the guide test lists `/account/lcl-digest` as exempt, with this reason). At the recording run:
- new guide `docs/guides/lcl-digest.md` for `/account/lcl-digest` (and its row in `docs/guides/README.md`; remove the exemption in `packages/aqeel/test/aqeel.unit.test.ts`);
- update `rfq-page.md` ("Ask a colleague": the button, "Waiting on a colleague", entering the answer), `check-and-price.md` ("What the customer said about the pieces": the flags, "Ask a colleague" beside each flag, "This was read wrongly: remove it"), `choices.md` (the tenth question), `inbox.md` (the chip and the to-do reasons), `alerts.md` (two new alert kinds), `account.md` (the weekly list link);
- add the new button names to `packages/aqeel/src/ui-names.ts` and their Arabic to `apps/web/lib/ar-strings.ts` (already there) so the `ui-names` test passes.

**What it touches.** `aqeel-answer` cases that retrieve one of those guides. The dry pass (`REPORT_ONLY=1 pnpm exec tsx tools/scripts/record-aqeel-cases.ts`, no key, no call) names exactly which; the upper bound is the 90 cases. New cases: 6 questions ("how do I ask a colleague about an RFQ", "what does Waiting on a colleague mean", "why is there a flag on the length of the piece", "where is my weekly LCL list", "who can I ask a colleague", "can Spot send the question for me" which must answer that a person presses Send).

## Calls and cost (upper bound; the dry pass gives the exact number)

| part | calls | basis | expected cost (USD) |
|---|---|---|---|
| (a) `aqeel-plan`, all existing cases | 122 | Haiku, about 3,071 input and 72 output tokens a call (PROMPT-AUDIT), at USD 0.10 and 0.50 per million: about USD 0.00034 a call | 0.042 |
| (a) new plan cases | 6 | the same | 0.002 |
| (b) `enquiry`, all existing cases (only if the owner wants the model path) | 82 | Haiku, about 0.29 USD per 1,000 calls (PROMPT-AUDIT) plus about 400 more schema tokens | 0.03 |
| (b) new cargo-fact cases | 12 | the same | 0.005 |
| (c) `aqeel-answer`, cases that retrieve a changed guide | up to 90 | Haiku, about 0.2 to 0.6 USD per 1,000 calls | up to 0.06 |
| (c) new answer cases | 6 | the same | 0.004 |
| **Total** | **up to 318** (without (b): 224) | | **about USD 0.14 (without (b): 0.11)** |

The cap for the batch is **800 calls or USD 3.00**; the sum with every earlier live run of the batch must stay under it (the record scripts also cap themselves: `record-aqeel-cases.ts` 400 calls or USD 0.50, `record-cases.ts` 150 calls or USD 0.50, so (b) with its 94 calls runs under its own cap). Two scripts, run one at a time with `SPOT_RECORD=1`; synthetic text only; the key is read from `.env` and never printed. After each: `pnpm exec vitest run --project unit`, `pnpm evals` (a fallen score is a W4 stop), `pnpm evals --accept --reason "<why>"` only on the owner's word, then `pnpm prompts:export`.

## Order of work at the recording run

1. Remove `planner: false` (a) and write the guides (c) in one change; run the dry passes; state the exact counts.
2. (b) only if the owner says yes: prompt and schema text above, the 12 new mail cases, the grounding of a model fact.
3. Record, replay, accept, bump the prompt versions in `prompts/MANIFEST.json`, update `docs/records/PROMPT-AUDIT.md`.
