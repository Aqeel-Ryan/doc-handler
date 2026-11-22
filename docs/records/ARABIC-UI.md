---
type: record
status: current
summary: "22 Nov 2026: how much of MARSA is in Arabic, how that is enforced (a lint rule, a parity test, a browser check on every screen), and what is NOT done: server-composed text (API messages, timeline events, emails, alerts) is still English. All Arabic is AI-written and unreviewed."
known-issues:
  - "ALL Arabic text was written by an AI (me) and has NOT been reviewed by a native speaker: END-CHECKLIST N. Expect wrong register, awkward logistics terms and bad word order where an English fragment sits beside a number or a name"
  - "Not translated: text the server composes. About 160 API error messages, 310 workflow error messages, 130 timeline event summaries, the email and notice builders (41 files), alert texts, task titles and reasons, finding explanations, the department and stage names the API sends (Transport, Accounts, Booking confirmed…), the raw action codes in the audit log. A person on an Arabic screen sees these in English. The browser check lists the known ones per screen (e2e/ar-known-gaps.json, about 40 distinct strings) and counts the rest per screen as information (e2e/.results/ar-english.json)"
  - "Sentences built from fragments around a number or a link are translated fragment by fragment (for example “) · Ready to send (”): they read badly in Arabic. They need rewriting as whole sentences with placeholders"
  - "The operator console is English on purpose. The quotation PDF was already bilingual; no other PDF or email was changed"
tags: [marsa/i18n, marsa/ui]
---
# Arabic in the interface (22 Nov 2026)

**What exists.** Two mechanisms, both checked:

1. **The older dictionary** (`apps/web/lib/i18n.ts`, keys, 817 strings): English and Arabic have the same keys (the type checker and `i18n-parity.unit.test.ts`).
2. **Text in the components** (new): every piece of interface text is `<T>English text</T>`, `tr('English text')` (a placeholder, a title, an aria-label), or `uiText('…')` where a label lives in a list defined outside a component, shown with `<TD>`. The English text is the key; `apps/web/lib/ar-strings.ts` holds the Arabic (1,622 strings, `{name}` placeholders kept, a plural “s” dropped in Arabic). A codemod converted the existing 1,350 text nodes, 130 attributes and 400 expression strings and 100 list labels; nothing was typed twice. The language comes from the `lang` cookie through one provider in the root layout.

**What fails the build.**
- **Lint** (`marsa/no-hardcoded-ui-text`, `tools/dev/eslint-rules/`): a letter-bearing text child outside `<T>`, a string given to `placeholder`, `title`, `aria-label`, `alt` or `label`, a string literal shown inside `{…}`, and a sentence assigned to `label`, `title`, `text`, `message`, `hint`, `description` and the like, in `apps/web` (not the operator console, not tests). Page metadata for search engines carries a written exception.
- **Parity test** (`apps/web/test/i18n-parity.unit.test.ts`): every string in the source has an Arabic entry, none is left over, the placeholders match, each entry is Arabic or on the short list of things that stay as they are (brands, codes), and the labels the API sends for the module homes (`lib/server-strings.ts`, compared with the API source) have Arabic.
- **Browser check** (`e2e/specs/rtl.spec.ts`, Arabic): on 56 screens (every sidebar screen, the 8 module homes, a shipment, two jobs, a tracked shipment, sign-in, register, forgot password and the 5 public tools) the page is `lang=ar dir=rtl`, nothing scrolls sideways, no control runs off the edge, the main blocks lay out right to left, and **no known interface string is shown in English** except those listed in `e2e/ar-known-gaps.json`. A string not on that list fails; the list is for shrinking (remove an entry when you fix it). A second count of unidentified English text per screen (names and references you typed cannot be told from interface text by a script) is written to `e2e/.results/ar-english.json` for you to read; it is not a gate because it varies with the records earlier journeys create. English screens are only opened.

**What is NOT done** (the honest part): see the front matter. Server-composed text is the big one: closing it means the API sends a message code (or both languages) instead of an English sentence, which is a change to about 600 messages, the emails and the alerts, and a decision about which language an email to a customer is written in. Until then an Arabic-speaking user sees English error messages, timeline entries, task titles and alert texts.

**Review.** `pnpm i18n:export` writes `tmp/i18n-review.csv` (source, where, English, Arabic, a blank column for the corrected Arabic), 2,439 rows, for a native speaker (END-CHECKLIST N).
