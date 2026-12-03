# END-CHECKLIST: manual steps (not part of the build)

Each item is something only a person can do. Added as it comes up.

## Mail and authentication
- [ ] Collect real header samples for the "inside and verified" rule (see SPOT-PLAN.md, Research A). For each case record: `X-MS-Exchange-Organization-AuthAs`, `-AuthSource`, `-AuthMechanism`, `-MessageDirectionality`, `-SCL`, `X-MS-Exchange-CrossTenant-Id`, `X-MS-Exchange-CrossTenant-AuthAs`, `X-OriginatorOrg`, `Authentication-Results`, `Received-SPF`, `ARC-Authentication-Results`, `X-Forefront-Antispam-Report`.
  - (i) M365 user to M365 user, same tenant, read through Graph; also fetch `0x007D` and diff against `internetMessageHeaders`.
  - (ii) An outside message with a forged internal From (AuthAs must read Anonymous).
  - (iii) A forwarded message, a shared-mailbox message, a hybrid or gateway message.
  - (iv) Gmail internal and external, with Authentication-Results, Received-SPF, DKIM-Signature, ARC-*.
  - (v) IMAP samples from each provider.
- [ ] Connect real mailboxes (own login, common mailbox) and try a send from each provider.

## Privacy and hosting
- [ ] Decide where model processing may run before production (region, provider route).
- [ ] Privacy text in the product: mail text is sent to the model and is not stored.
- [ ] Hosting, domains, TLS, backups, production secrets, MAIL_TOKEN_KEY.

## Sanctions
- [ ] Load real sanctions lists in production; schedule the download (manual import only in this version).
- [ ] Owner decides the company's own blocked-country list (empty by default).
- [ ] Owner names the sanctions reviewer(s).

## Reference data
- [ ] Load the full UN/LOCODE table in each environment (`pnpm unlocode:import`, see Round 1 report).
- [ ] Confirm exchange rates (no feed; none is guessed).

## Language
- [ ] Native Arabic review of all strings (see the "Later, Arabic" list when it exists).

## Incoterms and quoting rules
- [ ] A person who quotes exports confirms the Incoterm table (docs/plans/SPOT-PLAN.md section 9: buyer and seller columns, the D / U split, CPT/CIP carrying onward delivery for the seller, insurance under CIF/CIP stated not estimated) before the quotation round relies on it.

## If an Owner is locked out
- [ ] The way back in is a server-side command, never a web page: `NEW_PASSWORD='<10+ characters>' pnpm owner:reset -- --email <owner email> [--keep-mfa]`, run on the server by a person who can reach the database. It acts on an active Owner only, sets the new password, turns two-step sign-in off (unless --keep-mfa), signs the person out everywhere, and writes `user.owner_reset` to the audit log naming `system:cli:<user>@<host>`. Tell the Owner to turn two-step sign-in on again. Setup suggests a second Owner; it never requires one.

## Reference data and places
- [ ] Check the 28 starter place aliases (SPOT-PLAN.md) and edit them in Settings; add the company's own names for places UN/LOCODE does not hold (GCC border posts, Fujairah, Muscat/Port Sultan Qaboos).
- [ ] Fill time zones for the places the company uses (the UN/LOCODE import does not carry them).

## Reading mail (Round 2)
- [ ] For each mailbox: connect it, then press **Start reading** on the Mailboxes page (a mailbox reads nothing until then; mail that arrived before that moment is never read).
- [ ] Try a real Gmail, a real Microsoft 365 and a real IMAP mailbox: reading was tested only against local fake servers.
- [ ] Record model answers for the intake cases before switching a model on (`SPOT_RECORD=1 ANTHROPIC_API_KEY=... pnpm exec tsx tools/scripts/record-cassettes.ts`); then set `LLM_MODE=fallback` (or `live`) with the key in production. Without it the rules read everything (no model).
- [ ] Decide the company's working hours, working days and holidays (Settings) before relying on the "unclaimed" alert.
- [ ] Add each coordinator's short handle (Team) so `allot: sara` and `@sara` work; set account owners on customers (Customers) and lane rules (Settings) if wanted.


## WhatsApp and Aqeel (Rounds 9 and 10): things only a person can do
- [ ] Meta business verification for the company (takes days; start early).
- [ ] A WhatsApp Business Account and a phone number that is not in use on a personal WhatsApp; the display name approved.
- [ ] The webhook URL and verify token set in Meta (`WA_VERIFY_TOKEN`), the app secret (`WA_APP_SECRET`), the phone number id (`WA_PHONE_NUMBER_ID`) and a system-user token (`WA_TOKEN`). The exact list, including any further variable, is in `docs/plans/AQEEL.md`.
- [ ] Message templates (English and Arabic) submitted and approved: needed for alerts outside the 24-hour window. Names and texts are in `docs/plans/AQEEL.md`.
- [ ] A decision on "prices on WhatsApp" (off by default), and on the conversation retention (30 days by default).
- [ ] Do not submit any message template to Meta until the owner has confirmed the English and a native Arabic speaker has read the Arabic. Six templates in all: the five in `docs/plans/AQEEL.md` and "You have {{1}} more updates in MARSA Spot." (English and Arabic).
- [ ] `WA_*` variables stay in `.env`, commented out, until the WhatsApp round.
- [ ] The two redirect URLs (`GOOGLE_REDIRECT_URI`, `MICROSOFT_REDIRECT_URI`) use `/api/proxy/mailboxes/...` (plural).
- [ ] An IMAP mailbox needs the company's mail server named in `TRUSTED_AUTH_SERVERS`, or no partner reply from it is read as a quote.

## Quotation PDF and sending (Round 4): things only a person can do
- [ ] The quotation PDF is made by a headless Chrome or Chromium on the machine that runs the API. Install one (`pnpm exec playwright install chromium`, or Google Chrome) or set `PDF_CHROME_PATH` to its program. Without one, "Make the draft" is refused with that instruction. The usual Mac and Linux places are tried first.
- [ ] The PDF fonts are local files, never fetched: `packages/quoting/assets/fonts/` holds Noto Sans and Noto Naskh Arabic (SIL OFL, licence beside them). If those files are ever removed the PDF falls back to system fonts with a warning in the API log, and Arabic may not look right.
- [ ] Each coordinator writes their signature (it is added at send, and the person reads it before it goes) and allows sending on their own mailbox. The company's common mailbox never sends.
- [ ] Optional: the hourly send cap per mailbox (`company_setting.send_hourly_cap`, 30 by default) and the company's own email wording (Settings, Email templates).
- [ ] `E2E_FAKE_SEND=1` is for the browser-test stack only (the send door keeps mail in memory). Never set it in production: the API ignores it when `NODE_ENV=production`.
- [ ] A native Arabic speaker reads `docs/records/sample-quotation-ar.pdf` and `sample-quotation-both.pdf` (synthetic data; the Arabic is AI-written). Chrome's PDF text layer scrambles Arabic, so check it by eye, not by copy and paste.
- [ ] A native Arabic speaker reads the exclusion wording ('Destination charges not included' and the origin and freight versions) and the other quotation lines.
