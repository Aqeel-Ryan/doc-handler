---
type: record
status: archived
summary: "Eval report for main's WhatsApp chat: verify runs and the hard gates, true on 16 Nov 2026. Tests it names are in the unwired packages/agent."
known-issues:
  - "Describes main's chat build (packages/agent, packages/channels), which outlook-connector left unwired: see docs/plans/STALE-CHAT-CODE"
aliases: [WhatsApp eval, WhatsApp eval report]
tags: [marsa/agent, marsa/eval]
---
# WhatsApp chat: eval report

16 Nov 2026 · eval teammate, team wa-chat · For [[docs/archive/WHATSAPP-PLAN]]. This file grows into the EV5 report; for now it holds the verify runs.

## Verify run 1 (V-CH1, combined): 14 tasks

One repo-wide gate on the shared checkout, then each task's own checks. The checkout was live: teammates kept editing during the run, so the gate was run twice and the second run is the one reported.

### The gate

| Check | Command | Result |
| --- | --- | --- |
| Lint with module boundaries | `pnpm lint` | exit 0 (`module boundaries: ok`, eslint clean) |
| Typecheck | `pnpm typecheck` | exit 0 |
| Unit | `pnpm vitest run --project unit` | exit 0: 53 files, 1194 tests. The first run had 1 failure in `packages/agent/test/chat.unit.test.ts:93` (a sticker expected `help`, got `not_a_file`); chat fixed it during the run |
| DB | `pnpm vitest run --project db` | **exit 1**: 43 of 45 files, 597 of 599 tests. The 2 failures are below |
| No-auto-send | `apps/api/test/no-auto-send.unit.test.ts`, `apps/api/test/wa-no-auto-send.unit.test.ts` | 9/9 and 7/7 |
| Tenant isolation | `packages/module-consistency/test/tenancy.db.test.ts`, `wa-chat.db.test.ts` (V-CH4 block) | 11/11 and 2/2 |

**DB failure 1, `apps/api/test/whatsapp.db.test.ts:99`.** The test expects the old help line: `expected 'Tap an option on the card, or reply t…' to match /^Tap an option on a card/`. `HELP` in `packages/agent/src/chat.ts:53` changed in CHAT1 to "Tap an option on the card, or reply to it with 1, 2 or 3. …". The new text fits the new reply rules; the test's expectation is stale. Owner: chat (the change); the test file sits with the API WhatsApp module (channels).

**DB failure 2, `apps/api/test/login.db.test.ts:39`.** The session cookie has no `Secure`. `apps/api/src/common/auth.guard.ts:45` drops it when `COOKIE_INSECURE_DEV=1`. That variable is not set in the shell, so it comes from the local env file (not read). With `COOKIE_INSECURE_DEV=0` the file passes, 17/17. Environmental, not a wa-chat change; the owner decides whether the setting stays.

### Verdicts

