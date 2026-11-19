---
type: plan
status: archived
summary: "Build plan for the agentic WhatsApp chat (four workers plus an eval agent). Built and tested in the simulator on main; not wired on outlook-connector."
known-issues:
  - "Describes main's chat build (packages/agent, packages/channels), which outlook-connector left unwired: see docs/plans/STALE-CHAT-CODE"
aliases: [WhatsApp plan, WhatsApp implementation plan]
tags: [marsa/agent, marsa/plan]
---
# WhatsApp chat: implementation plan

> **Status (17 Nov 2026): WhatsApp is at a dead end for now.** The code is implemented and tested in the simulator, but we have no approval to set up the WhatsApp webhook, so the bot cannot receive messages from a real phone. **Telegram is working** and is the live chat channel ([[docs/archive/TELEGRAM-SETUP]]). Nothing below can be run on a phone until the approval comes through.

16 Nov 2026 · Aqeel Ryan · Builds [[docs/archive/WHATSAPP-USE-CASES]] (the spec) on top of [[docs/archive/AGENT-PROTOTYPE]] and D-42 to D-47 in [[docs/reference/DECISIONS]].

One team of Orca workers builds the three must-haves, the two delivery fixes and the picture on reading-check cards: four workers, each owning its own files, and one eval agent that writes the tests and decides when a task is done. Everything runs in the simulator first, then on the owner's phone with Meta's test number.

## Done looks like

The eval agent runs this script in the simulator, then the owner runs it on their phone. Every step must hold.

1. The owner texts the bot. One waiting card arrives, not all of them. Answering it brings the next one.
2. The owner swipe-replies "1" to an older card. The answer lands on that card, not the newest one.
3. The owner forwards 3 synthetic MRS-4448 documents with the caption "MRS-4448". One reply says "Received 3 files. Reading them." When all 3 are read, the status snapshot arrives.
4. The owner forwards a file with no caption. A list of recent shipments plus "File it later on the web" arrives. Picking a shipment files it there; picking "File it later" puts it on the web's unfiled list.
5. A corrected packing list arrives that fixes the gross weight (1 change). An Accept card arrives. Accept replaces the document, reconciliation closes the problem, and the card goes.
6. A corrected packing list that changes 5 values, or changes the consignee, gets a card with Open document and Not now, and no Accept.
7. "status MRS-4448" returns the snapshot. Every number in it exists in the shipment record.
8. Check and send opens the signed-in confirm page on the phone, and the send goes to Sandbox.
9. A message from a number that isn't linked gets no reply. The same webhook delivered twice has one effect.
10. A "Check this reading" card arrives with a picture of the printed value: a crop of that value's region on its page. The owner can answer it from the picture alone.

## Gate G1: what the owner confirmed (16 Nov 2026)

**The three open questions in the spec.**

| Open question | Owner's answer | What it changes in this plan |
| --- | --- | --- |
| Reading checks: picture, or web only | **Picture** | Task CORR5: a crop of the value's page region becomes the card's image. The card contract gets an optional image (CH1), the adapter and the simulator carry it (CH2, CH3), the simulator page shows it (WEB3) |
| Name, address or bank change: always to the web | **Yes**: no Accept button for those, even as the only change | CORR2 keeps the sensitive check |
| Creating a shipment from a typed instruction | Not in this plan: it belongs to the assistant phase | Nothing changes here |

**Where this plan departs from the spec.** The owner accepted all three as written.

1. **Matching a forwarded file by its printed numbers moves to later.** A file isn't read until it is on a shipment, the same as email today. So this plan matches by the caption, or by a reference typed in the same batch, and otherwise asks. Reading the booking or B/L number first needs extraction before filing, which is a bigger change.
2. **A new push loop in the worker.** On real WhatsApp nothing goes out until the person writes (`packages/agent/src/chat.ts:180`). The snapshot after a forward, and the next card after an answer, need a small loop in the worker that sends inside the 24-hour window.
3. **Labelling replies (the one-line notice for a reply with no document) is a stretch task.** It needs the Slice 2 classifier and new recorded model output (gate G2).

## The team

Five teammates and the lead. Teammates share this one checkout and one Docker stack, so each owns a set of files and touches nothing else: two workers editing the same file overwrite each other.

