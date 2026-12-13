> **Update 7 Dec 2026 (round 2.1, batch 2):** this plan is historical. The settings `quoteValidDays`, `paymentTermsNewCustomer` and `creditCostPctPer30` named below no longer exist (decisions 54 to 56, migration 0062), and sign-in no longer has an account-wide lock (`docs/records/HARDENING-LIMITS.md`).

> **13 Dec 2026 (owner, decision 76):** wherever this file says two-step sign-in is required of the Admin or the Owner, it is no longer: it is each person's own choice and off by default. The company-wide `mfa_required` setting stays and is off by default.

> **13 Dec 2026 (owner, decision 77):** the "markup" of this plan is now called the margin, and sections 3 and 7.1 are changed: the Owner no longer sets a default or minimum margin, margin rules or `approval_markup_policy` (the column stays, retired and not read), and there is no minimum-margin warning. When Managers is on and the RFQ's assignee has an active manager, the margin of EVERY quotation needs that manager's approval (7.1 reads as policy `always`); with no manager there is no approval. Each coordinator has a personal default margin (`app_user.default_margin_pct`) and Spot remembers the margin sent per customer and lane (`customer_margin`), only as a suggestion. Credit and protection-skip approvals, and the approval hash rules, are unchanged.

# Roles, approvals and "Not read as RFQs": plan (documents only, no code written)

Written 5 Dec 2026 against the owner's spec (Part 2, sections 2 to 6). Tags: **[verified]** = read in the file named; **[unverified]** = inferred or not read. This plan does not argue with the spec; where the spec is silent it gives a default and lists it under "Questions for the owner" (section 14). The companion plan for the Won step is `docs/plans/AFTER-WON.md`.

Files read for this plan: `packages/access/src/{permissions,team,company,owner-reset}.ts`, `packages/kernel/src/visibility.ts`, `apps/api/src/modules/{settings,team,mailbox,triage,outcome,send,aqeel,quotation}`, `apps/api/src/modules/quotation/rfq-access.ts`, `packages/mail/src/mailboxes.ts` (grep only), `packages/intake/src/{read/triage,read/classify,read/enquiry-rules,service/inbound,service/mail-access,service/unclaimed}.ts`, `packages/outcome/src/service/*`, `packages/quoting/src/{margin,quotation/terms,send/prepare}.ts`, migrations 0001, 0003, 0025, 0031, `e2e/specs/{outcome,team,ignored}.spec.ts`, `e2e/seed.ts` (grep only).

## 1. What exists today (the starting point)

- Two roles. `ROLES = ['owner','coordinator']` in `permissions.ts`; `app_user.role` and `auth_token.role` carry `CHECK (role IN ('owner','coordinator'))` (0001_spot.sql lines 188 and 250). A trigger (`app_user_keep_last_owner`) refuses to remove or demote the last active Owner. [verified]
- Thirteen permissions in one table (`MATRIX`): `settings.manage, team.manage, tariff.manage, margin.manage, policy.manage, alias.manage, sanctions.manage` are Owner only; `rfq.work, rfq.view, rfq.send, partner.manage, rates.manage` are both roles; `sanctions.review` is Owner plus conditional for a coordinator (named by the Owner, or the company setting `coordinators_may_clear`). [verified]
- Visibility: `rfqVisibleSql` returns TRUE for the Owner and for everyone when `company_setting.rfq_visibility = 'all'`; otherwise own (assignee, creator, forwarder, requester, passed-from) or unassigned. `canEditRfq` is true for the Owner always. `visibleRfq` and `mustEdit` (in `quotation/rfq-access.ts`) call them on every route that carries an RFQ id; a hidden RFQ answers 404. [verified]
- The same Owner-sees-everything rule appears in: the board list (`rfqs.controller.ts` `scope=all`, and the e2e specs use `/rfqs?scope=all&tab=all`), the archive and its numbers (`outcome/service/archive.ts` through `rfqVisibleSql`), Aqeel (`packages/aqeel/src/catalogue.ts` `find_rfqs` scope enum `mine|unassigned|all`; `service/tools.ts` line 91), pass-on (`canPassOn` true for the Owner; `passOnRfq`, `reassignRfq` in `intake/service/rfq.ts`), mailbox lists (`packages/mail/src/mailboxes.ts` lines 58 to 78: the Owner sees every mailbox and alone connects the common one), triage cards (`cardVisibleSql` adds `OR role='owner'`, so the Owner sees colleagues' cards), the "Not read as RFQs" list (the Owner gets `othersCounts` per person), and the unhandled-card alert (`alertUnhandledMail` goes to Owners, naming the person whose mailbox it is). [verified]
- Settings: one `PATCH /settings` for the Owner with 28 fields (`FIELDS` in `settings.controller.ts`), plus domains, holidays, aliases, assignment rules. Email templates are `settings.manage`. The audit log is read by the Owner only (`system/audit.controller.ts` line 14). Aqeel usage per person is Owner only. [verified]
- Markup: `company_setting.default_margin_pct`, `min_margin_pct` per mode (warning only, stored as `below_minimum` on the quotation), `margin_rule` table (Owner writes). Payment terms: optional switch, standard days, `payment_terms_max_days`, customer terms on the customer row (Owner writes), credit-limit warning (never a block), `credit_cost_pct_per_30` raising the suggested markup. [verified: `quotation/service.ts`, `margin/suggest.ts`, `quotation/terms.ts`]
- Not present: managers, an Admin, any approval table, per-user report screens, "template locks", "learning settings", a company protection document. [unverified for "template locks" and "learning settings": a grep for `template_lock` and `learning` found nothing; they are treated as new Owner settings to be defined, see question Q14.]

## 2. Data model: roles in `app_user` today and what is needed

| Item | Today | Needed (default) |
|---|---|---|
| Role column | `app_user.role` text, one value, `owner` or `coordinator` | Same single column, CHECK widened to `owner, coordinator, manager, admin` (new migration; applied migrations are never edited, per the "Migrations are locked" rule in SPOT-PLAN). `auth_token.role` (invites) widened the same way. |
| More than one role per login | not possible | **Proposal 1, not built.** If decided, `role` becomes a set (`app_user_role (user_id, role)` rows or `roles text[]`) and `Person.role` becomes `Person.roles`; see section 11. Everything below is written for one role per login. |
| Manager link | none | `app_user.manager_id uuid NULL`, FK `(tenant_id, manager_id) -> app_user`. CHECKs: `manager_id <> id`. A trigger refuses a `manager_id` unless the target is an active `manager` and the row's own role is `coordinator`; changing a user's role away from coordinator clears their `manager_id`; changing a manager's role or deactivating them clears every `manager_id` that points at them (with an audit row per coordinator and an alert to the Admin and the coordinator). One manager per coordinator; a manager has many coordinators; a coordinator may have none. |
| Last-holder rule | trigger: last active Owner | Extend to also keep one active Admin (the trigger is replaced in a new migration; never edited). |
| Managers switch | none | `company_setting.managers_enabled boolean NOT NULL DEFAULT false`. Admin writes it. While false: the Admin cannot assign managers; existing `manager_id` values are kept but ignored (a manager signing in sees nothing but "Managers are switched off"); pending approvals are cancelled when it is switched off (section 7.7). |
| Approval policy (Owner) | `min_margin_pct` (warning), `payment_terms_*` | New: `approval_markup_policy text CHECK IN ('none','below_minimum','always') DEFAULT 'none'`; `approval_wait_hours int` (working hours before the one reminder; default see Q6). Credit rule needs no new column: "the coordinator's allowance" is what the code already enforces, the customer's own days (or the company's `payment_terms_max_days` when the customer has none), see `creditDaysChoices` in `terms.ts` [verified]. |
| Protection switches (Admin) | none | `partner_protection_enabled boolean DEFAULT false`, `protection_case_new_customer boolean DEFAULT false`, `protection_case_new_partner boolean DEFAULT false`. Detail in AFTER-WON.md. |
| Company protection document (Owner) | none | `company_document` table; AFTER-WON.md. |
| RFQ visibility setting | `company_setting.rfq_visibility` ('own_and_unassigned' or 'all') | Removed (a new migration drops the column; `FIELDS.rfqVisibility`, `readSettings.rfqVisibility`, `Viewer.visibility` and `Visibility` type go with it). |
| Sanctions reviewer | `app_user.sanctions_reviewer` + `company_setting.coordinators_may_clear` | Kept, now Owner policy (names a reviewer among coordinators). The Owner is no longer a reviewer by role (the Owner does not work on RFQs): see Q9. |
| Approval records | none | New `approval_request` table, section 7. |
| Mail signs | none | `inbound_ledger.signs text[] NOT NULL DEFAULT '{}'`, section 9. |

