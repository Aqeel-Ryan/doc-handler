# ROUND 2.1 SURVEY: pricing rules, blocked countries, credit-limit warning, lockout

7 Dec 2026, batch 2, round 2.1. Written BEFORE the building of the rest of the pricing round (the owner's rulings on `docs/records/PRICE-PROPOSALS.md` were built first and are in the round's report). For each of the four parts: WHAT ALREADY EXISTS (file:line), WHAT IS MISSING against the decisions or the proposal, WHAT I BUILD. [verified: read in the code named]

Decisions read: 19 (no price advice), 20 (credit-limit warning stays, never blocks), 21 (the company's blocked-country list stays, the Owner keeps it, the product ships none), 22 (sanctions are part of the product), 54 to 57 (the rulings built first).

## (a) Pricing rules: markup rules, minimum margin, approval policy

**Already exists**
- Markup rules (Owner-written, first enabled rule by position that fits mode, origin country, destination country and customer): table `margin_rule`; `packages/quoting/src/margin/rules.ts:35` (create), `:47` (update), `:59` (delete), `:66` (reorder); the choice `packages/quoting/src/margin/suggest.ts:12` (`suggestMargin`: the rule, else the company default, else nothing: MARSA supplies no figure, migration 0050); the page `apps/web/components/features/compare/MarginRules.tsx`; the guide `docs/guides/markup-rules.md`.
- Company default markup (empty for a new company): `company_setting.default_margin_pct`, Policy page (`PolicyForm.tsx`), `settings.controller.ts` POLICY_FIELDS `defaultMarginPct`.
- Minimum margin per mode, a WARNING and never a block: `company_setting.min_margin_pct`; `suggest.ts:28` (`minimumMarginFor`), `quotation/service.ts` (`below_minimum` stored and shown), `Quotation.tsx` ("This markup on cost is below the company's minimum ... you can still go on"), set on the Markup rules page (`MarginRules.tsx:56`).
- Approval policy (`none`, `below_minimum`, `always`; default `none`; only while Managers is on and the coordinator has a manager; the manager approves the markup and the credit terms, Send is stopped until then): `company_setting.approval_markup_policy` (0035), `packages/quoting/src/approval/context.ts:13,23,39,56-64`, `approval/service.ts`, Policy page "When a manager's approval is needed".
- Review log of suggested markup against the person's markup (decision 19: logged only): `quotation/service.ts` (`recordReview` kind `markup`).

**Missing against the decisions**: nothing. Decision 19 holds (no figure of MARSA's own; the form pre-fills only the Owner's own rule or default and the one button is the person's confirmation). The two things the owner ruled in this round (decision 54: no credit-cost uplift; decision 56: no validity of MARSA's own) were the only price-related defaults left and are removed (migration 0062).

**I build**: nothing new for (a) beyond the rulings (credit uplift removed from `terms.ts`, the web copy, the form and the settings; validity required from the person; `Lowest price` mark).

## (b) Blocked countries (decision 21)

**Already exists**
- The setting: `company_setting.blocked_countries char(2)[] NOT NULL DEFAULT '{}'` (`packages/db/migrations/0001_spot.sql:126`): the company's OWN list, empty by default; no migration, seed or code writes a country (`packages/access/test/new-company-defaults.db.test.ts:30,41` fails on a shipped list).
- The Owner can write it through the API: `apps/api/src/modules/settings/settings.controller.ts` POLICY_FIELDS `blockedCountries` (Owner only, `policy.company`; every change audited with before and after in `settings.policy_changed`). Coordinators read it.
- Screening use: a route or party in a listed country opens the same review as a sanctions hit, cleared only by the Owner's named reviewers, and Send is stopped until then: `packages/sanctions/src/service/screen.ts:41` (`blockedRouteCountries`: origin, destination and via-hub countries), `:51` (`rfqNamedParties`: the country of the consignee, shipper and notify party), `:66` (the list is read), `:99` and `:197` (they join the parties screened), tested in `packages/sanctions/test/service.db.test.ts:205` and `parties.db.test.ts:78`.
- Shown read-only on the Sanctions lists page (`apps/web/components/features/sanctions/SanctionsSettings.tsx:118`, `sanctions.controller.ts:53`).

**Missing against the decision**: decision 21 says the Owner KEEPS the list. The Policy page showed it read-only and said "Editing the list arrives in a later round" (`PolicyForm.tsx`, old line 170): the Owner had no screen to keep it, only the API. Also the API accepted any two letters (a typo such as `ZZ` was stored and screened as if real).

**I build**
- The Owner's editor on the Policy page (`PolicyForm.tsx`, card "Blocked countries", `data-testid="blocked-countries"`): the countries with their names, **Country code (two letters)** and **Add country**, **Remove** on each; each change saves at once through the existing `PATCH /settings/policy` (audited with before and after); a coordinator sees the list and no control. No list is shipped; a new company has none.
- The API now refuses a code that is not a country (`isCountryCode`, the ISO list of `packages/db/src/code-lists.ts`) with a plain message, and stores the list sorted and without duplicates. No new route (so nothing new in the access walk).
- Sanctions are NOT weakened: nothing in `packages/sanctions` changed; removing a country from the list is still only the company's own choice and still audited; the screening, the reviewers and the Send stop are as they were.
- Tests: `apps/api/test/pricing-round-api.db.test.ts` (ships none, Owner only, real country only, audit, a listed route opens a review and Send's sanctions state shows blocked, taking it off stops it) and `e2e/specs/pricing-round.spec.ts` (the editor).

## (c) The credit-limit warning (decision 20)

**Already exists** (and is complete against the decision)
- `packages/quoting/src/quotation/terms.ts:103` (`creditLimitWarnings`): a warning when this quotation's sell plus the customer's other open (sent, not past validity) and won (accepted) quotations, converted to the limit's currency with the company's own rates, is over the customer's `credit_limit`; when a rate is missing it says the comparison could not be made; `NOT_KNOWN_PAID` (`:24`) says Spot does not know what has been paid. Empty when the payment-terms switch is off or the customer has no limit.
- It never blocks: `quotation/service.ts` returns it (`creditWarnings`, `quotation.warnings`) after the draft is made; nothing refuses on it. It is never on the PDF or in the mail: `packages/quoting/test/payment-terms.db.test.ts:183` checks the mail and the PDF HTML for the limit, the note and the warning text.
- The limit is the Owner's: customer record fields `credit_limit`, `credit_currency` (0024), written by the Owner only (`packages/intake/src/service/customer-terms.ts:41`, `CustomerView.tsx:125`); shown to the coordinator as `quotation-credit-warning` (`Quotation.tsx:75,89`).

**Missing against the decision**: nothing. (Noted, not changed: the warning appears with the draft, not before it, and only while the company's payment-terms switch is on, which is how it was built in round 8 and is consistent with decision 6.)

**I build**: nothing new. Decision 54 removed the credit-cost uplift, so a credit choice no longer moves the markup; the warning is unchanged and its tests (`payment-terms.db.test.ts`, `payment-terms-api.db.test.ts`, `payment-terms.spec.ts`) still hold it.

## (d) The lockout (`docs/records/LOCKOUT-PROPOSAL.md`)

**Already exists**
- `signin_fail` (0001:287): per (address typed as a hash, source) delays, 3 free tries then 4 s doubling to 15 min; per source 30 failures per 10 minutes; the account-wide lock row (`ACCOUNT_LOCK_KEY`, 10 failures from anywhere in 15 minutes lock the account for everyone for 15 minutes, a right password included): `packages/access/src/signin-throttle.ts:26-30,43-60`; use in `packages/access/src/auth.ts:74-96`.
- `account_lockout` (0034): the notice shown once at the person's next sign-in and the in-app alert to the Admin (`packages/access/src/lockout-notice.ts`, `GET /me/lockout-notice`, `LockoutNotice.tsx`), audit `auth.sign_in_failed` and `auth.sign_in_locked` (`auth.ts:87-89`).
- The trusted source: `x-spot-client-ip` is believed only with `x-spot-proxy-secret` equal to `INTERNAL_PROXY_SECRET` (`apps/api/src/common/auth.guard.ts:65-72`; tests `apps/api/test/client-ip.unit.test.ts`); the web proxy sends both (`apps/web/app/api/proxy/[...path]/route.ts:28`).
- Second factor at sign-in for Admin and Owner (`mfa.ts`, `assertSafeAuthConfig` in `auth.ts:192` refuses a production start with the test shortcut). It does NOT refuse a production start without `INTERNAL_PROXY_SECRET`.

**What the proposal asks**: remove the account-wide lock that keeps the genuine person out; add a known-device cookie (a new table `signin_device`, 60 days) and a known-source list; an "attack state" (10 failures from unknown sources in 15 minutes, 30 minutes, renewed) with a shared budget of 10 password checks per hour for all unknown sources on an account with no second factor; separate code budgets; new audit actions (`auth.sign_in_attack_started`, `auth.sign_in_budget_exhausted`, `auth.mfa_failed`, `auth.signed_in` with `known_device`/`new_source`); reworded notices; a production start refused without `INTERNAL_PROXY_SECRET`; a forced second-factor set-up for every Owner. It lists seven residual risks.

**Missing (before the order)**: all of it; the proposal's own header said "PROPOSAL, nothing built". The one thing the owner said in his own words ("an outsider who knows an address must not be able to keep that person out; count failures per address and network source; a correct password with the second factor still gets in") is a requirement, but the design that meets it is the proposal's, and `DECISIONS.md` holds no ruling on it (not in the 57 decisions, not in the batch rulings). (Written before the coordinator's order to build it: the order is the ruling, so the three parts were built as the proposal recommends; see below.)

**I build (ordered by the coordinator after the first report; all three parts, with the proposal's own recommendation wherever it left a choice; each default is in REVIEW-LATER)**
1. No account-wide lock; known device and known source: `packages/access/src/signin-throttle.ts` (the lock row and `ACCOUNT_LOCK_*` are gone; the pair, the source limit and a known device's own counter), `known.ts` (new: `sourceKey` with IPv6 per /64, `standingOf`, `recordFullSignIn`, `forgetKnown`), `auth.ts` (`beginSignIn` reads the account first, then takes the attempt; `finishSignIn` makes the session, the device cookie value and the known source), `apps/api/src/common/auth.guard.ts` and `auth.controller.ts` (`spot_device`, `__Host-spot_device` in production, read and set on sign-in and the code step), migration `0063_signin_known.sql` (table `signin_known` and `auth_session.new_place`, with comments, dictionary descriptions and export class `never`, pinned in `migrations-locked.unit.test.ts`). The known devices and sources go when the password changes (`changePassword`) and in the server reset (`owner-reset.ts`, which also clears the delays, the attack state, the budget and the code counters).
2. The attack state and the shared budget: `noteFailure` (10 failures from unknown sources in 15 minutes start it for 30 minutes, renewed; audit `auth.sign_in_attack_started` replaces `auth.sign_in_locked`), `takeSignIn` (10 checks an hour and 240 a day for unknown sources on an account with no second factor; refused unchecked with one sentence, the same for a ghost address; `auth.sign_in_budget_exhausted` once an hour), `mfa.ts` `completeMfaSignIn` (5 wrong codes per (account, source) or per known device per 15 minutes, 10 per hour from unknown sources, a right code gives its try back; no account-wide code lock at sign-in). The notices: `lockout-notice.ts` (the person is told once "Someone tried to sign in to your account N times from n sources. They did not get in; your own sign-in was not blocked", and "You signed in from a new place", `GET /me/lockout-notice` returns `newPlace`), the Admin's in-app alert reworded, English and Arabic (`LockoutNotice.tsx`, `alerts.ts`, `ar-strings.ts`, `server-strings.ts`). No email, as the owner's rule says.
3. After the W3 review: no account-wide second-step lock remains (own-code checks are per session; the dead password lock code is deleted), the web service and the API both fail closed without the trusted source, the Admin's **Clear sign-in limits** (`POST /team/users/:id/clear-sign-in-limits`), malformed cookies ignored. See REVIEW-LATER (W3 fixes).
4. Production start: `assertSafeAuthConfig` refuses without `INTERNAL_PROXY_SECRET` (24 characters or more).
Tests: `packages/access/test/lockout-rule.db.test.ts` (wrong passwords from one source against many; B never touches A; the device cookie and its hash; a known device after 25 wrong passwords and with the budget used up; an outsider on the same network; another account's cookie; password change and reset; the state starts once; known failures do not count; the budget, the 11th refused unchecked, a ghost the same, once-an-hour audit; the state ends; an account with a second factor is not capped; IPv6 /64; the production refusal), `mfa.db.test.ts`, `auth.db.test.ts`, `lockout-notice.db.test.ts`, `apps/api/test/limits.db.test.ts` (over HTTP, with the cookie), `staff-mfa.db.test.ts`. No new route (the access walk is unchanged: `GET /me/lockout-notice` was already in it).

## Summary

| Part | Exists | Missing | Built |
|---|---|---|---|
| (a) pricing rules | markup rules, default, minimum (warning), approval policy, review log | nothing | nothing beyond the rulings (credit uplift and MARSA's validity removed) |
| (b) blocked countries | the setting, API write, screening and Send stop, read-only display | the Owner's editor; real-country check | editor, ISO check, tests |
| (c) credit-limit warning | complete (warns, never blocks, not on PDF or mail) | nothing | nothing |
| (d) lockout | throttle, account lock, notice, trusted source | the whole proposal | all three parts (ordered by the coordinator), tests, REVIEW-LATER defaults |