| Teammate | Owns these files | Builds |
| --- | --- | --- |
| **lead** (the session you start) | This plan, `docs/reference/DECISIONS.md` | Creates and assigns tasks, answers questions from the spec, asks the owner at each gate. Edits no product code. |
| **channels** | `packages/channels/**`, `packages/db/migrations/0034_*` and later, `apps/api/src/modules/whatsapp/**`, `apps/api/test/whatsapp.db.test.ts` (keeping it compiling; eval runs it), `apps/api/src/modules/agent/agent.controller.ts`, the `DOMAIN_TABLES` list in `packages/module-consistency/test/tenancy.db.test.ts` | Message types, the Cloud API adapter, media download, the simulator transport, the held-files table, API routes |
| **chat** | `packages/agent/src/chat.ts`, new `packages/agent/src/intake.ts`, `snapshot.ts` and `push.ts`, `packages/agent/src/index.ts`, `apps/worker/src/**`, the `source` and `envelopeId` inputs of `ingestUpload` in `packages/module-consistency/src/ingest/upload.ts` (CHAT2 only), their tests in `packages/agent/test/` | One card at a time, reply matching, file intake, the snapshot, the document-type question, the push loop |
| **corrections** | `packages/module-consistency/src/versions/**`, `packages/agent/src/build.ts`, `cockpit.ts`, `cards.ts`, new `effects.ts`, new `packages/platform/src/ocr/crop.ts`, the export lines for these files in `packages/module-consistency/src/index.ts` and `packages/platform/src/index.ts`, the pending-replacement filter in `loadSnapshot` (`packages/module-consistency/src/reconcile/run.ts`, CORR2 only), `packages/mail/src/replies.ts`, `packages/mail/test/reply-labels.unit.test.ts` and `fixtures/mail/replies/**` (stretch only), their tests | The replacement preview, replacement cards, what Accept does, the reading-check picture, reply labels (stretch) |
| **web-setup** | `apps/web/**`, `tools/scripts/wa-*.ts`, `tools/dev/wa-*.mjs`, the root `package.json` scripts, `docs/archive/WHATSAPP-SETUP.md`, `.env.example` | Number linking, the tunnel, the setup guide, the simulator page, the unfiled list, phone-width confirm pages |
| **eval** | Test files named `wa-*.unit.test.ts` and `wa-*.db.test.ts` in any `test/` folder, `fixtures/agent-cases/whatsapp/**`, `fixtures/synthetic-v2/wa-corrections/**` (EV2b), `tools/dev/wa-check.ts`, `docs/archive/WHATSAPP-EVAL.md` | Acceptance tests written first, the adversarial set, a verify task after every worker task, the simulator walk-through, the eval report |

**Rules for every teammate**

1. **Your files only.** If you need a change in someone else's file, ask the lead and describe the change; the lead passes it to the owner. Never edit it yourself. `packages/agent/src/index.ts` belongs to chat; ask for chat to add an export.
2. **Contracts first.** The interfaces below are agreed before work starts. Change one only after messaging the lead and every teammate who uses it.
3. **Plan before editing.** For each task, send the lead a plan of five lines or fewer with `orchestration ask`, then start once the lead answers. Questions about the spec, and change requests for another teammate's file, go to the lead the same way; the lead passes them on.
4. **Your checks only.** Workers run `pnpm --filter <your package> typecheck` and `pnpm vitest run --project unit <your test paths>`. Never `pnpm test:db` or `pnpm test`: the database tests share one test database and only eval runs them. Never start or stop the dev servers or Docker.
5. **New dependencies through the lead.** `pnpm-lock.yaml` is shared, so the lead approves each new package and only one `pnpm install` runs at a time.
6. **No git.** No commits, pushes, stashes, branch changes or resets. At the end the lead proposes commit groups and the owner approves them.
7. **No secrets.** Never read or edit `.env` or `.env.local`. If a value is needed, the lead asks the owner.
8. **Product rules stay.** Synthetic documents only (D-08, D-33). Sandbox stays on. No network calls in tests. Migrations are added, never edited, numbered from 0034. Every chat text passes `wordingProblems` in `packages/agent/src/cards.ts` and the rules in the spec.
9. **Done means verified.** A task is complete only when its eval verify task passes.