## 3. Permission matrix (role x capability)

Derived from `MATRIX` in `permissions.ts`. `-` is no. "own" means own and unassigned RFQs as today. Rows marked NEW or SPLIT change the permission list.

| Capability (permission) | Coordinator | Manager | Owner | Admin | Today |
|---|---|---|---|---|---|
| Work RFQs: edit, claim, pass on, quote, source, outcome (`rfq.work`) | yes, own + unassigned | - | - | - | Owner and Coordinator |
| See RFQs (`rfq.view`) | own + unassigned | read-only: RFQs of their coordinators, with cost and markup (NEW `rfq.view_managed`) | - (proposal 2 adds read-only RFQs behind a report figure) | - | Owner all, Coordinator own |
| Send mail, press Send (`rfq.send`) | yes | - | - | - | Owner and Coordinator |
| Approve or decline markup, credit terms, protection-document skip (NEW `rfq.approve`) | - | yes, only their coordinators' RFQs, never their own work | - | - | n/a |
| Partners, their routes (`partner.manage`) | yes | - | - [Q10] | - | Owner and Coordinator |
| Rate sheets, FX rates (`rates.manage`) | yes | - | - [Q10] | - | Owner and Coordinator |
| Customers: create, edit own accounts (`canEditCustomer`) | yes | - | - (standing terms only, below) | - | Owner all |
| Customers' standing terms, credit terms (`policy.manage`) | - | - | yes | - | Owner |
| Default and minimum markup, markup rules (`margin.manage`) | - | - | yes | - | Owner |
| Approval policy, wait time, payment-terms policy, quote validity (RETIRED 7 Dec 2026, decision 56: the coordinator gives the date; no company setting), quote currency (SPLIT of `settings.manage`: NEW `policy.company`) | - | - | yes | - | Owner |
| Destination tariff (`tariff.manage`) | - | - | yes | - | Owner |
| Sanctions: name who is a reviewer, set "coordinators may clear" (NEW `sanctions.name`) | - | - | yes | - | Owner (team.manage / settings) |
| Sanctions: clear a hit (`sanctions.review`, conditional) | named coordinator, or any if the Owner allows | - | - [Q9] | - | Owner, conditional coordinator |
| Sanctions: import list files (`sanctions.manage`) | - | - | - | yes | Owner |
| Email template wording and template locks (`settings.manage` today; NEW `templates.manage`) | - | - | yes | - | Owner |
| Learning settings (NEW `learning.manage`, to be defined, Q14) | - | - | yes | - | n/a |
| Place aliases (`alias.manage`) | confirm one on an RFQ (`rfq.work`) | - | yes [Q10] | - | Owner |
| Assignment rules, working hours, holidays, unclaimed-alert hours | - | - | yes [Q10] | - | Owner |
| Company protection document: upload, replace (NEW `protection.document`) | - (uploads nothing, uses it) | - | yes | - | n/a |
| Performance reports per user (NEW `report.view`) | - | - | yes | - | n/a |
| Users, invitations, role, deactivation (`team.manage`) | - | - | - | yes | Owner |
| Managers switch and manager-to-coordinator assignment (NEW `team.managers`) | - | - | - | yes | n/a |
| Mailboxes: connect and manage the common mailbox, see the mailbox list (addresses and status only), disconnect (SPLIT) | connect and manage their own personal mailbox | - | - | yes | Owner for common; Owner sees all |
| Company domains; mail and WhatsApp integration; security (`mfa_required`, `mail_via_gateway`) (SPLIT of `settings.manage`: NEW `settings.system`) | - | - | - | yes | Owner |
| Caps: image reads per day, Aqeel daily questions and spend, send hourly cap | - | - | - | yes | Owner |
| Partner-protection switch and its two cases (NEW) | - | - | - | yes | n/a |
| Backups and export | - | - | - | yes | server command line only [unverified: no API route found] |
| Audit log | - | - | yes, all entries [Q11] | RFQ-free entries only: users, mailboxes, settings, integrations [Q11] | Owner |
| Aqeel (assistant) | yes, as the person | no (proposal 3) | no | no | Owner and Coordinator |
| Aqeel usage per person (counts) | - | - | - | yes (caps screen) | Owner |
| "Mail that needs a person" cards; "Not read as RFQs" rows | own mailbox + common mailbox | - | - | - | cards: Owner also; rows: own + common |
| Hand-over documents (operations, accounts) | yes, visible RFQs | read | - | - | Owner and Coordinator |

