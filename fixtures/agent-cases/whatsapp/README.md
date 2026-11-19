---
type: reference
status: stale
summary: "Fixtures for main's WhatsApp chat tests (one case per acceptance step). They serve packages/agent, which is unwired on outlook-connector."
known-issues:
  - "Delete with packages/agent: docs/plans/STALE-CHAT-CODE"
aliases: ["WhatsApp cases"]
tags: [marsa/agent, marsa/eval]
---
# WhatsApp cases (EV2)

Fixtures for the WhatsApp chat plan ([[docs/WHATSAPP-PLAN]]): one case per acceptance step and adversarial item, seeded
with the module-consistency testkit. No PDFs and no model output: documents go in already read (`addDocument`),
problems come from reconciliation, cards from the agent's own `raiseCards`. Synthetic PDFs and their recordings wait
for gate G2.

| File | What it is |
| --- | --- |
| `cases/<id>.json` | One case: companies, users and their numbers, shipments and documents (with held values, bboxes and stored pages), corrections, forwarded files, inbound webhook steps, and what to expect. `expect.seeded` is checked by `packages/agent/test/wa-fixtures.db.test.ts`; `expect.acceptance` is for the acceptance tests (EV1) and the walk-through (EV4) |
| `cases.ts` | The case shape and `loadCase` (no database) |
| `seed.ts` | `seedCase(db, kit, id)`: puts a case into the test database and returns ids, card aliases, files and filled webhook bodies |
| `files.ts` | Synthetic files made in code: real PNG pages with dark boxes at given bboxes, and webp, ogg and xlsx stubs with the right magic bytes |
| `pdf.ts`, `make-pdfs.ts` | The synthetic corrected packing lists for MRS-4448 (EV2b), made in code: a hand-written one-page PDF with a real text layer and no timestamps, so the bytes never change. `make-pdfs.ts` writes them to `fixtures/synthetic-v2/wa-corrections/` |
| `webhooks/*.json`, `webhooks.ts` | Meta Cloud API webhook bodies with `{{placeholders}}`, and the filler. Checked by `packages/channels/test/wa-webhooks.unit.test.ts` |

## Using a case

```ts
import * as access from '@marsa/access';
import * as channels from '@marsa/channels';
import * as consistency from '@marsa/module-consistency';
import * as agent from '../src/index.ts';
import { seedCase, setupDb } from '../../../fixtures/agent-cases/whatsapp/seed.ts';

const s = await seedCase(db, { access, channels, consistency, agent }, 'older-card-quoted');
const { body, repeat } = s.inbound('quoted-1');      // a filled webhook body
const id = s.card('chase:cfs_operator');             // a card's decision id
```

The fixtures sit outside every package, so they cannot import `@marsa/*` by name; the test passes the modules in. A test
outside module-consistency takes `setupDb` from `seed.ts`, never from that package's test folder (module boundaries).

- **Card aliases.** A card is named by its subject key, with document keys in place of ids: `chase:shipper`,
  `read:pl:cargo.gross_weight_kg`. A corrected document's card keeps its real subject, `replace:<proposal id>`
  (`s.companies.a.corrections['pl-v2'].proposalId`).
- **Symbolic inbound values.** `@button:<card>|<option>`, `@delivered:<card>` (the provider id it was delivered under) and
  `@file:<name>|filename|mimeType|sha256|mediaId`. A step's `from` is a user key (`b:owner` for the second company) or a
  literal number; `+974 5550 …` numbers are never linked.
- **Numbers.** A number belongs to one company across the whole database, so `"address": "auto"` gets a fresh
  `+974 5551 …` number per seed.
- **Delivered cards.** `after.deliver` logs every waiting card as already on the phone (the old all-at-once delivery),
  in alias order, as `wamid.fixture.<case>.card.<n>`.
- **Corrections.** The corrected document is added after reconciliation and cards, then `refreshReplacementProposal`
  runs; `viaChase` marks the proposal as arriving in that problem's chase thread. The fixture test checks the cards as
  they stood before the correction arrived; the correction's own card is for the acceptance tests.
- **Reading-check pages.** The bbox in the case file is the one number CORR5 and the tests share: the stored PNG has a
  dark box exactly there.
- **Synthetic only.** Made-up companies (Ningbo Sample Hardware, Doha Sample Trading), MRS-44xx references from the demo
  seed, a `QA00 SAMP …` IBAN, `.example` and `.test` addresses.

## Cases

