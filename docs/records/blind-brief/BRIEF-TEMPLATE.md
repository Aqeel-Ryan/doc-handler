# Brief for a blind sorter set (template; copy to docs/records/blind-brief/<set>.md and fill in)

This is the ONLY file the blind-set writer reads besides docs/DECISIONS.md. It says what to write, never how the sorter decides.

- Set name: <e.g. E>. Language: English only (decision 52). Count: 40 mails, about 23 requests for a quotation, 2 to 4 that are only possibly requests, 3 partner replies, the rest ordinary mail.
- Output file: `docs/records/blind-drafts/set-<x>.json` (a JSON array).
- Each item:
  - `id`: `<X>01` to `<X>40`; `mailbox`: `common` or `personal`; `language`: `en`; `expected`: `RFQ`, `POSSIBLE_RFQ`, `PARTNER_REPLY` or `ORDINARY`; `why`: one sentence; `kind`: a short label.
  - `mail`: `{ from: { name, address }, to: [..], cc: [..], subject, date, messageId, inReplyTo, references: [..], headers: {..}, text, attachments: [{ filename, mime, sizeBytes, text? }] }`
  - `context`: `{ knownCustomerSenders: [..], knownPartnerSenders: [..], existingRfqThreadMessageIds: [..], companyDomains: [..] }`
- Invented names and `.example` / `.test` addresses only.
- After the writer finishes the main session moves the file out of blind-drafts (to packages/intake/test/fixtures/sort-heldout/set-<x>.json), runs it ONCE untouched, and pins the result.