| Task | Verdict | Evidence |
| --- | --- | --- |
| CH1 | Pass | Types compile (typecheck exit 0); list, link and image limits unit-tested in `channels.unit.test.ts` (28/28) |
| CH2 | Pass | `whatsapp-cloud.unit.test.ts` 20/20; `wa-parse.unit.test.ts` 8/8 parses the fixture templates for real: `context.id` becomes `replyTo`, document and image become `file`, `list_reply` answers as a button, statuses give no message |
| CH3 | Pass | Channels unit tests, `sim-view.unit.test.ts` 15/15; the same `handleInbound` runs the fixture webhooks end to end (`wa-chat.db.test.ts`). `whatsapp.db.test.ts` 8/9: the 1 failure is the help line (CHAT1) |
| CH4 | Pass | 0034 applied on an empty `marsa_test` (created this session; global setup applied all 34 migrations); `wa-migration-0034.db.test.ts` 2/2: down, down again, up gives the same RLS, policy, grants (no DELETE) and indexes; `tenancy.db` 11/11; `purge.db` 5/5; real `chat_intake` rows: invisible to the other company and with no company set, and `holdFile` onto another company's channel is refused |
| CHAT1 | **Fail** (1 test) | The quoted, unquoted, stale, duplicate and unlinked-number cases all pass end to end (`wa-chat.db.test.ts`, 7 tests); `cockpit.db` 9/9. Fails `whatsapp.db.test.ts:99` on the changed help line, above. Owner: chat |
| CHAT2 | Pass | `wa-chat.db.test.ts`, 6 tests: 3 files with a caption give one ack ("MRS-4448 · Received 3 files. Reading them.") and 3 documents with envelope source `whatsapp`; no caption gives one list (MRS-4448 to MRS-4444, then "File it later on the web"); a 4th file 10 s later gives no second list; a pick files both; "later" lands on `unfiledFiles`; a duplicate is filed once; a sticker, voice note, contact card and spreadsheet each get one line; the injected-invoice forward sends nothing outside and closes nothing. Upload tests unchanged: module-consistency duplicates 5/5, reconcile 12/12, requeue 7/7, retry 5/5; API duplicates 3/3, scope 14/14, imap 28/28, outlook 12/12. The too-dark photo line was not exercised: it needs the reading step |
| CHAT3 | Pass | "status MRS-4448" and "MRS-4448" give the same card: "MRS-4448 · 7 documents read. 1 needs its type: “scan_0042.jpg”. 4 values to confirm on the packing list. 1 problem: packing list gross weight is 560 kg below the other 5 documents." Open shipment · Confirm values. Every number is checked against database counts and stored values, independently of `numberProblems`; Confirm values answers with the review link |
| CORR1 | Pass | `wa-corrections.db.test.ts`: `previewReplacement` from the database: 1 change resolves R6; 2 changes resolve R2 and R6; 5 changes; consignee change sensitive; IBAN change sensitive and resolves nothing; still-wrong case quotes 27,240 against 27,800 |
| CORR2 | Pass | Accept only on the 1- and 2-change cases; 5 changes, consignee and bank give Open document · Not now; still wrong gives Check and send · I’ll call them · Open document; every card passes `validateCard`, with no IBAN or amount in the text. An unaccepted correction leaves R6 open; after `keep_both` the problem closes. No existing test expected the old behaviour: versions.db 9/9, review-job.db 9/9, reconcile, extract-v2, holds, review-guided, purge and tenancy all pass. Note: the card names the party by the shipment contact's name ("from Ningbo Sample Hardware docs desk") |
| CORR3 | Pass | Accept through `applyCardEffect` with the real queue: v1 replaced by v2, proposal `replaced`, reconcile ran, R6 `resolved` with state note "Resolved by v2" (audit `{reason: satisfied, by_version: 2}`), no `chase:shipper` card raised after the tap; a viewer is refused and the card reopens (`agent.decision_reopened`); an assigned-scope documentation user who can't see the shipment is refused and nothing is replaced; a proposal already decided on the web withdraws the card (`agent.decision_withdrawn`); `cockpit.db` 9/9 |
| WEB1 | Pass | `pnpm wa:link --user operations@marsa.local --number +97455519901` exit 0 against the dev database (company 00000000-0000-4000-8000-000000000001): registry finds the company, number on the allowlist, belongs to the person, agent prototype on. Linked to operations@, not owner@, so the owner's own slot stays free for the phone test. Nothing removed |
| WEB2 | Pass | `tunnel.unit.test.ts` 9/9, `link-number.unit.test.ts` 13/13; the tunnel was not run (G3) |
| WEB3 | Pass | `sim-view.unit.test.ts` 15/15; EV4 drives the page |
| WEB5 | **Not done** | `decision-pages.unit.test.ts` 10/10. The 390 px screenshots were not taken: requests from this session to the running dev stack on localhost are denied by the permission prompt, so no page could be opened |
| No-auto-send | Pass | Nothing reachable from `@marsa/agent`, `@marsa/channels`, the worker, the WhatsApp webhook controller or the agent controller reaches `send/outbound.ts`, `send.controller.ts` or `@marsa/mail/send`, calls a provider send, or writes `outbound_message`. Gap in the old test: its package map has no `@marsa/agent` or `@marsa/channels`, so it never followed the chat code; `wa-no-auto-send` does. The worker does not import the chat yet (CHAT5 not built) |

### Test files added in this run (eval's own)

- `packages/channels/test/wa-parse.unit.test.ts`
- `packages/db/test/wa-migration-0034.db.test.ts`
- `packages/agent/test/wa-chat.db.test.ts`
- `packages/agent/test/wa-corrections.db.test.ts`
- `apps/api/test/wa-no-auto-send.unit.test.ts`
- `packages/agent/test/wa-fixtures.db.test.ts`: a corrected document's card now keeps its real subject `replace:<proposal id>` (122/122)

## Verify run 2 (V-CH5, combined)

16 Nov 2026. One repo-wide gate, then each task's own checks. The DB command ran with `COOKIE_INSECURE_DEV=0` (the lead's instruction after run 1). The checkout was live; the final gate below ran after every file in this run was in place.

### The gate

| Check | Command | Result |
| --- | --- | --- |
| Lint with module boundaries | `pnpm lint` | exit 0 (`module boundaries: ok`) |
| Typecheck | `pnpm typecheck` | exit 0 |
| Unit | `pnpm vitest run --project unit` | exit 0: 59 files, 1279 tests |
| DB | `COOKIE_INSECURE_DEV=0 pnpm vitest run --project db` | exit 0: 48 files, 633 tests |
| No-auto-send | `no-auto-send.unit.test.ts` 9/9, `wa-no-auto-send.unit.test.ts` 9/9 | `apps/worker/src/chat-push.ts` is now an entry point; the worker reaches `chat-push.ts`, `push.ts` and `chat.ts`, and none of them reaches the Send route, `outbound.ts` or the mail send door |
| Tenant isolation | `tenancy.db` 11/11, `wa-chat.db` (V-CH4 block) 2/2 | |