How it is built: `Role` gains `manager` and `admin`; `PERMISSIONS` gains the NEW rows; `MATRIX` is rewritten as above; `can()` stays "deny by default". `canEditCustomer` and `canSetAccountOwner` lose their `owner` branches (default: the Owner keeps setting an account owner for a customer, see Q10 and section 12). `rfqVisibleSql` becomes: coordinator = own or unassigned (as today); manager = same "own" test applied to each coordinator that has this manager, without "unassigned"; owner and admin = `FALSE`. `canEditRfq` returns true only for a coordinator who is the assignee or when the RFQ is unassigned; there is no role that edits as of right. Mutating routes already use `mustEdit`, so a manager is refused with 403 on every one of them without new route code [verified pattern; every route still needs the access walk, section 5].

## 4. Migration of today's Owners, existing companies and the first-company bootstrap

Today an Owner does everything, and the first login of a new company (`createCompany`, `packages/access/src/company.ts`) is one Owner invite. After this change the same person cannot be both Owner and Admin and coordinator without proposal 1.

**On upgrade (existing databases).** A server-side command in the style of `owner-reset` (never an HTTP route), `tools/scripts/roles-upgrade.ts`, run once per company:
1. `--dry-run` prints, for each active user: current role, open RFQs assigned to them, personal mailboxes, sanctions-reviewer flag, what the command would do.
2. Default mapping: existing coordinators stay coordinators. Existing Owners stay `owner`. The command requires `--admin-email` and creates an Admin invite (the same invite flow as `createCompany`); it refuses to finish while the company has no Admin. Nothing is deleted.
3. An Owner who has RFQs assigned to them, or a personal mailbox: the command lists them and refuses to continue until each is resolved by flag: `--owner-rfqs=unassign` (default: the RFQs become unassigned, `assigned_how='reassigned'`, timeline and audit line "released when roles changed", assignee alert) or `--owner-rfqs=to:<coordinator-email>`. The Owner's personal mailbox is paused and flagged "reconnect under a coordinator login" (the mail already in the ledger stays; no mail is read again).
4. Pending drafts the Owner wrote stay as they are; sending needs a coordinator now (an unassigned RFQ is claimed first).
5. `rfq_visibility = 'all'` companies: the setting is dropped; the audit log gets one line per company saying it was 'all'. No RFQ is changed.
6. Everything is audited (`roles.upgraded`), and the command is idempotent.

**New companies / the first-company bootstrap (one login).** `createCompany` creates an **Admin** invite instead of an Owner invite (the Admin does the technical setup first: domains, mailboxes, the Managers and protection switches, invitations). The Admin then invites the Owner and the coordinators. With one human, this needs three email addresses (for example plus-addresses of one mailbox) until proposal 1 is decided. **This is the single biggest decision in the plan** (Q1): proposal 1 removes the awkwardness for the owner's own small company and also decides the shape of the upgrade command, so it should be decided before the build starts. Default if the owner does not decide: no multi-role; three logins; the upgrade and bootstrap are written as above.
`owner-reset` (the lost password and authenticator way back in) is extended to an active Admin as well; the CLI help states it.

## 5. The access-walk re-run plan (what is tested, with which users)

An access walk exists in spirit as the visibility tests and e2e specs; there is no single file called access-walk [unverified]. The plan makes one script-driven test that generates its cases from the API's own route table, so a new route cannot be forgotten.

People (seeded, in two companies):
- **A**: coordinator. **B**: another coordinator (same company). **M**: manager of A and of nobody else. **O**: Owner. **D**: Admin. **X**: a coordinator in another company (with their own RFQ, partner, customer, mailbox).
- RFQs: R-A (assigned to A), R-B (assigned to B), R-U (unassigned), R-AB (made by A, passed on to B), R-X (company X).
- Mailboxes: A's personal, B's personal, the common mailbox, each with a card and a "Not read as RFQs" row that has a sign, plus a row without a sign (must not exist as a row in the list).

