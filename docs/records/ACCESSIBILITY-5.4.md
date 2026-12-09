# ACCESSIBILITY-5.4: the keyboard, screen-reader names and contrast (round 5.4, 9 Dec 2026)

Checked against DECISIONS.md: decision 59 (the Outlook keyboard set stays as it is: N, R, Shift+R, Shift+F, E, Delete, Q, U, Insert, Alt+Q, Esc, Shift+Up/Down, Home/End, Shift+Enter, Shift+?), 60 (all RFQ work in the pane), 31 (focus and arrows never open or mark read: Enter opens, as before), 52 (English first; every new string has its Arabic and the parity test passes). Nothing sent, stored, shown to a different person or read by a model changed.

## 1. Job one with the keyboard only

Spec: `e2e/specs/keyboard-job.spec.ts` (English and Arabic). It is the click count's case (a) (a plain RFQ, known customer, the partner's reply is text) from the inbox to the quotation's Send, **with no mouse**: only Tab, Shift+Tab, Enter, Space and the arrows. `reach()` presses Tab until the browser has put the focus on the control (a radio group is one Tab stop; the arrows move inside it) and fails with "UNREACHABLE" after 150 presses; after every act the place of the focus is read and a focus thrown back to the page top (`document.body`) is recorded and fails the test. The RFQ's arrival and the partner's reply are set-up (as in the click count).

**Result after the fixes: the job is done with keys only, in English and in Arabic, 9 acts, 124 Tab presses, focus never lost.** Click counts are unchanged (`click-count.spec.ts`: a 7, b 8, c 8, d 6, e 6; screens 0; English and Arabic, 20 tests pass).

What the first run found (before the fixes), and the fixes:

| # | Finding | Before | Fix |
|---|---|---|---|
| K1 | The smart folder's rows were one Tab stop each (100 rows), so the pane after the list was 110 Tab presses away from the row just opened. The arrows did nothing there (only the mail list had them). | 203 Tab presses for the job | The rows are one Tab stop (the current row; roving tabindex) and Up, Down, Home and End move along them (`InboxView.tsx`: `smartKeys`). Nothing is opened or marked by moving. |
| K2 | Enter on a row opened the pane but left the focus on the row. | the next control in the pane was 100+ presses away | A row opened with Enter or Space (not a click) puts the focus on that RFQ's pane (`focusPaneOf`); the pane is a named region ("Work on RFQ-...") that takes focus (`tabIndex=-1`), the next Tab is its first control. |
| K3 | After "Looks right", the partner request's Send, "Make the quotation" and the quotation's Send the control the focus was on went away and the focus fell to the page top ("focus lost" four times). | 4 losses | `StepPane.tsx` remembers the last control focused in the pane; when it is removed or disabled and the focus has fallen to the page, the pane takes the focus (a MutationObserver). 0 losses afterwards. |
| K4 | A radio group (the option, the coverage question, the destination charges) was "unreachable" by Tab for its second choice. | not a fault | A test-helper matter: a radio group is one Tab stop and the arrows choose, as in every browser. The job now does exactly that. |

Already right (no change): the skip link is the first stop; every control of the job is a real button, link, checkbox or radio (nothing custom needed `tabindex` or a key handler: the scan found none); the focus ring is a 3 pixel solid outline (`:focus-visible` in `globals.css`; accessibility.spec.ts pins it); the Outlook shortcuts of decision 59 work as in the table of `OUTLOOK-PARITY.md`.

Left (not blocking, for a later round): the job still needs 124 Tab presses in total. The biggest stops are 33 from the "Needs me" folder button to the row (the folder tree, toolbar and search are between), 30 inside the pane to the first option choice (the step rail and the route details come first) and 16 for each Send (the quotation form). A "skip to the list" and "skip to the pane" shortcut (Outlook has F6 to cycle panes) would cut that: not built, it is a new shortcut (decision 59 lists them).

## 2. Names, roles and labels for screen readers

axe-core is not installed (and nothing may be installed), so `tools/scripts/a11y-scan.ts` is a small scan of the same kinds of rule, run in Chrome on **28 screens as the four kinds of person** (inbox and its smart folders, RFQs, new RFQ, customers, partners, freight partners, alerts, archive, mailboxes, account pages, rate sheets, exchange rates, tariff, reports, policy, margin rules, audit, settings pages, team, approvals), the sign-in page, the inbox with a mail open, the RFQ pane on each step it can be on, the shortcuts dialog and the new-mail editor, in English and in Arabic. Rules: names of buttons, links, fields, images and svgs; fields without a label; roles on clickable things (tabindex); tables (header cells, a name); dialogs (a name); one main landmark and named navs; page title, language, an h1, heading jumps; messages in a live region; duplicate ids; the focus ring; contrast of every piece of text; the edge of a field.

