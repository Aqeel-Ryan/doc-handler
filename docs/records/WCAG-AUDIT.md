---
type: record
status: current
summary: "WCAG 2.1 AA: axe-core on 11 screens and a keyboard-only suite (every module home, Tasks, the File page, the review UI, the five public tools; English and Arabic) run in the browser suite and fail the build; the screen-reader pass is not done."
known-issues:
  - "Automation (axe and the keyboard suite) finds roughly a third of accessibility problems. NOT checked: a screen reader (VoiceOver in Arabic and English), colour contrast of states axe cannot reach (hover, error), zoom to 200%, text spacing, the PDF output, and any screen outside the list below"
  - "Most interface text is still English when the language is Arabic (the layout is right to left and the pages that have Arabic strings show them): an Arabic-reading tester will meet this at once. It is a translation gap, not an accessibility defect, and is not fixed here"
  - "The keyboard suite checks reachability, order, focus marks and traps by script, not whether the order makes sense to a person who cannot see the page (that is the screen-reader pass)"
tags: [marsa/ops, marsa/accessibility]
---
# WCAG 2.1 AA audit

**What runs:** `e2e/specs/accessibility.spec.ts` opens the sign-in page and ten main screens (`/inbox /tasks /shipments /shipments/new /rates /team /account /settings /demo /help`) in English and in Arabic (right to left), signed in as the Owner, and runs axe-core with the tags `wcag2a, wcag2aa, wcag21a, wcag21aa`. Every violation is written to `e2e/.results/wcag-<lang>.json`. The test **fails on any serious or critical violation** that is not listed with a reason in the spec's `KNOWN` table (empty today).

**Result (21 Nov 2026, closing run):** 0 violations of any impact on the 11 screens, in English and in Arabic. The first run found one critical violation, an invalid `tablist` on the Inbox filter links (a tablist may hold only tabs, and these were navigation links); it is now a `nav` with `aria-current`. Zero from an automated check says little about the screens it does not reach.

**Not done (a person must):** the list in the front matter. Do the keyboard and VoiceOver pass in both languages before the pilot, with an Arabic-reading tester; record it here.

## Keyboard-only suite (21 Nov 2026)

`e2e/specs/keyboard.spec.ts`, English and Arabic (right to left), no mouse. Screens: the eight module homes (`/modules/inbox` to `/modules/insights`), Tasks, the File page (a shipment with its documents), the review list and a document's review screen, and the five public tools (`/tools`, incoterms, demurrage, consignment note, ROI) without signing in. On each: every visible, enabled control gets focus by Tab (**all actions reachable**); focus never gets stuck (**no trap**: a control that keeps pulling focus back, or a cycle that skips controls, fails); no element forces the order with a positive `tabindex`; focus inside a flex or grid row runs in the reading direction (left to right, right to left in Arabic); the focused element is visibly marked (an outline or a shadow that is not transparent); Shift+Tab from the middle of the page goes to the stop before it; the first stop is a skip link and Enter on it moves the next Tab into the content; every closed disclosure (`details`) opens with Enter, the next Tab enters it, and Enter closes it; each module home's main action is taken with Enter. A self-test page with a trap, a missing focus ring and a forced tab order must be reported (it is, in both languages), so a green run means the checks can fail.

**Result: 40 tests passed (38 screens, 2 self-tests), English and Arabic.** The first run failed 10 tests; every failure was in the audit itself, none in the application, and each was corrected in the audit with its reason: Chrome reports each segment of a date field as the same element (a repeat is not a loop); the calendar button inside a date field is the browser's own control and draws its own ring; controls inside a closed disclosure are reached by opening it, which is now tested; Chrome's skip link moves the next Tab, not the focused element; an inline run of English links inside an Arabic paragraph is ordered by the browser's bidi rule (the direction check applies to flex and grid rows only); and the reverse-Tab check had started from the wrong place. **So the suite found no application defect, and nothing in the application was changed for it.** Read that with care: it is evidence that a person can reach and operate these screens with a keyboard, not that the pages make sense to someone who cannot see them. Other screens (the other `/…` routes, dialogs and menus on them, the operator console) were not covered.

**Needs a person (END-CHECKLIST):** the VoiceOver pass in English and Arabic with an Arabic-reading tester, and a penetration test.
