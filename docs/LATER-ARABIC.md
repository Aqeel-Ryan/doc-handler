# Later, Arabic

> **FIRST (6 Dec 2026): a native freight speaker reads the Arabic SORTER word lists** (`packages/intake/src/sort/rules.ts`). They are AI-written. Unlike every other item here this one changes how mail is SORTED (whether an RFQ is seen at all), not only how a sentence reads. Both RFQs the held-out sets lost were Arabic.

AI-written Arabic is accepted for now. Everything below needs a native review before it goes to a customer or a coordinator in production.

- The web interface strings: `apps/web/lib/ar-strings.ts` (about 570 strings, AI-written, unreviewed).
- The Arabic text of drafts written for customers: `packages/intake/src/service/drafts.ts` (`composeQuestions`).
- **Not yet translated** (they show in English in the Arabic screens): API error messages; the readers' flags, assumptions and questions texts (`packages/intake/src/read/ambiguity.ts`, `enquiry.ts`); the reasons on cards under "Mail that needs a person" (`packages/intake/src/read/triage.ts`) beyond the kinds listed in `apps/web/lib/rfq.ts`; timeline entries' details.
- Arabic place names: the readers know a short list of Arabic place and country words; UN/LOCODE has no Arabic script. A company's own Arabic aliases (Settings) work.
- Arabic forward headers (Outlook) are recognised; other Arabic mail clients' header wording is not tested.
- The PDF quotation (Round 4) will need Arabic review too.
- The "still missing" sentences the API writes in `rfqReadiness` (`packages/intake/src/service/readiness.ts`) are English; the RFQ page shows the field names in Arabic (apps/web `READINESS_WORDS`) and falls back to the English sentence for a field it does not know.

## Server messages that carry a number or a name (found 5 Dec 2026; list only, nothing fixed)

How it works today: the API sends `error.message` (English) and `error.params`; the web (`errorText` in `apps/web/lib/client.ts`) looks the message up in `apps/web/lib/ar-strings.ts` and fills `{name}` from `params`. A message with no Arabic entry shows in English on an Arabic page. A message that has the number or name written into the sentence on the server (a template string) can never match an entry, so it cannot be translated until the server sends a fixed template plus `params`.

**No work now (owner, 5 Dec 2026).** Messages with a number inside, for example "This mailbox already sent 30 messages in the last hour. Try again later." (`packages/quoting/src/send/prepare.ts`, `hourly_cap`; it does send `params.cap`, but the sentence is built with the number in it), still show in English on Arabic pages.

Same pattern, found by a quick grep of `Coded(`, `invalid(` and the packages' own error classes for messages that interpolate a value. Each needs: the template with `{name}` in the English text, `params` sent, an Arabic entry in `ar-strings.ts` (counted nouns with `{n|noun}` where a count is spoken), and a native review.

| Message (English, shortened) | Where | Value written into the sentence |
|---|---|---|
| "This mailbox already sent N messages in the last hour." | `packages/quoting/src/send/prepare.ts` | the cap (params has `cap`, template unused) |
| "Use at least 10 characters." | `packages/access/src/auth.ts` `checkPassword` | the minimum |
| "{domain} is a public mail provider ..." | `apps/api/src/modules/settings/settings.controller.ts` | a domain |
| "{code} is not a place in the UN/LOCODE table." | `apps/api/src/modules/rfqs/rfqs.controller.ts` | a place code (the web has an entry only for the sentence without the code) |
| "{x} is not an Incoterm." / "This was already {status}." | `packages/answers/src/service/amend.ts` | a value, a status word |
| "This RFQ is already closed as {status} ..." / "... so it cannot be paused." | `packages/outcome/src/service/outcome.ts` | a status word (English word inside an Arabic sentence) |
| "Charge line {n}: give it a name / choose origin, freight ... / the currency must be ... / the amount must be ..." | `packages/sourcing/src/service/replies.ts` | the line number |
| "A {status} quote cannot be corrected / confirmed / given a lane." | `packages/sourcing/src/service/replies.ts` | a status word |
| "{N} quotes are waiting for a person to say which lane it prices ..." ; "... the deadline ({date}) has not passed" | `packages/sourcing/src/service/sourcing.ts` | a count, a date |
| "{names} is / are not an address / addresses of this partner" | `packages/sourcing/src/service/sourcing.ts` | addresses, singular or plural chosen in English |
| "{address} is the customer's (or the requester's) address. A partner message is never sent there." | `packages/sourcing/src/service/customer-guard.ts` | an address |
| "The chosen option's price expired on {date} ..." ; "The chosen option cannot be quoted: {reasons}" ; "... not eligible. {reason}" | `packages/quoting/src/quotation/service.ts`, `packages/quoting/src/service/compare.ts` | a date, English reason sentences |
| "{{placeholder}} is not a placeholder this email can use. You can use: ..." | `packages/quoting/src/quotation/templates.ts` | placeholder names |
| "The kind must be one of: ..." ; "'{c}' is not a country ..." ; "The {what} place {code} is not in {cc}." | `packages/sourcing/src/service/partners.ts` | codes and names |
| "{path}: {message}" request-shape errors | `apps/api/src/common/zod.ts` | the field name and zod's English text (only for requests the web form should never send) |
| "{name} is switched off: switch it on first ..." | `packages/sourcing/src/service/sourcing.ts` | a partner name |

