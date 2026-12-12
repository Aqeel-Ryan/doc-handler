# MARSA Spot: security sheet

Written 13 Dec 2026 from the code of that day. Each statement is a fact about the code, followed by the file that proves it (paths inside the repository). What is not claimed is listed at the end.

## 1. What MARSA reads
- Mail from each person's own mailbox and the company's common mailbox, through the Gmail API, Microsoft Graph or IMAP (`packages/mail/src/google.ts`, `microsoft.ts`, `imap.ts`).
- Two permission tiers: read, and manage (mark read, flag, archive, drafts, send). Manage is only for a personal mailbox, started by that person. The common mailbox is read-only and never sends (`packages/mail/src/mailbox-oauth.ts`; `mailboxes.ts`, header).
- Mail is read live. Mail the rules sort as ordinary is dropped in memory: no row, no model call (`packages/intake/src/service/inbound.ts`, `handleInbound`).
- Sample mode: a sample company (made only by the operator, for a prospect) reads NO real mail. Its one mailbox is built into the product: `provider = 'sample'`, a handful of made-up mails held in code (`packages/mail/src/inbox/sample.ts`). The database refuses a real mailbox or a WhatsApp line for such a company (`packages/db/migrations/0079_sample_company.sql`, triggers), the send door of a sample mailbox hands nothing to anything (`apps/api/src/modules/send/doors.ts`), and the model gateway refuses it (`packages/llm/src/shield/db-source.ts`).
- WhatsApp is read only when the company connects a line. Its text is kept sealed and deleted after 7 to 90 days, default 30 (`packages/intake/src/whatsapp/purge.ts`).

## 2. What MARSA stores, and where
- For RFQ mail: the RFQ's fields, supporting sentences of at most 300 characters, hashes of the Message-ID and thread, and the provider's id to fetch the mail again. Not the customer mail's sender, subject or body (`inbound.ts`, header; `packages/signals/src/service/mood.ts`, header).
- Partner replies: sender, subject, body up to 20,000 characters, and attachments. Drafts and sent texts too (`packages/sourcing/src/service/replies.ts`, `REPLY_BODY_CAP`, `recordReply`).
- Every stored file is sealed with AES-256-GCM, bound to its company and object key (`packages/kernel/src/sealed-files.ts`, `sealFile`).
- Sealed columns: two-step secrets, mailbox tokens, IMAP passwords, WhatsApp text and numbers (`packages/kernel/src/key-rotation.ts`, `SEALED_COLUMNS`). Key rings are named `FILE_KEY`, `MAIL_TOKEN_KEY`, `MFA_KEY`, `WA_TOKEN_KEY`, `LEARNING_KEY`; no value is in the repository (`packages/kernel/src/keyring.ts`).
- Aqeel conversations are deleted after 30 days by default (`packages/aqeel/src/service/store.ts`, `purgeAqeelTenant`). The model-use log holds task, model, token counts and cost, never text (`packages/llm/src/usage.ts`).
- The audit log is append-only and hash-chained (`packages/db/migrations/0001_spot.sql`, `audit_entry`).
- Companies are separated by Postgres row-level security, forced, policy `tenant_id = app_current_tenant()`; the application role cannot bypass it (`0001_spot.sql`, `app_enable_tenant_rls`; `packages/db/test/rls.db.test.ts`). Tables outside it hold no company content: code lists, sign-in records, directories of ids, the operator's tables.
- Data lives in Postgres and an S3-compatible versioned bucket. Host and region are the owner's configuration (`DATABASE_URL`, `S3_ENDPOINT`, `S3_REGION`); the code fixes none (`packages/storage/src/object-store.ts`, `fromEnv`).

## 3. What reaches the AI model
- The provider is Anthropic's API. With no live `LLM_MODE` and key, no call is made (`packages/llm/src/raw/claude-json.ts`; `packages/kernel/src/llm-mode.ts`).
- Eleven tasks: enquiry, plain request, classification, customer answer, partner reply, two image readings, mood label, three for Aqeel (`packages/llm/src/routing.ts`, `TASKS`).
- Only mail the rules settled as RFQ-related is read; "Possible RFQ" mail waits for a person (`inbound.ts`, `storePossible`).
- Partner replies, customer answers and mood reads get the new words only, quoted history cut (`packages/mail/src/replies.ts`, `stripQuoted`). A new enquiry gets subject and body, at most 8,000 characters, plus text of up to five document attachments (`packages/intake/src/read/enquiry.ts`, `askModel`).
- Every call passes one gateway; no raw client can be made elsewhere (`packages/llm/src/gateway.ts`, header; `raw/brand.ts`).
- An image goes only after local OCR on our own server and black-out of what the shield finds. A PDF is never sent whole. If that step is missing or fails, the call is refused (`gateway.ts`, `pdf_document`, `no_local_step`; `packages/llm/src/local-read.ts`).

