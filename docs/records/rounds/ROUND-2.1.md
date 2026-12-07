# Round 2.1: pricing rulings and the pricing round (decisions 54 to 57)

**Rulings built** (`docs/records/PRICE-PROPOSALS.md` now has a "Ruled 7 Dec" line per row):
1. **Row 3 (54):** the credit-cost uplift, its note and its setting are gone (migration 0062 writes one audit entry per company with a value, then drops the column).
2. **Rows 7 to 9 (55):** the terms select starts with nothing chosen; credit days start unselected ("Choose the days"); "No payment terms" is an explicit choice; with the switch on the draft stays off until chosen, and the server refuses a body with no `terms`; the Owner's allowed days and maximum stay as limits; the customer's standing terms are shown as a fact; the new-customer default setting is retired (nothing reads it).
3. **Row 10 (57):** the mark is "Lowest price" on every screen, guide and Arabic string (internal names, the `suggested` column and the Aqeel tool keys, unchanged: recording-keyed).
4. **Rows 20 and 21 (56):** "Valid until" starts at the earliest partner validity, is empty when no partner gave one, is editable on Review the price, shows a one-line notice when later than the partner's, refuses a past date, and, with no partner date, a date more than 400 days away; the 7-day setting is retired (audit entry per company, then dropped); the server requires `marginPct` and `validUntil`.
5. **Docs:** CHECKS-INVENTORY, the guides (listed as "guide changed" for the round 2.4 recording), the Aqeel ui-names.

**Pricing round: what existed, what was built** (`ROUND-2.1-SURVEY.md`, file:line):
- Pricing rules (markup rules, default, minimum margin warning, approval policy): existed, match decision 19; nothing built.
- Blocked countries (decision 21): the setting, the Owner-only write, the screening and the Send stop existed; the Owner had no screen. Built: the editor on the Policy page (ISO-checked, audited). Sanctions and Send not weakened.
- Credit-limit warning (decision 20): complete (warns, never blocks, not on the PDF or mail); nothing built.
- **Lockout** (`LOCKOUT-PROPOSAL.md`, all three parts, the proposal's own defaults; migration 0063): no account-wide lock of any kind (a wrong password from one source writes to that source only); a known-device cookie (random, only its hash stored, HttpOnly, `__Host-` in production, 60 days); an attack state after 10 failures from unknown sources and a shared budget of 10 an hour and 240 a day for unknown sources on an account with no second factor (a known device is never held; a second factor is never skipped); the person is told once, the Admin gets an in-app alert, no email; production refuses to start without `INTERNAL_PROXY_SECRET` of 24 characters or more (API and web), and in production the sign-in routes fail closed when the proxy did not vouch for the address (503 and a log line). The way back: sign in from a place used before, wait, `pnpm owner:reset`, or the Admin's new **Clear sign-in limits** on the Team page (Admin only, audited). [verified: `lockout-rule.db.test.ts`, `limits.db.test.ts`, `mfa.db.test.ts`, browser specs]

## W3 review
Review 1: NOT READY. Blocking: (1) credit days were pre-selected (the smallest allowed number); (2) a leftover account-wide lock on the second-step disable action blocked the password step for everyone. Both fixed (days start empty; those counters are per session and no sign-in code reads them; the old password lock code is deleted). Non-blocking taken: a malformed cookie is ignored (no 500); the web start refuses a missing proxy secret; Admin "Clear sign-in limits"; tests for the production cookie, 30 parallel guesses and the ghost against a real account; the 400-day bound. Review 2: no blocking finding. Left (REVIEW-LATER and the guides): the credit days keep their last value if the coordinator switches the terms kind and back; the 400-day cap does not apply when a partner gave a date (a later date is only a notice, by decision 56); a stolen session can still slow the owner's own change-password and disable-two-step actions for up to an hour (not sign-in); a mismatch of the proxy secret between the API and the web shows only in a log line.

## Owner decisions open
- **Clear sign-in limits is Admin only** (the role definitions give people and sign-in to the Admin; the Owner has no `team.manage`): say if the Owner should have it too.
- DECISIONS.md's Owner role definition still lists "quote validity": the setting is retired; strike it.
- Known residual risks of the lockout (the proposal accepts them): an attacker who knows an address can use the unknown-source budget on an account with no second factor for up to an hour; the Admin's `mfa_required` switch closes that.
- The Aqeel tool keys and the `explain_why` catalogue text still say "suggested" (round 2.4).

Checked against DECISIONS.md: 19, 20, 21, 22 (sanctions and Send not weakened), 54 to 57 met; nothing priced, validated or pre-selected by MARSA; no model prompt, schema or recording changed.

Pipeline: unit 152 files 2393 tests, Arabic gate 8, evals OK (no baseline change), db 130 files 1351 tests, browser 383 passed 5 skipped (en full, ar short check).