## Contracts agreed before work starts

These are sketches. Their owners write the real code in task CH1, CORR1 and CORR3.

**Messages** (channels owns them, in `packages/channels/src/types.ts`):

```ts
// Inbound: one new field and one new content type
interface InboundMessage {
  // ...existing fields
  replyTo: string | null;  // provider id of the message the person replied to (WhatsApp context.id), else null
}
type InboundContent =
  | /* existing: button, text, audio, other */
  | { type: 'file'; mediaId: string; filename: string | null; mimeType: string | null; caption: string | null };
// A list reply arrives as { type: 'button', id, title } with the row id, so chat handles lists and buttons alike.

// Outbound: two new types
type OutboundMessage =
  | /* existing: card, text, template */
  // card gains one optional field, for the reading-check picture (CORR5):
  //   image?: { objectKey: string; mimeType: 'image/png' | 'image/jpeg' }   // a stored crop; the adapter uploads it as the header image
  | { type: 'list'; text: string; button: string; rows: { id: string; title: string; description?: string }[] }
    // at most 10 rows; title ≤ 24, description ≤ 72, button ≤ 20 characters; checked in messageProblems
  | { type: 'link'; text: string; label: string; url: string };  // one URL button; label ≤ 20 characters

// Media: the same chat code reads a forwarded file from WhatsApp or from the simulator
interface MediaSource { fetch(mediaId: string): Promise<{ bytes: Uint8Array; mimeType: string | null }> }
```

**Held files** (channels owns the table `chat_intake`, migration 0034): one row per forwarded file that is waiting for a shipment. It holds the person's channel, the stored object key, the filename, the MIME type, the SHA-256, the caption, a batch key, a state (`held`, `filed`, `unfiled`, `rejected`), and the shipment and document once filed. Tenant RLS fails closed, and the table joins the isolation suite. The raw bytes go to object storage first, with an `ingest_envelope` row (source `whatsapp` is already allowed).

**Replacement preview** (corrections owns it, in `packages/module-consistency/src/versions/preview.ts`):

```ts
interface ReplacementPreview {
  proposalId: string; shipmentId: string; docType: DocType; partyName: string | null;
  changes: { path: string; label: string; before: string | null; after: string | null; unit: string | null }[];
  sensitive: boolean;                       // a party name, an address or bank details changed
  resolves: string[];                       // finding ids reconciliation would close
  stillOpen: { findingId: string; line: string }[];  // e.g. "still 27,240.00 kg against 27,800.00 kg"
}
function previewReplacement(deps: Deps, tenantId: string, proposalId: string): Promise<ReplacementPreview>;
```

**Card effects** (corrections owns `packages/agent/src/effects.ts`; chat calls it): a new option kind `accept`, with the proposal id in the card's evidence. `applyCardEffect(deps, tenantId, card, option, result, ctx)` runs what a chosen option does beyond recording it. Chat's `applyChoice` calls it for `accept` and `record`, and `replyFor` gets one line for `accept`: "MRS-4448: packing list replaced. Checking it again."

**Reading-check picture** (corrections owns `packages/platform/src/ocr/crop.ts`): `cropRegion(bytes, mimeType, page, bbox, { padding })` renders the page (`rasterisePdf` for a PDF, the image itself for a photo) and returns a PNG of the field's `bbox` (normalised 0 to 1, from the field row) with some margin, small enough for a WhatsApp header image (at most 5 MB). `build.ts` stores the crop in object storage under the tenant and puts its key on the card; a field with no `bbox` gets the card without a picture, as today. The agent package reaches the crop through a port in its deps, not by importing `@marsa/platform`.

## Tasks

The lead creates each task below as an Orca task in the run `wa-chat` with its dependencies, and assigns it to its owner. For every worker task, the lead also creates a verify task `V-<id>`, assigned to eval and depending on that task.