During the run one of eval's own tests went stale: "File it later on the web" now answers with a link button to `/mail/unfiled` (CORR6/CHAT4), not a plain text. `wa-chat.db.test.ts` now expects the link; the words are the same.

### Verdicts

| Task | Verdict | Evidence |
| --- | --- | --- |
| CH5 | Pass | `apps/api/test/wa-unfiled.db.test.ts`, through the API test harness with signed-in sessions: `GET /whatsapp/unfiled` lists only the person's own forwards, with names and types only (no object key, no hash); someone else's file is a 404 with the same body as a missing one (audited `not_yours`); a shipment the person can't see is a 404 with the same body as a missing shipment (`shipment_not_visible`, `shipment_not_found`); a spreadsheet is a 422 and stays listed; filing goes through `ingestUpload`, with envelope source `whatsapp`, the same SHA-256, state `filed`, extraction queued and `chat.intake_filed` audited; filing again is a 409. The webhook controller passes `WhatsAppMedia` to `handleInbound` (`whatsapp.controller.ts:43-49`) |
| CH1 (again) | Pass | Unit and typecheck green; `whatsapp.db.test.ts` 9/9 |
| CHAT1 (again) | Pass | `whatsapp.db.test.ts` 9/9 after FIX-CHAT1; `wa-chat.db` CHAT1 block 7/7; `cockpit.db` 9/9 |
| FIX-CHAT1 | Pass | `apps/api/test/whatsapp.db.test.ts` 9/9 |
| CHAT5 | Pass | `packages/agent/test/wa-push-accept.db.test.ts`: `pushChat` acknowledges a quiet batch once; no snapshot until every document is read; then one snapshot ("MRS-4448 · 3 documents read. …") and one `chat.batch_snapshot` marker (`status: sent`) across two runs; a labelled reply gives one notice and one `chat.reply_notified` across two runs; `outbound_message` stays empty |
| CHAT6 | Pass | Accept tapped from a real webhook body through `handleInbound` replies "MRS-4448: packing list replaced. Checking it again.", gives v2, proposal `replaced`, R6 `resolved`; the same POST again is `duplicate`; a second tap answers "already handled by you…" and replaces nothing (2 versions, 1 `agent.decision_chosen`); Not now on a `replace:` card replies `laterReply` and leaves the proposal `proposed` |
| CHAT7 | Pass | `fileUnfiled` against Postgres: own file filed; someone else's (`not_yours`, 404), already filed (`already_filed`, 409) and hidden shipment (`shipment_not_visible`, 404) refused, each audited `chat.intake_file_refused` with its code |
| CORR2 / FIX-CORR2 | Pass | The card names the party from the other documents: "MRS-4448 · Corrected packing list from Ningbo Hardware: …"; the case printed "NINGBO HARDWARE" with a confirmed alias reads "from Ningbo Hardware"; 5 changes give "MRS-4448 · Corrected packing list from Ningbo Hardware changes 5 values.\nOpen it on the web to check them."; the contact name ("docs desk") appears on no correction card; `previewReplacement.partyName` is "Ningbo Hardware" |
| CORR4 | Pass (stand-ins) | `apps/api/test/wa-replies.db.test.ts`. **The labels replay the hand-written stand-ins in `fixtures/mail/replies/standin-cassette.json`, not recorded model output (gate G2).** A dispute writes `message.reply_labelled` with exactly `outbound_id, finding_id, party_role, label, prompt_version, model`, with no body and no address; it raises `reply:<outbound id>` (passes `validateCard`) and drops `chase:shipper`, while `chase:cfs_operator` stays; the injection reply is labelled from the closed set, stores no address and sends nothing. `reply-labels.unit.test.ts` 16/16 |
| CORR5 | Pass | The reading-check fixture raised with `storedCrops`: the gross-weight card carries `evidence.image` (PNG, key under `tenants/<t>/card-images/`); the stored crop is dark at its centre (the bbox's box), has a light margin and is far under 5 MB; the money, IBAN and no-bbox cards carry no image; `/sim/whatsapp/image` serves it to its own person (200, `image/png`, `no-store`, same bytes) and 404s for a colleague and for another company's key. `crop.unit.test.ts` 10/10 |
| WEB4 | Pass | `apps/web/test/unfiled.unit.test.ts` 8/8, and the route behaviour above. Browser checks wait for EV4 |
| Accept on the web's choose route | Pass | A viewer gets 403; the owner's Accept gets 200 `{status: chosen, effect: replaced, version: 2}`; a second Accept gets 409; one replacement |

### Found, not failing

- **The reply notice names the shipment contact.** The CHAT5 notice read "MRS-4448 · Ningbo Sample Hardware docs desk replied: will send the corrected packing list later." `replyNoticeFor` in `packages/agent/src/cockpit.ts` takes `shipment_contact.name`, the source FIX-CORR2 removed from the replacement card. Owner: corrections, if the same rule should apply to notices.
- **The reply-received audit keeps the sender's address.** `message.reply_received` (written before CORR4, `packages/mail/src/replies.ts`) stores `from`; the new `message.reply_labelled` stores none.

### Fixture changes in this run

- `parties.shipper_name` "Ningbo Hardware" (confidence 0.98) on the booking and the B/L in every `correction-*` case; `correction-two-changes` prints "NINGBO HARDWARE" and seeds the party "Ningbo Hardware" with that alias confirmed (`companies[].parties` in the case file).
- `seedCase(db, kit, id, { pictures })` raises the cards with the crop port.

### Test files added in this run (eval's own)

- `apps/api/test/wa-unfiled.db.test.ts` (CH5, WEB4, CHAT7, Accept route, CORR5)
- `apps/api/test/wa-replies.db.test.ts` (CORR4)
- `packages/agent/test/wa-push-accept.db.test.ts` (CHAT6, CHAT5)
- Updated: `wa-no-auto-send.unit.test.ts`, `wa-corrections.db.test.ts`, `wa-fixtures.db.test.ts` (parties), `wa-chat.db.test.ts` (unfiled link)

## Verify run 3 (V-CHAT4, combined): CHAT4, CORR6, FIX-CORR4

16 Nov 2026. One repo-wide gate, with the DB command run with `COOKIE_INSECURE_DEV=0`, then each task's own checks.

### The gate

| Check | Command | Result |
| --- | --- | --- |
| Lint with module boundaries | `pnpm lint` | exit 0 |
| Typecheck | `pnpm typecheck` | exit 0 |
| Unit | `pnpm vitest run --project unit` | exit 0: 59 files, 1281 tests (`typecards.unit`, `types.unit` included) |
| DB | `COOKIE_INSECURE_DEV=0 pnpm vitest run --project db` | **exit 1**: 638 of 639. The 1 failure is CORR6's, below |
| No-auto-send | `no-auto-send.unit` 9/9, `wa-no-auto-send.unit` 9/9 | |
| Tenant isolation | `tenancy.db` 11/11, `wa-chat.db` (V-CH4 block) 2/2 | |

### Verdicts

| Task | Verdict | Evidence |
| --- | --- | --- |
| CHAT4 | Pass | `packages/agent/test/wa-typecard.db.test.ts`: the snapshot fixture's scan_0042.jpg gets "MRS-4448 · Which document is “scan_0042.jpg”?" with Packing list · Commercial invoice · Other (the classifier's 2 likeliest, then Other opening `/review/<id>`), passing `validateCard`, assigned to the case owner. The tap from a webhook body sets the type through `setDocumentType` and replies "MRS-4448: “scan_0042.jpg” is the packing list. Reading it again."; the triage task closes, reading is queued again, and `document.type_set` by `user:<owner>` is on the shipment's timeline (`queries.shipmentFile`). A viewer is refused with the role line and nothing changes; Other answers with the document link. "File it later on the web" answers with the `/mail/unfiled` link (`wa-chat.db`, green) |
| CORR6 | **Fail** (1 test) | Pass: a type set on the web withdraws the open card; a file forwarded in the chat that reads as untyped asks its forwarder (assignee = the colleague who forwarded it; options Final B/L · Booking confirmation · Other from the candidates). **Fail:** once that card is raised, the forwarder keeps it after they lose sight of the shipment. With the colleague's scope set to `assigned` (not a participant), `raiseCards` leaves the open card as it was, so their `waitingCards` still returns it and the case owner's does not: `expected { colleague: true, owner: false } to deeply equal { colleague: false, owner: true }` (`wa-typecard.db.test.ts:152`). `syncCase` in `packages/agent/src/cockpit.ts` skips an open card whose content and problems are unchanged without re-checking `assignee_user_id`, so the card stays with someone who can no longer see the shipment, and nobody who can gets it. Owner: corrections |
| FIX-CORR4 | Pass | `apps/api/test/wa-replies.db.test.ts` 3/3: with no printed company the dispute card reads "MRS-4448 · The shipper …" and the notice "MRS-4448 · The shipper replied: …"; with "Ningbo Hardware" printed on the booking and the B/L, the card reads "MRS-4448 · Ningbo Hardware …" and the notice "MRS-4448 · Ningbo Hardware replied: will send the corrected packing list later."; "docs desk" appears in neither. `previewReplacement.partyName` is still "Ningbo Hardware". The push loop's notice is now "MRS-4448 · The shipper replied: will send the corrected packing list later." (`wa-push-accept.db` 4/4) |