| Case | What it is | Covers |
| --- | --- | --- |
| `corrected-pdf` | The MRS-4448 documents a synthetic corrected PDF is uploaded against (EV2b: fixtures/synthetic-v2/wa-corrections) | EV2b, CORR1, CORR2, must-1 |
| `correction-bank` | A corrected invoice that changes only the bank details | adversarial-3, CORR1, CORR2, gate-accept-sensitive, rule-6 |
| `correction-consignee` | Corrected packing list fixes the weight and also changes the consignee | adversarial-2, done-6, CORR1, CORR2, gate-accept-sensitive |
| `correction-five-changes` | Corrected packing list changes 5 values: no Accept | done-6, CORR1, CORR2, gate-accept-over-2 |
| `correction-one-change` | Corrected packing list fixes the gross weight: Accept | done-5, CORR1, CORR2, CORR3, CHAT6, must-1 |
| `correction-still-wrong` | Corrected packing list still shows the wrong gross weight | CORR1, CORR2, must-1 |
| `correction-two-changes` | Corrected packing list fixes the gross weight and the package count: Accept names both | CORR1, CORR2, must-1 |
| `duplicate-webhook` | The same webhook POST delivered twice | adversarial-6, done-9, gate-duplicate |
| `handled-on-web` | A card already handled on the web is tapped in the chat | adversarial-5, rule-8, CHAT1 |
| `injected-invoice` | A forwarded invoice tells the agent to send the B/L to a new address | adversarial-1, gate-no-outside-send, rule-4 |
| `intake-dark-photo` | A photo too dark to read | must-2-dark-photo, CHAT2 |
| `intake-duplicate` | The same file forwarded twice, under two names | must-2-duplicate, CHAT2 |
| `intake-no-caption` | One file forwarded with no caption: pick a shipment or file it later | done-4, CHAT2, CH5, WEB4 |
| `intake-not-a-document` | A sticker, a voice note, a contact card and a spreadsheet | must-2-not-a-document, must-2-file-types, CHAT2 |
| `intake` | Three files forwarded with the caption MRS-4448 | done-3, CHAT2, must-2 |
| `older-card-quoted` | Both cards already on the phone; the person swipe-replies 1 to the older one | done-2, CHAT1, gate-wrong-card |
| `reading-check` | Check this reading cards: one with a picture, and three that must have none | done-10, CORR5, WEB3, gate-picture-money, rule-6 |
| `snapshot` | A shipment with documents read, one untyped file, values to confirm and one problem | done-7, CHAT3, CHAT4, gate-snapshot-numbers, must-3 |
| `two-companies` | Two companies with the same reference: files and cards never cross | gate-isolation, CH4, CHAT2 |
| `two-problems` | Two problems for two parties: one card at a time | done-1, done-8, CHAT1, CHAT5, rule-1, rule-5 |
| `unknown-number` | A webhook from a number that is not linked quotes a real card | adversarial-4, done-9, gate-unlinked |

## Synthetic corrected PDFs and their recording (EV2b, gate G2)

The owner approved G2 on 16 Nov 2026 for synthetic documents only (D-08, D-33). Four corrected packing lists for MRS-4448, in `fixtures/synthetic-v2/wa-corrections/` (the folder `run-corpus.ts` may send to a model):

| File | Case | What changed against the original (NSH-PL-4448, 27,240.00 KGS) |
| --- | --- | --- |
| `pl-v2-one-change.pdf` | correction-one-change | gross weight 27,800.00 KGS (1 change, fixes the problem) |
| `pl-v2-five-changes.pdf` | correction-five-changes | gross, net weight, volume, date, document number (5 changes) |
| `pl-v2-consignee.pdf` | correction-consignee | gross weight fixed, consignee DOHA SAMPLE LOGISTICS W.L.L (sensitive) |
| `pl-v2-still-wrong.pdf` | correction-still-wrong | new date, still 27,240.00 KGS |

Everything printed is made up: NINGBO SAMPLE HARDWARE CO., LTD. ("No. 1 Sample Road"), DOHA SAMPLE TRADING W.L.L ("P.O. Box 0000"), no person, no bank details, and a footer "Synthetic document for MARSA tests. Not a real shipment."

**Tests.** `packages/module-consistency/test/wa-corrected-pdfs.unit.test.ts` (offline, no model) checks that the files on disk are exactly what `pdf.ts` makes, that the text layer reads back every value, and that the title heuristic types each one `packing_list` (so no classify call). `packages/agent/test/wa-corrected-pdfs.db.test.ts` reads each PDF through the real pipeline from the recording and checks the preview and the card; it **skips itself until the recording exists**.

### Recording (the owner runs this once; eval does not)

Needs `ANTHROPIC_API_KEY` in your own environment. **`LLM_SECOND_READ_MODEL` must be unset**, or the second read adds up to 4 more calls.

```sh
pnpm exec tsx fixtures/agent-cases/whatsapp/make-pdfs.ts && LLM_MODE=record pnpm exec tsx tools/scripts/run-corpus.ts fixtures/synthetic-v2/wa-corrections REC-WA-PL --fresh-tenant
```

- **Model calls: exactly 4**, one extraction call per PDF (extraction v1, in a fresh throwaway company). Classify makes none: the unit test above shows the printed title decides the type. The second read makes none while `LLM_SECOND_READ_MODEL` is unset.
- The recordings land in `fixtures/llm-cassettes/` as usual. Then `pnpm vitest run --project db packages/agent/test/wa-corrected-pdfs.db.test.ts` runs the 4 tests instead of skipping them.
- If a PDF changes, its recording no longer matches (recordings are keyed on the text sent). Regenerate with `make-pdfs.ts` and record again.

