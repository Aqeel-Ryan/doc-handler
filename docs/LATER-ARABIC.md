# Later, Arabic

AI-written Arabic is accepted for now. Everything below needs a native review before it goes to a customer or a coordinator in production.

- The web interface strings: `apps/web/lib/ar-strings.ts` (about 570 strings, AI-written, unreviewed).
- The Arabic text of drafts written for customers: `packages/intake/src/service/drafts.ts` (`composeQuestions`).
- **Not yet translated** (they show in English in the Arabic screens): API error messages; the readers' flags, assumptions and questions texts (`packages/intake/src/read/ambiguity.ts`, `enquiry.ts`); the reasons on cards under "Mail that needs a person" (`packages/intake/src/read/triage.ts`) beyond the kinds listed in `apps/web/lib/rfq.ts`; timeline entries' details.
- Arabic place names: the readers know a short list of Arabic place and country words; UN/LOCODE has no Arabic script. A company's own Arabic aliases (Settings) work.
- Arabic forward headers (Outlook) are recognised; other Arabic mail clients' header wording is not tested.
- The PDF quotation (Round 4) will need Arabic review too.
- The "still missing" sentences the API writes in `rfqReadiness` (`packages/intake/src/service/readiness.ts`) are English; the RFQ page shows the field names in Arabic (apps/web `READINESS_WORDS`) and falls back to the English sentence for a field it does not know.
