---
type: plan
status: current
summary: "Phase 2 design (19 Nov 2026): real-scan intake (built), Channels layer, Telegram as an internal channel, scan pre-processing, evidence boxes, review UI; what survives of migrations 0032-0036 and what is proposed for dropping (nothing dropped yet)."
aliases: ["Phase 2 design"]
tags: [marsa/plan]
---
# Phase 2: ingestion and extraction engine

Order of work. Each step ships with tests and a line in [[docs/plans/PROGRESS]].

1. **Real-scan corpus intake: built.** `pnpm real:intake | real:check | real:eval`, folder layout, answer-key format and redaction checklist in [[docs/guides/real-scan-intake]]. Measures OCR only; no model ever touches these files. First use: your ~50 scans and phone photos give the baseline every later step is judged against.
2. **Channels layer** on a new `packages/channels`: **built** ([[docs/guides/channels]]); the table decision below was carried out as 0058.
3. **Telegram as an internal-only channel**: adapter, linking, polling and the freight tools **built**; alerts, digest and approve-by-two-taps **not yet**.
4. **Scan pre-processing**, measured against the real corpus.
5. **Evidence boxes**: every extracted value carries where it was read.
6. **Review UI**: the document beside its values, with the box highlighted.

## 1. What survives of migrations 0032-0036 (nothing is dropped without your yes)

| Table / column | Made by | Verdict | Why |
|---|---|---|---|
| `person_channel` | 0033, 0035, 0036 | **Keep** | A person's verified, opted-in chat address: exactly the allowlist the Channels layer needs. Telegram is already a valid kind. |
| `channel_registry`, `channel_link_token` | 0033, 0035 | **Keep** | Let a webhook or a `/start` deep link (which carry no company) find the right company by hash. Telegram linking needs them as they are. |
| `channel_message` | 0033 | **Keep, extend** | Every message in and out, with a unique provider id so a redelivered webhook is handled once. Becomes the Channels layer's `Message` store (adds file/unmatched link and attachments in a new migration). |
| `chat_intake` | 0034 | **Keep, rename later** | Files forwarded to a chat, held until a shipment is chosen, then filed: this is "a photo sent on WhatsApp/Telegram goes through the scan pipeline". |
| `agent_case`, `agent_decision`, `company_setting.agent_prototype` | 0032 | **Propose to drop** | Belong to the deleted agent prototype (decision cards). Nothing reads them but the purge code in `shipments/purge.ts`, which would change in the same step. |
| `scheduled_action` agent-only kind | 0032 | **Propose to narrow** | Same reason; the agent timer kind is unused. |

**My ask, not yet done:** one migration, `0058`, that drops `agent_case`, `agent_decision` and the `agent_prototype` column, narrows the `scheduled_action` kind check, and removes the matching lines in the purge code, with its rollback recreating the empty tables. It loses any rows in those tables (prototype test data only: confirm there is none you want). I will not run it until you say yes.

## 2. Channels layer

Goal (brief section 5): email, WhatsApp and Telegram all plug into one layer, so every module gets every channel.

- **Port.** `ChannelAdapter { kind; inbound: parse(webhook|poll) -> InboundMessage[]; send(to, message, grant: ApprovalGrant) }`. One adapter per channel; mail connectors stay in `@marsa/mail` and are wrapped, not rewritten.
- **`Message`.** Every inbound message from any channel becomes a `channel_message` row linked to a shipment file, or to Unmatched when there is no confident match (same rule as mail: known contacts or shipment-like numbers only). Attachments and photos go through the existing intake: ingest, scan clean-up, OCR, extraction.
- **Linking.** A person links WhatsApp or Telegram to their account with a one-time code from the web (already built for WhatsApp; Telegram reuses `channel_link_token`). Same permissions as the web: a Sales manager asking "status of BK-26-00123?" only gets their own shipments.
- **Outbound.** Everything to a customer is a draft that passes the ApprovalGate (`whatsapp_external`, `telegram_external` kinds already exist). WhatsApp keeps its 24-hour rule and templates. Messages to a person's own linked chat (replies, alerts) stay as today: they are not business messages, and each is still recorded.
- **Idempotency.** Key per file + event + recipient, so a reminder is never sent twice.
- **Not in this phase:** customer-facing WhatsApp templates screen (Phase 5, with customer notifications), billing/metering of messages (Phase 9).

## 3. Telegram, internal only

A team channel, never a customer channel: no outside party is ever a Telegram recipient.

- **What it carries:** alerts (a hold, a late ETA, a sanctions hit, a task assigned to me), a daily digest, and "approve or reject this draft".
- **Approving a draft is two taps:** first a preview of exactly what would be sent, then "Confirm send". The confirm calls the same ApprovalGate as the web with the person's identity, and is audited. A Telegram message by itself can never send: it only creates the approval record for a person who is linked, verified and allowed to approve that kind of message.
- **Rebuilt from nothing** on the new Channels layer. The old code is not revived. Linking uses `channel_link_token` as built.
- **Needs from you:** a bot created with @BotFather and its token as a secret. It works by polling, so no public address is required.

## 4. Scan pre-processing

What exists: deskew estimation, denoise/contrast clean-up and rasterising (`packages/platform/src/ocr/image-preprocess.ts`, `pdf-raster.ts`), image OCR via a local sidecar with rotation handling, tested on synthetic noisy/skewed/blurred pages.

Plan: run `pnpm real:eval` on your corpus first and look at *where* it fails (the report splits by scan vs photo, language and what made it hard). Then improve only what the numbers show, one change at a time, each with a before and after on the same corpus. Likely candidates for phone photos: perspective correction of a page photographed at an angle, shadow/uneven-light removal, crop to the page, DPI normalisation, splitting a multi-page photo, and a quality score ("too blurry: retake") that goes to the sender instead of a wrong reading. I will not guess at these before seeing the numbers.

## 5. Evidence boxes

`extracted_field` already stores value, normalised value, confidence, page and bounding box. Added: the raw OCR snippet around the value, the extractor and model version, and the word-level boxes the OCR returned. A small API returns the source crop (the existing `crop.ts`) and the highlighted full page for any field, so every AI value is one click from its source.

## 6. Review UI

The document on one side with the value's box highlighted, the extracted values on the other, click a value to jump to its box and click a box to find its value. Confirm / correct per field; a correction is stored as a labelled example per company (later used to improve reading for that company only, never shared across companies). Works on a phone.

## Checks before closing Phase 2

- Real-corpus baseline recorded in [[docs/REAL_SCAN_REPORT]], and no later step makes it worse.
- Every outbound path (WhatsApp, Telegram) fails a test when called without an approval.
- Tenant isolation test for the Channels layer (a message for company A never reaches company B).
