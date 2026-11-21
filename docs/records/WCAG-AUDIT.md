---
type: record
status: current
summary: "WCAG 2.1 AA: an automated axe-core pass on the main screens in English and Arabic runs in the browser suite and fails the build on a serious or critical violation; no keyboard or screen-reader pass was done."
known-issues:
  - "Automation finds roughly a third of accessibility problems. NOT checked: keyboard-only use of every journey, a screen reader (VoiceOver in Arabic and English), focus order in the right-to-left layout, colour contrast of states axe cannot reach (hover, error), zoom to 200%, text spacing, the PDF output, and every screen not in the list"
tags: [marsa/ops, marsa/accessibility]
---
# WCAG 2.1 AA audit

**What runs:** `e2e/specs/accessibility.spec.ts` opens the sign-in page and ten main screens (`/inbox /tasks /shipments /shipments/new /rates /team /account /settings /demo /help`) in English and in Arabic (right to left), signed in as the Owner, and runs axe-core with the tags `wcag2a, wcag2aa, wcag21a, wcag21aa`. Every violation is written to `e2e/.results/wcag-<lang>.json`. The test **fails on any serious or critical violation** that is not listed with a reason in the spec's `KNOWN` table (empty today).

**Result (21 Nov 2026, closing run):** 0 violations of any impact on the 11 screens, in English and in Arabic. The first run found one critical violation, an invalid `tablist` on the Inbox filter links (a tablist may hold only tabs, and these were navigation links); it is now a `nav` with `aria-current`. Zero from an automated check says little about the screens it does not reach.

**Not done (a person must):** the list in the front matter. Do the keyboard and VoiceOver pass in both languages before the pilot, with an Arabic-reading tester; record it here.