| Rule | Before | After |
|---|---|---|
| Button, link, field, image, svg without a name | 0 | 0 |
| Dialog without a name, no main landmark, no title / lang / h1, duplicate ids | 0 | 0 |
| Custom control that cannot take focus | 0 | 0 |
| **Data tables without a name** (customers, partners, freight partners, mailboxes, team, rates, tariff, exchange rates and history, compare, the partner prices, sanctions lists, audit, the two reports tables and the accuracy table, the shortcuts table, learning) | **17** | **0** (`aria-label` from `tr()`, or `aria-labelledby` the heading) |
| **Edge of a text field under 3 to 1** (WCAG 1.4.11) | **30 screens** (1.45 to 1.57 to 1) | **0** |
| Text under 4.5 to 1 (3 for large text), every text on every screen | 0 | 0 |
| Message not in a live region | 1 (`lane-problem`) | 1, left on purpose: a standing note about the lane, not a message that appears after an act |
| Focus ring missing | 0 (the first run showed 51 on the open-mail screen: the scan's own fault, the browser shows `:focus-visible` only after a key; the scan now presses a key first) | 0 |

Fixed in the product: `aria-label` (or `aria-labelledby`) on about 18 tables in `CustomersView`, `PartnersView`, `MailboxesView`, `TeamView`, `RatesView`, `TariffView`, `ExchangeRates`, `Compare`, `Sourcing`, `SanctionsSettings`, `LearningList`, `InboxDialogs` (shortcuts), `audit/page.tsx`, `reports/page.tsx`; the pane's region label. New strings in `apps/web/lib/ar-strings.ts` (parity test passes): Rates, Price comparison, Audit trail, Rate history, People report, Review accuracy, Work on {ref}.
Already in place from earlier rounds (found, not changed): `role="alert"` / `role="status"` on list errors and loading notes, `aria-label` on the lists and folder navs, `aria-current` on the selected row, `aria-live` for "N unread", a labelled dialog component with focus trap, `aria-label` on every review-screen field (accessibility.spec.ts).

Not covered by the scan (needs a person with a screen reader): the reading order of the pane's long step contents, how the compare table is read cell by cell, and the Arabic strings' wording (written by an AI, not reviewed by a native speaker, as noted in `ar-strings.ts`).

## 3. Contrast (WCAG 2.1 AA)

The tokens of `globals.css` computed with the WCAG formula, then every rendered text checked in the browser (above). All text pairs pass 4.5:

| Pair | Ratio |
|---|---|
| ink on ground / on white | 14.6 / 15.9 |
| ink-secondary on ground / white / chip | 7.1 / 7.7 / 6.8 |
| accent on white / on ground; white on accent / on accent hover | 6.2 / 5.8; 6.2 / 7.5 |
| accent on its 12 % tint | 5.2 |
| "Needs you" pill: need-text on need-bg (and the icon colour) | 8.0 (6.8) |
| "Waiting" pill: wait-text on wait-bg | 8.4 |
| "Done" pill: ok-text on ok-bg | 6.9 |
| danger on white / on danger-bg | 6.9 / 6.0 |
| rail: rail-ink on rail / rail-2; rail-muted on rail / rail-2 | 11.8 / 9.9; 6.2 / 5.2 |
| focus ring colour on white / on ground (needs 3) | 6.4 / 5.9 |

**The one failing pair was not text but the edge of a field:** `--border-input` #C9D0CE is 1.6 to 1 on white (WCAG 1.4.11 asks 3 to 1 for the edge of a control). Changed to **#7F8C89** (3.5 to 1 on white, 3.2 on the ground); `--border-strong` (#AEB8B5, 2.0) is used for dividers, not controls, and is unchanged. `apps/web/test/design.unit.test.ts` pins the new value. This is a visible change (field borders are darker); logged for REVIEW-LATER (how to undo: put #C9D0CE back in `globals.css` and in the test).

## 4. Files

New: `e2e/specs/keyboard-job.spec.ts`, `tools/scripts/a11y-scan.ts`, `tools/scripts/test/seed-speed.ts`, `tools/scripts/measure-speed.ts`, `docs/records/SPEED-5.4.md`, this file.
Changed: `apps/web/components/features/inbox/InboxView.tsx` (smart-list roving and arrows, focus to the pane), `.../inbox/pane/StepPane.tsx` (region, focus recovery), `apps/web/app/globals.css` (`--border-input`, pane focus ring), `apps/web/lib/ar-strings.ts`, `apps/web/test/design.unit.test.ts`, the table labels listed above, `e2e/specs/accessibility.spec.ts` (+2 tests), `apps/api/src/modules/inbox/fake-inbox.ts` (test-only `/bulk`).
Tooling so two runs can share the machine without sweeping each other: `e2e/run.ts` (`E2E_STATE`, `E2E_LOGS`), `e2e/playwright.config.ts` (`E2E_OUT`, `E2E_AUTH_DIR`), `e2e/specs/support.ts` (`E2E_AUTH_DIR`), `apps/web/next.config.mjs` (`NEXT_DIST_DIR`). All default to what they were.
No migration.

## 5. Specs run (stack on ports 4330/3330, database spot_e2e_p54, redis db 13)

`accessibility.spec.ts` and `keyboard-job.spec.ts` (en and ar, 24 tests incl. setup), `click-count.spec.ts` (en and ar: 20 incl. setup), `rfq-pane.spec.ts`, `inbox-rfq.spec.ts`, `inbox.spec.ts`, `shell.spec.ts` (en: 63), `inbox-outlook.spec.ts`, `responsive.spec.ts`, `design.spec.ts`, `customers.spec.ts`, `partners.spec.ts` (en: 34). All passed. `apps/web` unit: `i18n-parity` and `design` pass; `tsc` for apps/web and tools/scripts clean. Not run: the pipeline, the other browser specs, `apps/web` suites `assistant.unit` and `rfq.unit` (they fail to load `@/lib/...` in this checkout, unrelated to this round).
