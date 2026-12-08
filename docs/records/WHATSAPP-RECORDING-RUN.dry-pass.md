# Batch 4 grouped recording run: what it must record (DRY PASSES, round 4.5)

8 Dec 2026. **Dry passes only: no live call, no key, nothing spent.** Every `tools/scripts/record-*.ts` was run with `REPORT_ONLY=1`, `ANTHROPIC_API_KEY` empty, `SPOT_RECORD` unset, from a working folder OUTSIDE the repo so that `loadEnv()` found no `.env` (the `.env` was never read; the two scripts that need the database got the development address of `.env.example`, port 5442). Each script's dry client cannot call (`tools/scripts/lib/recording.ts` `dryClient`).

The dry passes rewrite their own `docs/records/*.dry-pass.md`; at the round's commit those files are refreshed with the current state (0 calls each).

## Counts per script (live calls a recording run would make now)

| script | live calls | expected USD | cap (calls / USD) |
|---|---|---|---|
| record-answer-cases | 0 | 0 | 80 / 0.30 |
| record-aqeel-cases (planner set incl. choice 11, answers, polish) | 0 | 0 | 400 / 0.50 |
| record-cargo-blind | 0 | 0 | 40 / 0.10 |
| record-cases (mail cases) | 0 | 0 | 150 / 0.50 |
| record-cassettes (task files) | 0 | 0 | 50 / 0.20 |
| record-image-cases | 0 | 0 | 40 / 0.50 |
| record-mood-cases | 0 | 0 | 60 / 0.30 |
| record-partner-blind | 0 | 0 | 32 / 0.40 |
| record-partner-cases | 0 | 0 | 62 / 0.60 |
| record-partner-fresh | 0 | 0 | 8 / 0.20 |
| record-partner-heldout | 0 | 0 | 40 / 0.40 |
| **record-whatsapp-cases (new, round 4.5)** | **17** | **0.0043** | 30 / 0.05 |
| **total** | **17** | **about USD 0.0043** | batch cap USD 3.00 |

The Aqeel planner set (ask-once choice 11 changed the planner prompt: WHATSAPP-RECONCILE headline 8) needs **no** call: every planner request already has a cassette for the current prompt.

## The new eval: whatsapp-chat-read (`evals/whatsapp.eval.ts`)

20 synthetic English chats (`fixtures/whatsapp-chats/chats.json`, truths written before any run): 16 RFQ chats (6 sent as fragments over several messages, one with a correction), 4 not-RFQ chats, 3 chats with a name or a phone number to hide (wa06, wa07, wa18). Each chat goes through the customer line's own path: the messages joined with a newline, `readEnquiry` with no sender and no subject, through the name-shield gateway (fixture dictionary), date line 2026-12-08. Scored units: read as an enquiry or not; each truth field; each `mustHide` string absent from the shielded text. Status today: **pending** (no score) until recorded; `pnpm evals` passes (EVALS OK).

Recording: **17 calls (task enquiry, claude-haiku-5-5), about USD 0.0043** (USD 0.000255 a call, the average of 275 earlier enquiry calls). Three chats need no call: wa08 and wa09 (not RFQs: the rules' gate) and wa17 (see below).

Command for the main session (after `tools/scripts/preflight.ts`): `SPOT_RECORD=1 pnpm exec tsx tools/scripts/record-whatsapp-cases.ts`, then `pnpm evals` and, if the owner accepts the first scores, `pnpm evals --accept --reason "..."`.

### Found by the dry pass (listed, not tuned)
- **wa07: a name reaches the model.** "Regards, Khalid Mansour" on the same line as the text is not hidden by the name shield (only a name on its own signature line, after a salutation, or in the records is). The phone ("My mobile 5598 7712") and "Sara" (a colleague in the records) are hidden. The eval will count the two strings as shown to the model.
- **wa17: an RFQ the rules do not see.** "EXW Mumbai factory, 1x20GP to Hamad, 15 tons rice bags, ready 3 January" has no asking word, so `looksLikeEnquiry` says no: on the customer line this chat would stay an ordinary chat and never be read. Scored 0 of 9 today (rules alone, no model call).

## Dry-pass output of record-whatsapp-cases
### WhatsApp chat recording run, 2026-12-08 (DRY PASS: replay only, no live call)

The 20 synthetic English chats (fixtures/whatsapp-chats/chats.json) through readEnquiry as the customer line reads them (messages joined with a newline, no sender, no subject), date line 2026-12-08: the request evals/whatsapp.eval.ts replays.
Live calls: 0 answered, 0 refused/failed (cap 30, counting both); cost from the usage log USD 0.000000 (cap 0.05). Tokens: 0 in, 0 out.
Chats with no reading yet: 17. Scored units (enquiry or not, truth fields, names and phones hidden) in the chats read: 2/11. Names or phones that would reach the model: 2.

| chat | kind | reading | fields right | shown to the model (must be none) |
|---|---|---|---|---|
| wa01 | single | no cassette | - | none |
| wa02 | fragments | no cassette | - | none |
| wa03 | single | no cassette | - | none |
| wa04 | single | no cassette | - | none |
| wa05 | single | no cassette | - | none |
| wa06 | fragments+shield | no cassette | - | none |
| wa07 | single+shield | no cassette | - | Khalid, Mansour |
| wa08 | not-rfq | rules (no model asked) | 1/1 | none |
| wa09 | not-rfq fragments | rules (no model asked) | 1/1 | none |
| wa10 | not-rfq shipping words | no cassette | - | none |
| wa11 | single reefer | no cassette | - | none |
| wa12 | single dangerous goods | no cassette | - | none |
| wa13 | fragments with a correction | no cassette | - | none |
| wa14 | single air | no cassette | - | none |
| wa15 | fragments road part load | no cassette | - | none |
| wa16 | single terse | no cassette | - | none |
| wa17 | single EXW | rules (no model asked) | 0/9 | none |
| wa18 | single+shield phone | no cassette | - | none |
| wa19 | not-rfq with a reference | no cassette | - | none |
| wa20 | fragments | no cassette | - | none |

## Misses
- **wa17** enquiry: expected true
- **wa17** mode: expected "FCL"
- **wa17** origin: expected "INBOM"
- **wa17** dest: expected "QAHMD"
- **wa17** containerType: expected "20GP"
- **wa17** count: expected 1
- **wa17** kg: expected 15000
- **wa17** readyDate: expected "2027-01-03"
- **wa17** incoterm: expected "EXW"

## Refused or failed API calls
- none

## Live calls a recording run would make now (dry pass: counted, not made)
Requests whose cassette is missing for the current prompt and the SHIELDED text (one per cassette key): **17**, expected about **USD 0.0043** at the earlier runs' average cost per call.
This script's cap: 30 calls or USD 0.05 (MAX_CALLS / MAX_USD). The cap covers the calls needed.

| task | model | live calls | cases | most calls in one case | USD per call (earlier runs) | expected USD | per-call figure from |
|---|---|---|---|---|---|---|---|
| enquiry | claude-haiku-5-5 | 17 | 17 | 1 | 0.000255 | 0.0043 | 275 earlier calls (usage logs) |