## Round 2.2 (7 Dec 2026, the revised quotation, decision 53): AI-written Arabic for native review

- The sentence of a revised quotation in the mail and on the PDF: "يحل عرض السعر هذا محل عرض السعر المؤرخ {date} (الإصدار {n})." (`replacesLine` in `packages/quoting/src/quotation/templates.ts`), the subject suffix "(الإصدار {n})", and the same sentence in the built-in Arabic quotation wording (`{{replaces}}`). The date is written as in the rest of the PDF ("13 Nov 2026").
- The new screen sentences in `apps/web/lib/ar-strings.ts`: "Versions of this quotation", "Replaced by version {n}", "Sent; this is the one the customer holds", the revision banner on Review the price, "Version {n} of the quotation stays valid for the customer until you send the new version...", "This answers version {old}; version {latest} was sent after...", "This is a read-only copy of what was made...", the two timeline lines.

## Round 2.3 (7 Dec 2026, After Won): AI-written Arabic for native review

- The new screen sentences in `apps/web/lib/ar-strings.ts` for the Booking card ("Send the partner protection document to {name} first?", "I have read the partner’s reply", "Looks right", "Write the booking confirmation to {name}", "I sent it myself", "Booking confirmed" and the line that it is not the partner's guarantee, the hand-over document links and their one-line explanation, the decline reasons), the Owner's "Partner protection document" page, the Admin's switch and two cases, and the timeline words `booking.*` and `handover.operations` / `handover.accounts`.
- The two partner mails (the protection document message and the booking confirmation) are ENGLISH ONLY (decision 52; owner question Q13): there is no Arabic text of them to review yet.
- Round 3.0 (batch 3), AI-written Arabic to review: "read from $" / "read from dirham" (مقروء من $ / مقروء من «درهم»); the charge-line sentences "{label}: the RFQ has no {what}, so this charge is not worked out: ask the customer or enter it." and "charged as 1 cbm, the LCL minimum (the cargo is {wm} cbm W/M)" with the five "what" words (`packages/quoting/src/reasons.ts`) and the sheet-breakdown note; the hand-over mail strings ("Prepare mail", "Sent to", "Send to (an address inside the company)", the explanation line, the timeline line and the server refusals). The hand-over mail text itself is English only.
- Round 3.1 (batch 3), AI-written Arabic to review: 104 new strings of the Outlook-parity inbox (the View, Filter and Sort menus, the bulk bar, the right-click menu, folders and Favorites, the search filters, the shortcuts dialog, the pop-out windows, Download all, "Newest on top", the address suggestions and the server refusals of the new mail actions), marked "round 3.1" at the end of `apps/web/lib/ar-strings.ts`.
- Round 3.2 (batch 3), AI-written Arabic to review: the status tags ("Needs you: ...", "Waiting on ..."), the pane's step names and buttons, the smart folders, "Needs me", the managers' Approvals page; 55 strings marked "round 3.2" at the end of `apps/web/lib/ar-strings.ts`.
- Round 3.3 (batch 3), AI-written Arabic to review: the 8 strings of "Check these details" (cargo facts the model and the rules read differently), marked "round 3.3" in `apps/web/lib/ar-strings.ts`.