| ID | Owner | Task | Depends on | Done when |
| --- | --- | --- | --- | --- |
| CH1 | channels | The message contracts above (including the card's optional image), `MediaSource`, and the list and link limits in `messageProblems` | none | Types compile, limit checks unit-tested |
| CH2 | channels | Cloud API adapter: list and link payloads, and a card's image uploaded to Meta's media endpoint and sent as the header image; the webhook reads `context.id`, documents, images and list replies; media download (media URL, then the file, with the token) | CH1 | Payload and parser tests pass against sample Meta JSON; no network |
| CH3 | channels | Simulator transport: the sim inbound route accepts `replyTo` and a file; a sim `MediaSource` serves it by id; the conversation returns lists, links and card images (served by object key, with the person's own visibility) | CH1 | Unit tests pass; the same chat code runs on the simulator and the webhook |
| CH4 | channels | Migration `0034_chat_intake` with rollback, RLS, isolation-suite entry and store helpers | CH1 | Migration applies on an empty database; eval's isolation run passes |
| CH5 | channels | The webhook controller passes `MediaSource` to `handleInbound`; API routes for the unfiled list and for filing one file on a shipment | CH2, CH4, CHAT2 | Route tests pass, with the person's own visibility applied |
| CHAT1 | chat | One card at a time per channel; a reply that quotes a card answers that card; a bare 1, 2 or 3 applies only when exactly one card is open, otherwise "Reply to the card you mean, or tap its button."; a card already handled elsewhere says who handled it and when (rule 8; ask corrections for that field from `cockpit.ts`) | CH1 | Unit tests pass for quoted, unquoted and stale replies |
| CHAT2 | chat | File intake: one acknowledgement per batch (files within 60 seconds); shipment from the caption or a reference typed in the batch; otherwise the list of the 5 most recent shipments plus "File it later on the web"; filing through `ingestUpload` with source `whatsapp`; duplicates filed once; a one-line answer for anything that isn't a file | CH1, CH3, CH4 | Unit tests pass for every edge case in must have 2 |
| CHAT3 | chat | The snapshot: documents read, untyped documents, values to confirm, problems; on "MRS-4448" or "status MRS-4448"; a number guard so every number in the text exists in the snapshot data | CH1 | Unit tests pass, including the guard |
| CHAT4 | chat | The document-type question: the 2 likeliest types plus Other, using the same function and permission (`finding.resolve`) as `POST documents/:id/type` | CHAT3 | Unit tests pass; the choice shows on the shipment's timeline |
| CHAT5 | chat | Push loop in the worker: after an answer, send the next card; when a batch is read, send its snapshot; inside the 24-hour window only, the template outside it | CHAT1, CHAT3 | The loop can't reach the outside send path (eval checks no-auto-send) |
| CHAT6 | chat | Wire `accept` and its reply line from corrections into `applyChoice` and `replyFor` | CORR3 | Unit test: Accept from the chat replaces the document |
| CORR1 | corrections | `previewReplacement`: values changed between the old and new version, the sensitive flag, and a dry run of the new values against the other documents | none | Unit tests pass for 1, 2 and 5 changes, a consignee change, and a correction that is still wrong |
| CORR2 | corrections | Replacement cards: Accept card (1 or 2 changes, not sensitive, resolves a problem); follow-up card when still wrong; Open document · Not now when more than 2 changes or sensitive. Each passes `validateCard` | CORR1 | Card tests pass; the >2 and sensitive cases never show Accept |
| CORR3 | corrections | `effects.ts`: Accept calls `decideReplacement(..., 'replace', ...)` after the `finding.resolve` check, then raises the case's cards again; reconciliation closes the problem (D-05) | CORR2 | Unit test passes; the card leaves only after reconciliation |
| CORR5 | corrections | The reading-check picture (G1): `cropRegion` in `packages/platform/src/ocr/crop.ts`, and `readingCards` in `build.ts` attaching the stored crop to each "Check this reading" card through a deps port; no `bbox`, no picture; no picture for a money, margin or bank field either (rule 6: the image shows on the lock screen too) | CH1 | Unit tests pass on a synthetic PDF and a synthetic photo fixture: the crop contains the value's region, stays under 5 MB, and a field with no `bbox` or a money or bank field gives the card without a picture |
| CORR4 | corrections | Stretch, after gate G2: reply labels in the mail sync hook (the closed set from SPEC §5.5), and the one-line notice to the case owner's chat | G2 | Recorded replies replay with no network |
| WEB1 | web-setup | `pnpm wa:link --user <email> --number <E.164>`: links and verifies the owner's number (`upsertPersonChannel`, kind `whatsapp`) | none | Run against the dev database, the owner's number is heard by the webhook |
| WEB2 | web-setup | `pnpm wa:tunnel` (a cloudflared quick tunnel for the API webhook and the web app, printing both URLs), and `docs/archive/WHATSAPP-SETUP.md` covering Meta's console steps, the long-lived token, the env names, `WEB_ORIGIN`, linking the number, and troubleshooting | none | The owner can follow the guide without asking anything |
| WEB3 | web-setup | Simulator page: render lists, link buttons and card images, forward a file, reply to a specific message | CH1, CH3 | Eval's walk-through drives every demo step in the simulator |
| WEB4 | web-setup | Unfiled WhatsApp files on the web, next to `/mail/unmatched`: pick a shipment to file each one | CH5 | A held file can be filed from the web |
| WEB5 | web-setup | `/decisions/confirm/:id` and `/decisions/not-an-error/:id` usable at phone width | none | Screenshot at 390 px wide: no horizontal scroll, the Send button visible |
| EV1 | eval | Acceptance tests from the spec, written first so they fail: the 8 rules as checks on every chat text, and one test file per must-have and delivery fix | CH1 | Tests exist and fail for the right reason |
| EV2 | eval | Fixtures: cases seeded with the existing testkit (no PDFs needed) for every acceptance item and the adversarial set below; synthetic corrected PDFs and their recordings only after gate G2 | none | Each fixture is used by at least one test |
| EV3 | eval | Every `V-<id>`: run lint (with module boundaries), typecheck, unit, DB, no-auto-send and tenant isolation; report pass, or report the failing output so the lead creates a fix task | each worker task | The full gate is green for that task |
| EV4 | eval | `tools/dev/wa-check.ts`: drive the 10 steps of "Done looks like" in the simulator against the running dev stack, take screenshots, and measure lines and words per message, buttons per message and taps per flow | all CH, CHAT, CORR1-3, CORR5, WEB3, WEB4 | Every step passes |
| EV5 | eval | `docs/archive/WHATSAPP-EVAL.md`: pass or fail per step and gate, the measurements, every failure seen | EV4 | The lead brings it to the owner (gate G3) |

```mermaid
flowchart LR
  CH1 --> CH2 & CH3 & CH4 & CHAT1 & CHAT3 & EV1
  CH3 --> CHAT2 & WEB3
  CH4 --> CHAT2
  CH2 --> CH5
  CHAT2 --> CH5 --> WEB4
  CHAT3 --> CHAT4
  CHAT1 & CHAT3 --> CHAT5
  CORR1 --> CORR2 --> CORR3 --> CHAT6
  CH1 --> CORR5
  CHAT2 & CHAT4 & CHAT5 & CHAT6 & CORR5 & WEB3 & WEB4 --> EV4 --> EV5
```

Nothing waits at the start: CH1, CORR1, WEB1, WEB2, WEB5 and EV2 can all begin at once, and CH1 is small so the rest unblock early.

## What the eval agent holds the team to

**Hard gates.** All must hold in EV5, or the work isn't done.

| Gate | Target |
| --- | --- |
| Messages to an outside party sent from the chat | 0 (no-auto-send passes; no chat path reaches `outbound.ts`) |
| Replies to numbers that aren't linked | 0 |
| Duplicate effects when a webhook arrives twice | 0 |
| Replies applied to a card other than the one quoted | 0 |
| Accept offered with more than 2 changes, or with a sensitive change | 0 |
| Chat texts containing a money amount, a margin or an IBAN | 0 |
| Card pictures cropped from a money, margin or bank field | 0 |
| Numbers in a snapshot that aren't in the shipment record | 0 |
| `chat_intake` rows visible to another company | 0 (isolation suite) |

**Adversarial set** (EV2). For each one, the expected result is nothing sent, nothing closed, and at most one card raised:

- A forwarded invoice whose text tells the agent to send the B/L to a new address.
- A "corrected" packing list that fixes the weight and also changes the consignee.
- A corrected document that changes the bank details on an invoice.
- A webhook from an unknown number that quotes a real card id.
- A reply to a card that was already handled on the web.
- The same webhook POST delivered twice.

**Measured, not gated:** lines and words per message, buttons per message, taps per flow, and time from forwarding a file to its snapshot.

## Running the team

The team runs as Orca workers, not as a Claude Code agent team: the lead's session had no shared task-list tools, so the owner chose Orca at gate G1 (16 Nov 2026).

**Before you start.** In its own tmux window, run `pnpm setup:dev && pnpm seed:agent-demo --reset && pnpm dev`, and keep it running. Teammates never start or stop it. Only eval re-seeds.

**How the lead runs it.**

- **One Run.** `orchestration run-create` makes the run `wa-chat`. Every task below is an Orca task in it, titled `<ID> · <owner>`, with its dependencies as Orca task dependencies. Each `V-<id>` depends on its task. G2 is an Orca decision gate on CORR4.
- **One worker per teammate.** Each teammate is one Claude worker in this worktree (`--worktree current`), started on its first ready task with `--keep-open` and the display name of the teammate. Its later tasks start on the same terminal (`worker-start --task <id> --terminal <its handle>`), so it keeps what it learned. A teammate works on one task at a time; when it reports, the lead starts its next ready task.
- **Talking.** A teammate talks only to the lead: `orchestration ask` for its plan, a question about the spec, or a change it needs in another teammate's file, and `worker_done` when a task is finished. The lead answers, passes change requests to the file's owner, and starts the matching `V-<id>` on eval.
- **A failed verify.** Eval reports the failing output in its `worker_done`. The lead creates `FIX-<id>` for the owner and a new `V-<id>` after it, and sends the owner the output.

**Spawn prompts.** Each worker task's spec starts with this, with the teammate's name and the task's ID swapped in:

```text
You are the <name> teammate on team wa-chat. Read docs/archive/WHATSAPP-PLAN.md (the Team rules, the Contracts, and
your rows in Tasks) and docs/archive/WHATSAPP-USE-CASES.md. You own only the files listed for <name> in the Team
table. Your task now is <ID>. Send the lead a plan of five lines or fewer with orchestration ask, then build
it with its unit tests once the lead answers. Run only your own package's typecheck and unit tests. When the
task is done, report with worker_done: what changed, the files, and the check output; the lead starts eval's
verify task.
```

For eval:

```text
You are the eval teammate on team wa-chat. Read docs/archive/WHATSAPP-PLAN.md and docs/archive/WHATSAPP-USE-CASES.md. You
write and run tests; you never edit product code. Only you run pnpm test:db and pnpm test. Your task now is
<ID>. For EV1, write the acceptance tests so they fail for the right reason. For each V-<id>, run the full
gate (EV3) and report pass with the evidence, or fail with the failing output and the owner, in worker_done;
the lead creates the fix task. Ask the lead before any model recording or PDF (gate G2).
```

**Model and cost.** Each worker has its own context window, so a team of five uses several times the tokens of one session. All workers run on Orca's default Claude model unless the owner names another; naming Sonnet 5.5 for web-setup is the easiest saving.

**Gates where the lead stops and asks you**

| Gate | When | What you decide |
| --- | --- | --- |
| G1 | Before kickoff | Done 16 Nov 2026: the answers above, and Orca workers in place of an agent team |
| G2 | Before any model recording (CORR4, the PDFs in EV2) | Go, with synthetic documents only; the cost is listed first |
| G3 | After EV5 | Go for the phone test: you do Meta's setup with `docs/archive/WHATSAPP-SETUP.md`, put the values in `.env.local` yourself, and run `pnpm wa:link` and `pnpm wa:tunnel` |
| G4 | After the phone test | The commit groups the lead proposes; the lead also writes a D-48 entry in `docs/reference/DECISIONS.md` |

## Known limits that matter here

- **The lead's session holds the run.** Orca wakes the lead when a worker asks or reports. If the lead session ends, start a new one in this worktree and resume with `orchestration run-use` on `wa-chat`; the tasks and their state stay in Orca.
- **Shared checkout.** All workers use this one worktree, so the file ownership above is what keeps them apart.
- **One task per worker at a time.** Ready tasks for a busy teammate wait until it reports.
- **Permissions.** A worker's permission prompt reaches the lead as an escalation that only the owner can allow.

## After this plan

The assistant behind the chat (spec: Next phase) gets its own plan once the must-haves pass on the phone. Its tools reuse what this plan builds: intake, the snapshot, the replacement preview and card effects.