## 4. How names are hidden, and the limit
- Before sending, names from the company's records (customers, partners, contacts, staff, recent parties), every email address, every web address and phone numbers become typed placeholders, restored in the answer (`packages/llm/src/shield/shield.ts`, `dictionary.ts`, `db-source.ts`).
- Cues catch some unlisted names: a legal-form word (LLC, W.L.L., Est.), a salutation, a sign-off, a labelled consignee or shipper (`shield.ts`, header).
- If the shield fails, or the text already holds a placeholder-shaped word, no call is made (`gateway.ts`, `ShieldRefused`).
- Ports, cargo words, dates, figures and currencies are never hidden, so money figures are untouched (`shield.ts`, header).
- **The limit.** Names in scans are hidden where they can be read locally, not always (decision 70). A name in a logo, stamp or handwriting may reach the model (`local-read.ts`, header). In text, a name that is not in the records and has no cue can reach the model: a company without a legal-form word, a person without salutation or sign-off, a lower-case name, a local phone number without a phone word, a street address, a registration number. No name-finder model is used (`docs/plans/NAME-SHIELD.md`, section 7). In one measured run, of 91 planted names in scans 70 were hidden, 10 partly visible, 11 readable, none in the model's answers (section 18).

## 5. Pictures in a mail
- Pictures from the internet load when a mail is opened (owner ruling, 12 Dec 2026), so a sender can see that it was opened (`apps/api/src/modules/inbox/inbox.controller.ts`, `message`: images on unless `images=0`).
- The mail frame allows only `data:` and `https:` pictures, no scripts, no referrer; plain http pictures are removed (`apps/web/lib/inbox.ts`, `frameDoc`; `apps/web/lib/csp.ts`; `MailFrame.tsx`; `packages/mail/src/inbox/sanitize.ts`). The model never sees them.

## 6. What the operator can and cannot see
- The operator sees company names and countries, the Admin's registered email, dates, counts of users, mailboxes and RFQs by status, last activity and model spend. Never RFQs, mail, prices, customers, partners or documents (`packages/access/src/operator/fixed.ts`; `0076_operator_console.sql`, `operator_health`).
- The operator's database role has no grant on any company table; it reaches companies only through three fixed functions returning counts and dates (`0076_operator_console.sql`; `packages/db/test/operator.db.test.ts`).
- Every operator action is logged append-only. The operator's sign-in requires two-step (`0076_operator_console.sql`, `operator_action`; `packages/access/src/operator/account.ts`).

## 7. How a company leaves
- The operator sets an access period. From the end date, for 30 days, people can sign in, look and export; nothing is created or sent and no mailbox is read. Then sign-in is refused. A suspension acts like the read-only state (`packages/kernel/src/access-period.ts`, `accessState`; `apps/api/src/common/access.guard.ts`; `packages/mail/src/access.ts`).
- The Owner's export is a ZIP of the company's own tables, without mail text, model output or secrets (`apps/api/src/modules/dataset/dataset.controller.ts`).
- Mail is never touched: it stays in the company's own mailbox.
- The code does not delete a closed company's stored data: no automatic deletion, no deletion command. Only the WhatsApp and Aqeel purges above run (`apps/worker/src/main.ts`; `tools/scripts/`).

## 8. Sign-in, Send, sanctions, system email
- Passwords are hashed with argon2. Failed sign-ins meet doubling delays; sessions end after 12 idle hours or 7 days. Two-step is each person's own choice, off by default (decision 76) (`packages/access/src/auth.ts`, `signin-throttle.ts`, `mfa.ts`).
- Nothing is sent without a person's Send; only the Send route reaches the send door (`apps/api/test/no-auto-send.unit.test.ts`).
- An uncleared sanctions match blocks a Send prepared on an RFQ (`packages/quoting/src/send/prepare.ts`, `sanctionsGuard`).
- The system email carries only sign-up and password-reset links, as fixed plain text, with no company data or attachments (`packages/kernel/src/system-mail.ts`; `packages/mail/src/system-mailer.ts`).

## Not covered
No certification or audit report; no penetration test; no hosting region or provider; no retention schedule beyond the WhatsApp and Aqeel periods; nothing about what Anthropic retains or trains on; nothing about people with administrator access to the database server or the key store.