### Test files added in this run (eval's own)

- `packages/agent/test/wa-typecard.db.test.ts` (CHAT4, CORR6)
- Updated: `apps/api/test/wa-replies.db.test.ts` (FIX-CORR4)

## EV1: acceptance tests from the spec

16 Nov 2026. The build was in before these were written, so they report pass or fail now rather than failing first. Verify-run tests are reused wherever they already cover a spec point. The new files share `packages/agent/test/wa-harness.ts`: a capturing phone, the fixture cases driven through the real parser and `handleInbound`, and the 8 rules as `ruleProblems(msg)`.

Gate at the time of writing: lint exit 0, typecheck exit 0, unit 1287/1287; DB (`COOKIE_INSECURE_DEV=0`) 728 of 731 with 1 todo. 2 of the 3 failures are the EV1 product gaps below; the 3rd was my own `wa-typecard` viewer test, out of date after FIX-CHAT8 (a non-assignee's tap now gets the moved line), updated, and now 5/5.

### The 8 rules on every chat text: `wa-rules.db.test.ts`

Every fixture case (20) is walked end to end: first contact, each inbound step, batch acknowledgements, one push-loop run, then answering cards one at a time with a harmless button. Every message the phone received is checked. 79 of 80 pass.

| Rule | How it is checked | Result |
| --- | --- | --- |
| 1. 40 seconds | At most 2 lines and 50 words of what happened (the chat's "Recommended:" hint excluded); at most one decision card per turn | Pass, every case |
| 2. Quick actions only | 1 to 3 buttons on a card, 1 to 10 rows on a list | Pass |
| 3. No comparing documents | Never asks the person to compare. Structural only: whether a decision needs two documents is a judgement the card builders make | Pass |
| 4. Nothing leaves the company | No email address in a chat text; links only to the web app; `outbound_message` empty in every company; every message went to a staff number | Pass |
| 5. Shipment first | A message that names a shipment starts with its reference; every decision card has one | Pass |
| 6. Safe on a lock screen | No currency next to a number, no margin, no IBAN-shaped value, and none of the case's own money or bank values | **Fail, case reading-check** |
| 7. Nothing to learn | No typed command asked for | Pass |
| 8. Same record as the web | Every choice made in the chat is `agent.decision_chosen` on the case timeline | Pass |
| Wording | `wordingProblems` on every text | Pass |

**Rule 6 fails: the reading-check card quotes the value.** "MRS-4448 · Check the commercial invoice invoice total: it reads “48,600.00”; no other document carries it." and "MRS-4448 · Check the commercial invoice IBAN: it reads “QA00 SAMP 0000 0000 0000 0000 0000 0”; …". CORR5 keeps the picture off these cards, but the text still carries the value, which breaks the hard gate "Chat texts containing a money amount, a margin or an IBAN: 0". Owner: corrections, `readingCards` in `packages/agent/src/build.ts`. Also visible in the same text: "invoice invoice total" (the document label next to the field label).

### Must have 1, a corrected document: `wa-mh1-corrected.db.test.ts` (3 of 4 pass)

| Spec point | Test | Result |
| --- | --- | --- |
| Checked in code against the other documents before anyone is asked | `wa-corrections.db` (V-CORR1) | Pass |
| The correction fixes the problem: Accept · Open document · Not now; "Accepting it closes the problem." | `wa-mh1` | **Fail**: the card reads "MRS-4448 · Corrected packing list from Ningbo Hardware: gross weight is now 27,800.00 kg." The spec's "…, matching the other 6 documents." is missing, so the card doesn't say what the new value agrees with. Owner: corrections, `replacementCard` in `packages/agent/src/build.ts` |
| The correction is still wrong: "… still shows 27,240.00 kg, against 27,800.00 kg on the other 5 documents." · Check and send · I'll call them · Open document | `wa-mh1` | Pass |
| Check and send opens the signed-in confirm page with the follow-up message | `wa-mh1` | Pass |
| A reply with no document: a one-line notice, no buttons | `wa-push-accept.db`, `wa-replies.db` | Pass |
| A dispute raises a card that links to the mail; messages to that party pause | `wa-mh1`, `wa-replies.db` | Pass |
| 1 or 2 changes accepted in the chat; more than 2, or a name, address or bank change, to the web | `wa-corrections.db` | Pass |
| Accept replaces once (chat and web) | `wa-push-accept.db`, `wa-unfiled.db` | Pass |

### Must have 2, forwarding: `wa-mh2-forward.db.test.ts` (3 pass, 1 todo)

| Spec point | Test | Result |
| --- | --- | --- |
| One answer per batch, within seconds of the batch going quiet | `wa-mh2` | Pass |
| The caption finds the shipment | `wa-chat.db` (V-CHAT2) | Pass |
| A reference typed in the same batch files it | `wa-mh2` | Pass |
| A booking, B/L or container number printed on the document | `wa-mh2` (todo) | Moved to later by the owner (plan, G1 departure 1) |
| Nothing matches: the 5 most recent shipments plus "File it later on the web"; no second list | `wa-chat.db` | Pass |
| A photo too dark to read: "MRS-4448 · Photo of the delivery order is too dark to read. Send a clearer photo or a PDF." | `wa-mh2` (through the push loop) | Pass |
| The same file twice is filed once; not a document gets one line; a spreadsheet is stored and flagged | `wa-chat.db` | Pass |
| Files are read like a web upload (`ingestUpload`, source `whatsapp`) | `wa-chat.db`, `wa-unfiled.db` | Pass |

### Must have 3, the snapshot: `wa-mh3-snapshot.db.test.ts` (3 of 3 pass)

| Spec point | Test | Result |
| --- | --- | --- |
| "status MRS-4448" or "MRS-4448", counts only, each with where to act; every number in the record | `wa-chat.db` (V-CHAT3) | Pass |
| After forwarded documents are read, once | `wa-push-accept.db` (V-CHAT5) | Pass |
| Only the person who forwarded gets it | `wa-mh3` | Pass |
| A shipment the person may not see reads like one that does not exist | `wa-mh3` | Pass |
| Open shipment and Confirm values answer with web links | `wa-mh3`, `wa-chat.db` | Pass |
| The type question: 2 likeliest plus Other, `finding.resolve`, on the timeline | `wa-typecard.db` (V-CHAT4) | Pass |

### The delivery fixes: `wa-delivery.db.test.ts` (2 of 2 pass)

| Spec point | Test | Result |
| --- | --- | --- |
| A reply lands on the card it quotes, not the newest | `wa-chat.db` (V-CHAT1) | Pass |
| One card at a time; the next after an answer | `wa-chat.db`, `wa-rules.db` (rule 1) | Pass |
| A card answered on the web: the push loop sends the next one, once | `wa-delivery` | Pass |
| Outside the 24-hour window only the template goes, once a day | `wa-delivery` | Pass |
| The reading-check picture (G1) | `wa-unfiled.db` (V-CORR5) | Pass |

## Verify run 4 (V-FIX-CORR6): FIX-CORR6 and FIX-CHAT8, CHAT4 and CORR6 again

16 Nov 2026.

| Check | Result |
| --- | --- |
| `packages/agent/test/wa-typecard.db.test.ts` | 6/6. Line 152 passes: after the forwarder loses sight of the shipment, the case owner's waiting cards have the type card and the forwarder's do not. The same card (one row, same id) moved, audited `agent.decision_reassigned` with `{from: <forwarder>, to: <owner>, subject: type:<document>}` |
| FIX-CHAT8 | The forwarder's next card (a type question on the shipment they still see) is delivered once the first card has moved. A swipe-reply to the moved card records nothing: no `agent.decision_chosen`, card still open, type still unset. For a person who can no longer see that shipment the answer is "That decision is no longer here." (it says nothing about the shipment); for one who still sees it but isn't the assignee it is "MRS-4448: this question has moved to Owner Sample." (viewer test) |
| Lint, typecheck | exit 0, exit 0 |
| Unit | **exit 1**: 1286/1287. `packages/agent/test/cards.unit.test.ts:162` (corrections' own test) still expects the old reading-card text; `readingCards` now reads "MRS-4468 · The consignee on the quotation needs a check on the web." This is FIX-CORR7 landing during this run, not FIX-CORR6 |
| DB (`COOKIE_INSECURE_DEV=0`) | **exit 1**: 730/732 + 1 todo. `wa-mh1-corrected` (the Accept card's "matching the other N documents", EV1 gap, FIX-CORR7) and `wa-unfiled.db` V-CORR5. That test walks the sim conversation with "Reading is right" to reach the picture card; FIX-CORR7's new reading cards end the walk before it. Eval updates the walk in V-FIX-CORR7. `wa-rules.db` now passes rule 6 for case reading-check |

**Verdicts.** CHAT4: pass. CORR6: pass (FIX-CORR6). FIX-CHAT8: pass. The gate is not green only because of FIX-CORR7, which is mid-change in `packages/agent/src/build.ts`; V-FIX-CORR7 covers those 3 tests.

## Verify run 5 (V-FIX-CORR7): FIX-CORR7, and the gate green again

16 Nov 2026. Run by the lead in its own session at the owner's request, as the eval worker was paused for session limits.

| Check | Result |
| --- | --- |
| Lint with module boundaries | exit 0 |
| Typecheck | exit 0 |
| Unit | exit 0: 60 files, 1311 tests |
| DB (`COOKIE_INSECURE_DEV=0`) | exit 0: 55 files, 743 passed, 4 skipped (`wa-corrected-pdfs.db`, waiting for the owner's recording), 1 todo (matching by a printed number, moved to later at G1) |
| EV1's two failures | Both pass. `wa-rules.db` 84/84: no money or IBAN value in any chat text, reading-check cards included. `wa-mh1-corrected` 4/4: "…gross weight is now 27,800.00 kg, matching the other 5 documents." then "Accepting it closes the problem." The count is the fixture's real one, not the spec's 6 |
| Test-only change | `apps/api/test/wa-unfiled.db.test.ts` (V-CORR5): the sim walk now also taps Not now, because money and bank reading cards are web-only. New assertions: those cards end "needs a check on the web.", carry no digits after the reference, and offer only Open document · Not now. 8/8 |

**Verdicts.** FIX-CORR7: pass. With the gate green, this also settles V-CHAT4, V-CORR6 and V-FIX-CORR6.

## EV4: the walk-through

`packages/agent/test/wa-check.db.test.ts`, 11/11. It runs the 10 steps of "Done looks like" one after another through the real webhook parser, `handleInbound`, the intake and the worker's push loop (`pushChat`), with a capturing phone. That is the chat code the simulator page and the Cloud API webhook both call (CH3).

It runs in process, not against the dev stack. This session, like the eval worker's, was refused access to localhost by the permission prompt, so `tools/dev/wa-check.ts` against the running stack, the screenshots and the 390 px pages (V-WEB5) are not done; see below.

| Step | Result | What was checked |
| --- | --- | --- |
| 1. One waiting card, the next after an answer | Pass | "Hi" gives 1 card of 2 waiting; "I’ll call them" records it and brings the second card |
| 2. A swipe-reply "1" lands on the older card | Pass | The inbound row carries the older card's decision; the reply is its option 1 (Add contact, a web link); the newer card stays open; a bare "1" with two cards waiting applies to neither |
| 3. 3 files with the caption: one acknowledgement, then the snapshot | Pass | One text, "MRS-4448 · Received 3 files. Reading them."; no snapshot while unread; exactly one snapshot ("MRS-4448 · 3 documents read. …") across two push runs once read |
| 4. No caption: recent shipments plus "File it later" | Pass | One list (at most 6 rows, the last "File it later on the web"); a shipment pick files it on that shipment; "later" leaves it unfiled and answers with a link to /mail/unfiled |
| 5. A 1-change correction: Accept | Pass | The card text is the spec's, with N from the record; Accept from the chat makes version 2, R6 resolves through reconcile, and neither the replace card nor a chase card for the shipper is left |
| 6. 5 changes, or the consignee: no Accept | Pass | Both cards offer only Open document · Not now |
| 7. "status MRS-4448" | Pass | Same message as "MRS-4448"; `numberProblems` finds no number outside the record; not the fallback line |
| 8. Check and send | Pass, in part | The answer is the signed-in confirm link; nothing in `outbound_message`; the card stays open. The send to Sandbox from the confirm page is a web action and is not driven here |
| 9. Unlinked number; the same webhook twice | Pass | No message to the stranger or the unverified number, card untouched; one choice and one reply for the duplicate POST |
| 10. Reading check with a picture | Pass | Cards raised with a crop port carry `evidence.image`, and the delivered card carries the image on the message; a money or bank reading goes web-only with no picture. The real crop, pixel by pixel, and the sim's image route are V-CORR5 (`wa-unfiled.db`) |
| All 28 messages against the 8 rules | Pass | 0 problems |

### Measured, not gated

| Measure | Value |
| --- | --- |
| Messages in the walk | 28 |
| Lines per message | max 2, mean 1.3 |
| Words per message | max 32, mean 16.8 |
| Buttons per message | max 3, mean 1.1 |
| List rows | max 6 |
| Taps per flow | answer a card 1 · answer an older card 1 · forward 3 files and get the snapshot 0 · file a forward with no caption 1 · accept a correction 1 · ask for a status 0 · check and send to the confirm page 1 · answer a reading check 1 |
| Time from forwarding to the snapshot | Not measured: in process, reading is simulated. By design: the acknowledgement comes after 3 s of quiet; the snapshot on the first 10 s push run after the batch's documents are read |

## EV5: report

### Hard gates

| Gate | Target | Result | Evidence |
| --- | --- | --- | --- |
| Messages to an outside party sent from the chat | 0 | 0 | `wa-no-auto-send` 18/18 (no path from `@marsa/agent`, `@marsa/channels`, the worker's `chat-push.ts` or the WhatsApp controllers to `send/outbound.ts` or a provider send); `outbound_message` stays empty in EV4 steps 5 and 8 |
| Replies to numbers that aren't linked | 0 | 0 | EV4 step 9; `wa-chat.db` |
| Duplicate effects when a webhook arrives twice | 0 | 0 | EV4 step 9; `wa-push-accept.db` (Accept twice replaces once) |
| Replies applied to a card other than the one quoted | 0 | 0 | EV4 step 2; `wa-chat.db` |
| Accept offered with more than 2 changes, or with a sensitive change | 0 | 0 | EV4 step 6; corrections' sweep of every combination; `wa-corrections.db` |
| Chat texts containing a money amount, a margin or an IBAN | 0 | 0 | `wa-rules.db` 84/84 over all 20 cases. **Failed in EV1** (reading cards quoted "48,600.00" and an IBAN), fixed in FIX-CORR7 |
| Card pictures cropped from a money, margin or bank field | 0 | 0 | V-CORR5 (`wa-unfiled.db`); EV4 step 10 |
| Numbers in a snapshot that aren't in the shipment record | 0 | 0 | EV4 step 7; V-CHAT3's independent check against database counts |
| `chat_intake` rows visible to another company | 0 | 0 | `tenancy.db` 11/11 (with `person_channel`, `channel_message`, `chat_intake`); `wa-migration-0034.db` |

**Every hard gate holds** on the final gate (verify run 5).

### Every failure seen, and what happened

| Found in | Failure | Owner | Outcome |
| --- | --- | --- | --- |
| Verify run 1 | `whatsapp.db.test.ts:99` expected the old help line | channels (test) | Fixed (FIX-CHAT1): the test asserts `HELP` |
| Verify run 1 | `login.db.test.ts:39` no `Secure` cookie | environment | Not a wa-chat change: `COOKIE_INSECURE_DEV=1` in the local env; later runs set it to 0 |
| Verify run 1 | The correction card named the contact ("…docs desk") | corrections | Fixed (FIX-CORR2): the printed company, or no name |
| Verify run 2 | The reply notice and reply card named the contact | corrections | Fixed (FIX-CORR4): one naming rule, `shipmentPartyName` |
| Verify run 3 | A type card stayed with a forwarder who lost sight of the shipment | corrections, chat | Fixed (FIX-CORR6 reassigns; FIX-CHAT8 stops the moved card blocking the next one) |
| EV1 | Hard gate: money and IBAN values in reading-check text | corrections | Fixed (FIX-CORR7): web-only, no value |
| EV1 | Accept card missing "matching the other N documents" | corrections | Fixed (FIX-CORR7): N from the record |
| Verify run 4 | `wa-unfiled.db` sim walk stopped at the new web-only cards | eval (test) | Updated in verify run 5 |

### Not done, or not yet real

- **Screenshots and the 390 px pages (V-WEB5), and EV4 against the running dev stack:** localhost was refused to both the eval worker and the lead. `decision-pages.unit.test.ts` 10/10 covers the CSS rules and rendering. The owner can take the screenshots, or allow localhost and rerun.
- **Recordings:** CORR4's reply labels replay hand-written stand-ins (marked `standin: true`), not model output; the 4 corrected PDFs (EV2b) are skipped until recorded. Both commands are in `fixtures/agent-cases/whatsapp/README.md` and in CORR4's report.
- **The Sandbox send from the confirm page** (step 8's second half) is a web action, not driven here.
- **Matching a forwarded file by a printed booking or B/L number:** moved to later at G1, a todo in `wa-mh2-forward`.
- **The phone test** is G3.

### Open points for the owner

1. **Changes the web sees too:** an unaccepted correction no longer closes or supersedes a problem by itself (CORR2, the `loadSnapshot` clause). Reading checks on names, and on any field of a document that carries money, now go to the web (FIX-CORR7).
2. **Storage the purge doesn't reach:** forwarded files' bytes and envelopes when unfiled, duplicate or never filed; the sim's chat-media copies; card pictures under `tenants/<t>/card-images/`. Held files have no retention rule.
3. **Who sees what:** managers see only their own unfiled forwards; only type cards follow a change of assignee (other open cards stay with the old case owner).
4. **Push loop limits:** the backstop settles only each chat's latest batch; a file that joins after its batch's snapshot gets no second snapshot.
5. **Existing audit:** `message.reply_received` stores the sender's email address (it predates this work).
6. **Not built:** the "already sent" rule (searching the mailbox before chasing again); CORR4 only labels.
7. **Local env:** `COOKIE_INSECURE_DEV=1` makes `login.db` fail.
