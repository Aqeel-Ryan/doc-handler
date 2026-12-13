# MARGIN (owner's order, 13 Dec 2026): what the build agent did

Checked against DECISIONS.md: decision 77 added; decisions 12, 19, 28, 42, 53 to 57, 60 to 65 read; no conflict found. A one-line note under 19 and the two role-definition amendments are the only edits to older text. Not covered by a decision and accepted under W12: the rows added to `docs/records/REVIEW-LATER.md` ("Margin (owner order)"). [verified] = a test or a read of the file; [unverified] = not run.

## Built
- **Naming** [verified: web unit tests, tsc]: every English "markup" the user reads became "margin" (quotation form, approval card and alerts, reports, team, handover, WhatsApp staff line, API error texts, guides); the old derived read-out is "profit as a share of the selling price"; Arabic in `apps/web/lib/ar-strings.ts` (the markup wording kept, the derived read-out has its own). Code names, columns, test ids and the frozen Aqeel tools unchanged.
- **Margin rules page removed** [verified]: page, `MarginRules.tsx`, both sidebar entries, the page-gate row. The Owner's policy form lost the default margin, the minimum and the approval choice (the card is now "Manager's approval" with the reminder hours). The Owner's default-margin question left the interview (Admin 3, Owner 4). Tables, columns and old API routes stay dormant.
- **Manager approval for every shipment** [verified: `approval.db.test.ts`, `approvals-api.db.test.ts`]: with Managers on and an active manager, `needsOf` always asks for the margin whatever `approval_markup_policy` holds; no manager, no approval. Credit and protection-skip unchanged; hash and staleness rules untouched.
- **Personal default** [verified]: migration 0081 `app_user.default_margin_pct`; Account page card "My default margin (%)"; `GET/PUT /me/default-margin`; audit entry without the figure.
- **Customer-lane memory** [verified]: migration 0082 `customer_margin` (row-level security, grants, dictionary entries, `pnpm dictionary` run); written in `markQuotationSent` only (a sent quotation); `suggestMargin` order customer-lane, customer, personal default, company default, none (sources `customer_lane`, `customer`, `personal_default`, `company_default`, `none`); "Suggested margin: X% (your last quote to this customer on this lane / your last quote to this customer / your default)" on Set the price; never applied silently.
- **Customer section** [verified API, [verified] browser for the empty card]: "Margins" card on the customer page, `GET /customers/:id/margins`, `PUT` and `DELETE /customers/:id/margins/:marginId`; own rows only; Manager, Owner and Admin get 404.
- **Docs**: decision 77 and the amendments; ROLES.md dated note; DECISIONS-TESTS row 77; FINAL.md line; guides (new `margins.md` replaces `markup-rules.md`; check-and-price, customers, account, approvals, policy, setup, team, reports, system, settings, payment-terms, booking, compare-and-quotation, coming-soon, README); ACCESS-WALK.md; DATA-DICTIONARY regenerated; hand-check list in `HAND-CHECKS-BATCH-7.md`; W12 rows in REVIEW-LATER.

## Tests run (output under the scratchpad) and results
- `packages/quoting` margin (8), approval (14), quotation: pass. New: suggestion order, memory written at send and not from a draft, list/edit/remove/default scoping, no minimum warning.
- `apps/api` margins-api (5, new), access-walk (10) and walk-ids, approvals-api, compare-api, review-api, revised-quotation, send, whatsapp-staff/standin/api, pricing-round, payment-terms, roles, onboarding, booking, learning, review-log: pass after updating the tests that asserted the old wording or the old policy.
- `packages/db` (dictionary, rls, migrations-locked, tenant-data), kernel, access: 20 files pass. Web unit (i18n parity, design, page gates, onboarding), aqeel ui-names and frozen tools: pass. tsc clean for quoting, kernel, outcome, aqeel, db, api, web.
- Browser (separate stack, English): margins (new), compare, quotation, customers, shell, owner (policy test rewritten) pass; 49 passed.

## Failures that are not from this change [verified by reading them; not fixed]
- `admin.spec.ts` "security ... always required" (old decision-76 wording), `admin.spec.ts` and `owner.spec.ts` "/rfqs lands on Team / reports" (the RFQs page of 12 Dec now exists): stale specs.
- `packages/aqeel replay` "pasted requests i1 no cassette", `packages/intake air-iata CNSGH`, `intake enquiry.unit` tsc error, `kernel system-mail` Arabic count scan, `sealed-store operator_mfa`, `api.db` public-route list (forgot-password), the evals gate (dirty tree, sorter-final recording missing, cargo-facts-product 73 to 70): all outside the margin files.

## Left (needs the owner or a recording)
- Aqeel's planner tool descriptions, its `open_screen` list and its answer lines still say "markup": they sit in the recorded prompt and cassettes (changing them is a new prompt version and a re-recording, W6). The screen name `margin_rules` now opens Customers. Said in REVIEW-LATER.
- The margin Arabic is AI-written; the native review is open.
- Only the empty "Margins" card is walked in the browser; the edit and remove of a remembered margin are walked through the API tests.