Cases (each as an API call and, for the key ones, a browser check):
1. **Coordinator**: A reads R-A, R-U, R-AB (read-only after passing on); A gets 404 (never 403) for R-B and R-X on every route that carries an RFQ id (read, edit, messages, send, outcome, hand-over documents, attachments, timeline, approvals); A's list, search, archive, Aqeel `find_rfqs`, alerts and counts never contain R-B. **This is the stated test: "a coordinator can open no RFQ that is neither theirs nor unassigned"**; it iterates every route with `:id` from the Nest metadata and fails if one returns 200 or 403 instead of 404.
2. **Another coordinator**: B symmetric; and B cannot see A's cards or A's "Not read as RFQs" rows (404 on the item routes, absent from the lists, absent from counts). A mail from the common mailbox is visible to both.
3. **The first one's manager**: M reads R-A and R-AB's assigned side, with cost and markup; M gets 404 for R-B and R-U (not their coordinators') and R-X; every mutating route (edit, send, claim, pass on, price change, customers, partners, settings, mail) returns 403; only the three approval routes work, and only on A's RFQs; M cannot approve a request where M is the requester (none exist, but the service refuses). M sees no card and no "Not read as RFQs" row of A.
4. **Owner**: O gets 404 on every RFQ-id route and sees no RFQ in any list or count; O has the reports, policy and document routes; O's report routes return aggregates only and no customer or reference. O cannot open A's cards or rows (the Owner branch is removed from `cardVisibleSql`) and the `othersCounts` field is gone.
5. **Admin**: D gets 404 on every RFQ-id route; sees no price, markup or report (the settings read for Admin omits `defaultMarginPct`, `minMarginPct`, payment-terms policy); D manages users, mailboxes (addresses and status, never mail), switches; D's audit-log view contains no RFQ-entity entries.
6. **Other company**: X reads nothing of this company on any route (the existing row-level security, tested again for the new tables: `approval_request`, `company_document`, `booking_leg`, and the changed `app_user`).
7. **Role switch and switch off**: with Managers off, M can sign in but sees nothing; with a coordinator's manager removed, pending approvals follow the rules in 7.7.
8. **Aqeel**: Aqeel as A cannot read R-B; the `all` scope no longer exists in the catalogue (a call with `scope:'all'` is a validation error); Aqeel as O, D, M exposes no RFQ tool; Aqeel cannot call any approval action (section 7.9).
9. **The e2e suite**: `e2e/seed.ts` and `auth.setup.ts` log in as `owner@e2e.test` and the specs call `/rfqs?scope=all&tab=all` and do RFQ work as the Owner [verified: `outcome.spec.ts`, `ignored.spec.ts`]. These all move to a coordinator login; specs that need the board's "All" use the coordinator's list; new specs for M, O, D. Expect the largest churn here (section 12).

## 6. Owner reports (section 2 of the spec; sized in section 13)

Per user, over a date range: RFQs handled (assigned and closed or sent), time to quote (working hours from creation to the first sent quotation; `stats.db.test.ts` already computes a time-to-quote and win rate for the archive [verified exists]), win rate (won / (won+lost)), lost reasons (counts by code), markup (average and spread of `margin_pct` on sent quotations, and how many below the minimum), partner response (share of partner requests answered, median working hours to the first reply). All from stored rows in a new `reports` module with its own SQL, not through `rfqVisibleSql`; the response is aggregates (counts, medians), never a customer name or RFQ reference (proposal 2 would add the RFQ list behind a figure). The Owner's archive screen is removed (the archive stays for coordinators over what they may see, and for managers over their coordinators).

## 7. Approval design

### 7.1 When approval is needed (evaluated server-side every time, never trusted from the page)
Only when `managers_enabled` and the RFQ's assignee has a `manager_id` that is an active manager. Otherwise today's behaviour: markup below minimum is a warning; credit beyond the customer's allowance is refused by the service; the coordinator may skip the protection document themselves with a reason recorded (AFTER-WON.md).
- **Markup on a quotation**: policy `none` never; `below_minimum` when the quotation's `below_minimum` flag is true; `always` for every quotation.
- **Credit terms on a quotation**: payment terms kind `credit` with days beyond the allowance (the choice list the service gives today). Within the allowance: no approval. Beyond it: approval is needed instead of the refusal.
- **Skipping the protection document**: the coordinator answers "No" to "Send the protection document to <partner> first?" and the approval is the manager's.

### 7.2 Tables
`approval_request`: `id, tenant_id, rfq_id, kind ('markup'|'credit'|'protection_skip'), subject_id (customer_quote id, or booking_leg id), terms_hash char(64), snapshot jsonb (what the manager is shown, frozen), requested_by uuid, requested_at, manager_id uuid, status ('pending'|'approved'|'declined'|'cancelled'), decided_by uuid, decided_at, decision_reason text (required on decline, 10 to 500 characters), reminder_at timestamptz, cancelled_why text`. One pending request per (rfq, kind, subject) by a partial unique index. RLS like every other table; `spot_app` may not DELETE (history stays).
A quotation that needs both markup and credit approval produces two requests (one per kind) sharing the same `terms_hash`; the send guard needs every required kind approved.

### 7.3 Tying approval to the commercial terms
`terms_hash = sha256(canonical JSON of {option_id, cost, currency, markup_pct, sell, payment_terms, valid_until, partner_quote_ids})`. A function `commercialHash(quote)` lives next to the quotation service. Any change of those fields in a draft quotation (re-pricing, another option, changed terms or validity) cancels the pending or approved request (status `cancelled`, `cancelled_why='terms changed'`), writes a timeline line, and a new request is made when the coordinator asks again. The hash is **recomputed at send**: `prepareSend` (`packages/quoting/src/send/prepare.ts`, the `m.kind === 'quotation'` branch) refuses with 409 `waiting_for_approval` unless every required kind has an `approved` row whose `terms_hash` equals the hash now. That makes the guard independent of whichever code path changed the quotation.

### 7.4 What the coordinator sees
The step is prepared (the quotation PDF and draft are made as today); the Send button is replaced by "Waiting for approval by <manager name>" with the reason (for example "markup 6% is below the company minimum 10%") and a "Ask again" action only after a change. `draftView` returns the state; the send route returns `waiting_for_approval`. The coordinator may still edit; editing cancels (7.3).

### 7.5 What the manager does
Alert (`alert.kind='approval_needed'`, text "<RFQ> needs your approval: markup", link to the RFQ page). On the RFQ page the manager sees the read-only RFQ, cost, markup, sell price, terms and the snapshot, and two buttons: Approve; Decline (reason required). The page is the only place a decision is made: there is no approvals inbox, no approval from the alert, no bulk approve. The manager's board marks RFQs "waiting for your approval" (navigation only). The manager changes nothing else; the decision route checks `can('rfq.approve')`, that the caller is the request's `manager_id`, that the request is `pending`, and that `terms_hash` still equals the current hash (else 409 "the terms changed, read again").

### 7.6 Reminder
A worker pass (same shape as `alertUnclaimed`: one `UPDATE ... WHERE reminder_at IS NULL RETURNING`) alerts the manager once after `approval_wait_hours` of **working hours** (the existing `workingHoursPassed` and the company calendar). Never twice, never outside working time. No auto-approve, no auto-decline, no escalation.

### 7.7 Edge rules (defaults, Q5)
- **Nobody approves their own work**: the service refuses when the decider is the requester, the RFQ's assignee, or its creator. (Needed only under proposal 1, but built in now.)
- RFQ passed on to a coordinator with another manager: pending requests are cancelled and asked again of the new manager (timeline lines).
- The coordinator's manager is changed by the Admin while a request is pending: the request is re-addressed to the new manager, one new alert.
- The coordinator's manager is removed, or Managers is switched off, while a request is pending: pending requests are cancelled and the coordinator proceeds under the no-manager rules; the timeline and audit say who removed the manager. (Risk: an Admin can unblock a coordinator by unlinking. It is audited; the Admin sees no RFQ, so this needs collusion; accepted.)
- Declined: the quotation cannot be sent as it is; the coordinator changes the terms (a new hash, a new request). A declined protection skip returns the leg to "Send the protection document first?" where the coordinator may answer Yes, or ask again with a new reason.
- Everything is on the timeline (`approval.requested/approved/declined/cancelled/reminded`) and in the audit log with the hash.

### 7.8 Where it plugs in (existing code)
`packages/quoting/src/quotation/service.ts` (compute `belowMinimum` already; add `commercialHash`), `quotation/terms.ts` (allowance), `quoting/src/send/prepare.ts` (the send guard), a new `packages/approval` or `packages/quoting/src/approval/` module, a worker pass next to `alertUnclaimedAll`, an `approvals` controller under `rfqs/:id/approvals`, web: RFQ page card and the manager's read-only mode.

### 7.9 Aqeel never approves
No approval tool in `packages/aqeel/src/catalogue.ts`; the approval routes are not decorated `@ViaAqeel` and the decision route refuses any request carrying the Aqeel marker (`via-aqeel.interceptor.ts`) with 403, tested; `no-auto-send.unit.test.ts` style test: a unit test greps that no file under `packages/aqeel` imports the approval module.

## 8. Settings split (who may PATCH which field)

`PATCH /settings` is split in two routes with disjoint field lists; each rejects a field that belongs to the other (400, not silently dropped).
- **Owner** (`policy.company`): `defaultMarginPct, minMarginPct, approvalMarkupPolicy, approvalWaitHours, paymentTermsEnabled, paymentTermsStandardDays, paymentTermsMaxDays` (`paymentTermsNewCustomer` and `creditCostPctPer30` were RETIRED on 7 Dec 2026 by decisions 55 and 54, and `quoteValidDays` by decision 56: migration 0062) [Q7: the last, proposal 7], `quoteCurrency, quoteValidDays, fxMaxAgeDays, volumetricDivisor` [Q10], `rfqWaitHours, unclaimedAlertHours, workingDays, workingStart, workingEnd, timezone` and holidays [Q10], `coordinatorsMayClear`, `blockedCountries` [proposal 7], aliases, assignment rules, templates and locks, learning, destination tariff, margin rules, customers' standing terms.
- **Admin** (`settings.system`): `commonMailboxAddress, mfaRequired, mailViaGateway, imageReadsPerDay, aqeelEnabled, aqeelDailyQuestions, aqeelDailyUsd, aqeelRetentionDays, sanctionsMaxAgeDays` (list-file age), `managersEnabled, partnerProtectionEnabled, protectionCaseNewCustomer, protectionCaseNewPartner`, domains, the send hourly cap, WhatsApp and mail integration.
- `GET /settings`: each role gets only its own group plus what every role needs to work (working calendar for the coordinators' clocks, quote currency). The Admin never receives markup, payment-terms or margin fields.
- Both write one `settings.changed` audit row per field with before and after (as today).

## 9. "Not read as RFQs": the exact rules

### 9.1 What exists today [verified: `inbound.ts`, `read/triage.ts`, `read/enquiry-rules.ts`]
A mail's ledger row ends as `noise` in three places: our own mail (line 124); `noiseReason()` (a no-reply or mailer-daemon sender, or the words unsubscribe / newsletter / out of office / automatic reply / delivery status / undeliverable, English and Arabic; line 126); and "not an enquiry" (line 295) when the rules found no shipping words (`looksLikeEnquiry` false: no `KEYWORDS`, or `NOT_AN_ENQUIRY`, or `OFFER_OR_BILL` without an ask), `mightBeEnquiry()` found no route-and-cargo, Arabic shipping words or ask, the mail is not an offer or bill, there is no unreadable attachment, it is not to the common mailbox from an outsider, and the sender is not a known customer contact or partner on a personal mailbox. **Every one of those rows is listed for 14 days today, including mail with no sign at all** (a lunch invitation, a newsletter without shipping words). The list shows sender, subject, time and reason; searchable; "Make an RFQ from it" refetches the mail. Cards ("Mail that needs a person") exist for unreadable, inside, unverified, ambiguous, failed and "other" cases, including **an outside person's mail to the common mailbox that has no shipping words at all** (labelled `probably_not_rfq`).

### 9.2 What counts as a sign of being an RFQ (proposed, exact)
A mail has a sign when at least one of these is true, read from the mail text (subject and first 4,000 characters of body, and the sender; the model is not needed). Each is pure code in a new `packages/intake/src/read/signs.ts`, returning the list of signs found (stored as codes):
- `S1 shipping_words`: matches `KEYWORDS` (quote, rate, enquiry, price, freight, shipment, shipping, FCL, LCL, FTL, LTL, container, cbm, TEU, FEU, booking, airfreight, AWB, pallets, trucks, RFQ and the Arabic words listed) or `ARABIC_SHIPPING` (`read/triage.ts`).
- `S2 route`: two places we know ("from X to Y", or two known place names) via `findRoutes`.
- `S3 cargo`: a container count and size, a weight or volume figure, TEU/FEU, an incoterm, FCL/LCL (the `cargo` regex in `mightBeEnquiry`).
- `S4 ask`: the `ASK_CUE` words (please quote, RFQ, rate request, "share your best rates", the Arabic ones).
- `S5 trade_paper`: `OFFER_OR_BILL` (statement of account, please remit, our invoice, invoice number, our new rates, rates effective, valid until, dear partner, the Arabic ones). This is what puts a plain invoice, a statement and a partner's rate circular on the list even when they have no S1 to S4 word.
- `S6 known_sender`: the sender is a saved customer contact or a freight partner address (today only used for personal mailboxes; proposed for every mailbox).
- `S7 only_attachment`: the mail's only content is an attachment or a scan or photo that could not be read (so a photographed RFQ is not lost). [Q12]
Not signs, alone: an automatic-mail marker (no-reply sender, unsubscribe, newsletter, out of office, bounce); our own mail; greetings, meetings, spam. A mail with only those has no sign.
Automatic markers plus a sign: listed (for example a carrier's no-reply mail that says "shipment booking"); our own mail is never listed.

### 9.3 Behaviour
- A mail with **no sign** is never listed, never shown, never a card, never the subject of an alert or a reminder, and never counted. It still gets a ledger row (needed so the same mail is not handled twice) with `signs = '{}'`; the list query adds `AND cardinality(l.signs) > 0`. Proposal 6 would also stop keeping its sender and subject (section 11).
- A mail with a sign and an outcome of `noise` is listed for 14 days (as built), searchable, with `Make an RFQ from it` (as built; the person decides). Row text shows reason plus the signs ("has shipping words and a route").
- Cards are gated the same way: the common-mailbox outsider card requires a sign (today it does not); `inside_other`, `unverified_sender`, `ambiguous_link` and `unreadable` cards require a sign or an attachment; **`processing_failed` is kept as a card even with unknown signs** (reading failed, so we do not know; fail towards a person looking) [Q12].
- The list is **passive**: no alert, no badge count on the board or sidebar, no reminder, no task, no "unhandled" clock. `alertUnhandledMail` is retargeted: it fires only for open cards (which always have a sign), and goes to the mailbox's own user (personal) or to every coordinator (common), never to the Owner, Manager or Admin, and names no sender or subject (as today).
- Visibility: a personal mailbox's cards and rows belong to that mailbox's user only: `cardVisibleSql` loses `OR role = 'owner'`; `ignoredVisibleSql` is unchanged (already own or common); the Owner `othersCounts` response is deleted; the `GET /triage/:id/mail` route's `may_open` check becomes a plain visibility check (404 for anyone else). Common mailbox cards and rows: every coordinator (not manager, Owner or Admin).
- Pre-upgrade rows: their text is not stored, so signs cannot be recomputed. Default: all existing `noise` rows get `signs='{}'` and drop out of the list; they would age out within 14 days anyway [Q12].

### 9.4 Tests
Table-driven unit tests per sign with English and Arabic (a plain invoice, a statement, a partner circular, a mail with shipping words judged not an enquiry, a lunch invitation, a no-reply bounce, a newsletter with shipping words, our own mail, a photo-only mail); DB tests: the ledger row, the list, search, the card gate, the alert/reminder generators produce nothing for a no-sign mail; access walk cases 1 to 4.

## 10. Look-back on "Start reading"

Already built [verified `mailbox.controller.ts` `reading`]: `lookbackDays` is 0, 1, 3 or 7, default 0 (no look-back), the `since` date is passed to `startReading`; old mail "follows every normal rule; nothing is sent". Changes: (a) who may start reading: the personal mailbox's user, and the Admin for the common mailbox (`mayStart` today: `mine` or Owner); (b) the sign rule applies to look-back mail exactly as to new mail (no extra code if `signs` is written at ingest); (c) the UI states the choice and that mail older than the choice is never read; (d) the 14-day list window is counted from the ledger row's `created_at` (the time Spot took the mail in) [verified in the SQL], so look-back mail enters the 14-day window when it is read, not when it was received: state this in the text on the screen [Q13]. Size S.

## 11. The seven proposals (not decided; none is built)

1. **One login, more than one role** (a small company's founder as Owner, Admin and coordinator). Would take: `app_user.role` -> a role set (`app_user_role` table or `roles text[]` with a CHECK), `Person.role` -> `Person.roles` through `can()`, `rfqVisibleSql`, `canEditRfq`, every `role === 'owner'` site (about 40 found: section 12), the invite flow (choose several), the last-holder triggers per role, the session payload, a role switcher or "all my roles at once" (Q: a combined view is simpler and matches the founder's reality), the sidebar. The rule "nobody approves their own work" becomes load-bearing: the approval service refuses when the decider is the requester, assignee or creator (already in 7.7); a founder who is Owner and coordinator with no manager skips approval entirely (no manager exists), a founder who is also the manager of their own RFQs cannot approve them; reports include the founder as a user. Risks: the access walk multiplies (each role set), the Admin-sees-no-RFQ rule is then weaker for that login (they would see RFQs through the coordinator role; correct but surprising), `last_owner` triggers. Size M, 3 to 4 days plus tests (largest cost: the e2e and access-walk matrix). **It also decides the bootstrap (section 4).**
2. **Owner opens, read-only, the RFQs behind a report figure.** Would take: report cells carry a filter spec; a read-only `GET /reports/rfqs?cell=...` returning a restricted RFQ view (no customer contact, no mail text; cost and markup shown since reports show markup); an `owner_report_view` audit row per open; the RFQ page in a read-only mode for the Owner for those ids only (a short-lived grant, `report_grant`). This is a deliberate hole in the "Owner does not work on RFQs" and in 404-for-hidden; the access walk gains a case. Size M, 2 days.
3. **A manager may ask Aqeel read-only questions about their coordinators' RFQs.** Would take: an Aqeel tool set for the manager role limited to read tools, `rfqVisibleSql` for the manager's Viewer, refusing every write tool and every approval tool; the daily caps count per manager; tests that the manager's Aqeel cannot see R-B. Size S to M, 1.5 to 2 days.
4. **An "away" switch for a coordinator, so new RFQs go to unassigned.** Would take: `app_user.away_since`; assignment (`intake/service/assignment.ts`, `lanes` allotment, `own_mailbox` and lane rules) skips an away person; a coordinator's own personal-mailbox RFQs still go to them unless the person decides otherwise [Q]; existing RFQs stay assigned; an indicator on the team list; audited. Size S, 1.5 days.
5. **Who may release an RFQ to unassigned (the Owner, or only on deactivation by the Admin).** Today no one can release; the Owner may reassign (to be removed). Would take: a `release` action (assignee set to NULL, `assigned_how='released'`) behind a permission; option A Owner (breaks "Owner does not work on RFQs" slightly but is policy); option B the Admin's deactivation releases that person's open RFQs automatically (the Admin sees no RFQ, so a count only). Size S, 1 day. Default if the owner decides nothing: B for deactivation (otherwise a deactivated person's RFQs are stranded: they are invisible to everyone but the deactivated person), nothing else.
6. **For mail with no sign, keep no sender or subject, only that a mail was seen and when.** Would take: write `from_addr = NULL, subject = NULL` on a `noise` row with `signs = '{}'`, keeping `message_key`, `received_at`, `mailbox_id`, outcome and a fixed reason; the `inbound_ledger_final_has_reason` check still holds with a fixed reason text; the sign check must run before the row is finalised (it does: it runs at finish); the existing `UPDATE` at "received" stage writes the sender and subject first (line 70 area), so the first write must be delayed or scrubbed when the outcome is known (scrub on finish). Size S to M, 1.5 days. Cost: loses the ability to answer "did you get my mail" for such mail; gain: nothing to leak.
7. **Earlier additions to keep or drop.** The **credit-limit warning** (`creditLimitWarnings` in `terms.ts`; never a block): keeping costs nothing, dropping removes about 60 lines and its tests and the customer fields `credit_limit, credit_currency`. The **setting that raises the suggested markup when credit is offered** (`credit_cost_pct_per_30`, `creditCostPoints`): a suggestion only; dropping removes one setting and the suggestion line. The **company's blocked-country list for sanctions** (`blocked_countries`, `blockedCountries`): dropping removes the company list and the review it opens (the SPOT-PLAN decision 3 Dec said empty by default). Each is S, 0.5 day to drop, 0 to keep. Default: keep all three, Owner-owned, until the owner decides.

## 12. Removal list (what goes, and the Owner-only behaviours the new definitions do not list)

Goes (spec): the company setting `rfq_visibility` (column, `FIELDS` entry, `readSettings`, web setting); the `Viewer.visibility` and `Visibility` types and the `'all'` branch of `rfqVisibleSql`; the board's `scope=all` (the controller accepts `mine`, `unassigned` only; the `tab=all` meaning "everything I may see" stays and is renamed in the UI to avoid the word "All"); Aqeel's `scope: 'all'` (`catalogue.ts`, `tools.ts`) and any word of it in answers.

Owner-only behaviours not listed in the new Owner definition (each with my default; none are silently dropped, Q10):
1. See and edit every RFQ (`rfqVisibleSql`, `canEditRfq`): removed.
2. Pass on any RFQ (`canPassOn` true for the Owner, `passOnRfq`): removed; the assignee passes their own.
3. Reassign any RFQ (`reassignRfq`, `AssigneeControls` reassign button): removed (proposal 5 covers release).
4. See colleagues' triage cards and `othersCounts`: removed.
5. List every mailbox and connect or manage the common one: moves to the Admin (addresses, status, pause, disconnect; never mail or cards).
6. Alerts to Owners: unclaimed RFQ alert (`alertUnclaimed` notifies every coordinator and the Owner): Owner removed from recipients; unhandled-card alert: retargeted (9.3).
7. Archive and its win-rate numbers over all RFQs: replaced by reports for the Owner (section 6); the archive stays for coordinators and, read-only, managers.
8. Read the audit log: the Owner keeps it, the Admin gets a filtered view [Q11].
9. Aqeel usage per person (`aqeel.controller` `usage`): moves to the Admin (caps).
10. Reviewing sanctions hits as Owner (`canReviewSanctions` true for owner): removed; reviewers are named coordinators [Q9].
11. Set or change the account owner of any customer (`canSetAccountOwner`, `CustomerView` `isOwner`) and edit any customer (`canEditCustomer`): default keep the Owner's right to set an account owner (policy-like, and needed when a coordinator leaves) and to edit standing terms; edit of other customer fields moves to coordinators as the existing rule says.
12. Invite, change roles, deactivate (`team.manage`): moves to the Admin; the Owner can still name a sanctions reviewer.
13. Partners, rate sheets, FX rates: the Owner loses them (coordinators keep them "as now") [Q10].
14. Aliases, assignment rules, working hours, holidays, quote currency, volumetric divisor, FX max age: stay with the Owner by default [Q10].
15. `mfa.ts` line 107 `role !== 'owner'` and `owner-reset.ts`: extended to the Admin [unverified what line 107 guards; to read before build].
16. The web: `Sidebar` (Owner sees Audit), `TeamView` ("suggest a second Owner" becomes "suggest a second Admin"), `MailboxesView`, `customers/[id]` page, settings page, `invite/[token]` copy (Owner or Coordinator only), `RfqActions` reassign button.

## 13. Sizes (days, one developer, including tests)

| # | Work | Size | Days |
|---|---|---|---|
| 1 | Migration: roles widened, `manager_id`, switches, last-admin trigger, drop `rfq_visibility`, `inbound_ledger.signs`, `approval_request` | M | 2 |
| 2 | `permissions.ts`, `rfqVisibleSql`, `canEditRfq`, route sweep (every controller guard), `Viewer`, session and sidebar per role | L | 5 |
| 3 | Settings split (Owner and Admin routes and pages), `createCompany` -> Admin invite, invites with four roles, `owner-reset` for Admin, manager assignment UI | M | 3 |
| 4 | Mailboxes to Admin, cards and rows visibility, alert retargeting, removal of `othersCounts` | M | 2 |
| 5 | "Not read as RFQs": `signs.ts`, ledger writes, list and card gating, tests, hide old rows | M | 3 |
| 6 | Approval engine: service, hash, send guard, alerts, reminder pass, RFQ-page card, manager read-only view, tests | L | 6 |
| 7 | Owner reports (six measures, screen, tests) | M | 4 |
| 8 | Upgrade command with dry run, tests on a copy of the e2e seed | M | 2 |
| 9 | Access walk generator, e2e re-seed and rework to coordinator logins, new specs for M, O, D, X | L | 5 |
| 10 | Look-back text and rules | S | 0.5 |
| | **Total** | | **32.5** |
| P1..P7 | Proposals (not built): P1 M 3.5; P2 M 2; P3 S-M 2; P4 S 1.5; P5 S 1; P6 S-M 1.5; P7 S 0.5 each to drop | | 12 |

## 14. Build order and risks

Order: 1 (migration) -> 2 (permissions and visibility, with the access-walk generator written first so it fails loudly, item 9's generator) -> 3 (settings split, Admin and invites) -> 4 (mailboxes, cards, alerts) -> 5 (signs and list) -> 6 (approval engine) -> 8 (upgrade command) -> 9 (e2e rework, new specs) -> 7 (reports) -> 10. AFTER-WON.md starts after 1 to 3 and 6 (the skip approval reuses the engine; the Owner's document upload needs the Owner role split). Doing item 2 as a single change is safer than piecemeal: a half-done role matrix leaves an Owner who can still open RFQs.

Risks: (1) the bootstrap and one-login companies (Q1); (2) the sweep touches every controller, a missed route is a data leak, hence the generated access walk; (3) e2e churn: all specs now log in as the Owner and use `scope=all` [verified]; (4) deactivated people's RFQs are stranded (invisible to all) until proposal 5; (5) an Owner who is also a daily RFQ user (today's reality) loses their working tool on upgrade; (6) the Admin can unlink a manager to dissolve a pending approval (audited); (7) hiding all pre-upgrade `noise` rows is a visible change; (8) "template locks" and "learning settings" are not defined anywhere in the code [unverified], so their size is not included; (9) existing migrations are locked, so dropping `rfq_visibility` is a new migration and the old CHECK constraints must be replaced by name (`app_user_role_check`) [unverified: constraint names not read].

## 15. Questions for the owner (each with my default)

- **Q1** Decide proposal 1 (one login, several roles) before the build, because it decides the bootstrap and the upgrade. Default: not built; bootstrap with an Admin invite and three logins; the founder uses plus-addresses.
- **Q2** On upgrade, what happens to an existing Owner who works RFQs? Default: stays Owner; their RFQs become unassigned (or go to a named coordinator); their personal mailbox is paused; an Admin invite is required.
- **Q3** Does a manager see unassigned RFQs? Default: no, only RFQs where their coordinators are the assignee or "own" in the existing sense.
- **Q4** May a manager have no coordinators, and may a coordinator's manager be changed freely? Default: yes to both, audited; a pending request moves to the new manager.
- **Q5** Edge rules in 7.7 (cancel on terms change, cancel when the manager is removed or Managers is switched off, decline means change the terms). Default as written.
- **Q6** "The company's wait" for the manager reminder: which setting? Default: a new `approval_wait_hours` initialised from `unclaimed_alert_hours` (4 working hours), not `rfq_wait_hours` (48, which waits on outside parties).
- **Q7** Is "the coordinator's allowance" for credit the customer's own terms (or the company maximum), as built? Default yes; no per-coordinator allowance.
- **Q8** Decline reason length. Default 10 to 500 characters, same as the sanctions note.
- **Q9** Who clears a sanctions hit now that the Owner does not work RFQs? Default: only coordinators the Owner names (and everyone if the Owner switches on "coordinators may clear"); a company with none named is told on the page "ask the Owner to name a reviewer". Managers do not clear.
- **Q10** The Owner-only items the spec does not list (section 12, items 11, 13, 14). Default: Owner keeps aliases, assignment rules, working hours and calendar, quote currency, FX age, volumetric divisor and the right to set an account owner; the Owner loses partners, rates and FX rate entry to coordinators ("as now").
- **Q11** Audit log: Owner all; Admin only entries about users, mailboxes, settings and integrations (no RFQ entries, because they carry prices). Default as stated.
- **Q12** Signs: are S5 (invoice words), S6 (known sender) and S7 (attachment only) right? Is a card for `processing_failed` kept even with unknown signs? Hide all pre-upgrade `noise` rows? Default: yes to all three signs, yes to the processing_failed card, yes hide old rows.
- **Q13** Look-back and the 14-day window: count from when Spot took the mail in. Default yes, stated on screen.
- **Q14** "Template locks" and "learning settings": what are they? Default: not sized; I need one sentence each (I found nothing in the code).
- **Q15** Proposals 1 to 7: decide, or leave. Defaults in section 11 (only 5B and keep-all-three of 7 have a default behaviour).
