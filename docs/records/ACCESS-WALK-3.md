# Access walk 3: approvals and reports (Roles round 2, 5 Dec 2026)

New routes, and how the walk covers them. Tests: `apps/api/test/access-walk.db.test.ts` (the generated walk, one new kind), `apps/api/test/approvals-api.db.test.ts` (the six-person walk with a second manager and another company), `apps/api/test/reports-api.db.test.ts`, `apps/api/test/no-auto-send.unit.test.ts` (Aqeel and approvals). Rate limits: `apps/api/src/common/rate-limit.guard.ts` and `docs/records/HARDENING-LIMITS.md`.

| Route | Kind in the walk | Who reaches it |
|---|---|---|
| `GET /rfqs/:id/approvals` | `rfq` | whoever may read the RFQ: the coordinator, their manager (read only). Another coordinator, another manager, another company: 404. The Owner and the Admin: 404 (or 403). |
| `POST /rfqs/:id/approvals/ask` | `rfq` | the RFQ's coordinator (assignee). The manager: 403. Others as an RFQ route. |
| `POST /rfqs/:id/approvals/:aid/approve` and `/decline` | `approver` (new) | ONLY the manager the request is addressed to. Coordinators, the Owner (an also-coordinator Owner too), the Admin: 403 (`rfq.approve` is the manager's alone). Another manager, or any person of another company: 404 on the RFQ. The right manager with another RFQ's request id, or with an unknown or malformed id: 404. A request carrying an Aqeel card header: 403 `aqeel_cannot_approve`. |
| `GET /reports?from&to` | no-parameter route, Owner only | the Owner (also-coordinator or not). Coordinators, the manager and the Admin: 403, with any query. Another company's Owner reads that company only. |

The `approver` kind is left out of the "another parent's child under the caller's own RFQ" pass (a role refusal comes before any RFQ is looked at); `approvals-api.db.test.ts` walks that case with the manager himself.

Checks that are not routes: the request's own rules (the request is this RFQ's, pending, addressed to this manager, not their own work, the terms hash still the one asked about, a decline reason of 10 to 500 characters) are in `packages/quoting/test/approval.db.test.ts`. Reports' figures, the other company's data never counted and "aggregates only" (no reference, id, customer, price of one RFQ or text anywhere in the answer, tested by key and by value) are in `packages/outcome/test/reports.db.test.ts`.

Second pass (ids in query, body and headers): the reports `from` and `to` are dates; the approvals controller reads the Aqeel card header only to refuse it.

## Final run (Roles round 3, 5 Dec 2026): six people, every route

Run: `pnpm exec vitest run --project db apps/api/test/access-walk apps/api/test/approvals-api apps/api/test/roles.db` (32 tests, all passed). The walk is generated from the running app's own route table.

**Statement: each role can open only what section 2 of `docs/plans/ROLES.md` gives it.** The six people: Sara (coordinator), Omar (another coordinator), Mina (Sara's manager), the Owner, the Admin, and a coordinator of another company (the walk also tries that company's Owner and Admin).

Evidence (printed by the walk's `afterAll`, `ACCESS-WALK routes: ...`):

| What | Count |
|---|---|
| Routes registered by the running app (the `__e2e` test routes left out) | 185 |
| of which with an object id (each classified by kind: rfq, person, mailbox, company, owner, admin, reviewer, approver) | 109 |
| without an id (each classified by who may enter: coordinator, manager, Owner, Admin, public, filtered) | 70 |
| path parameters that are not an object id (classified, nothing to leak) | 6 |
| Calls made, by person | Sara 179, Omar 176, Mina 256, Owner 191, Admin 199, other company's coordinator 109, its Owner 131, its Admin 109 |

Routes that fell outside the matrix: none. A route the walk cannot classify fails the first test; a classified route that is no longer registered fails it too; the second and third tests list every "hole" (a person who reached what the matrix refuses, or was refused what it grants) and expect an empty list; the whole database is compared before and after (nothing changed by a refused call). Results: no hole, no unclassified route. The coordinator-opens-no-other-RFQ test (404, never 403, on every route with an RFQ id) passed for Sara on Omar's and Omar on Sara's; the Owner, the Admin and Mina (not her coordinator's) are refused on an unassigned RFQ as well.

**Owner permissions not in the Owner definition** (`packages/access/src/permissions.ts`, the Owner column): `policy.company`, `margin.manage`, `policy.manage`, `tariff.manage`, `sanctions.name`, `audit.business`, `report.view` are all in the definition (policy, markup rules, standing terms, tariff, reviewers, business audit, reports; the second-batch additions cover assignment rules, working hours, holidays, blocked countries, which `policy.company` and the Owner-only assignment-rule and holiday routes hold). One is not listed as such: `templates.manage` (the wording of the emails Spot writes, `/email-templates`). The definition names "template locks", which no decision defines; the email wording was kept with the Owner on that reading. Two read powers follow from the definition and are not separate rows: the Owner reads the customers list (to set standing terms) and `GET /team` returns the Owner the names of the people an RFQ can go to (assignment rules, reviewers), no emails. The Owner also receives the "possible sanctions match" alert (as the one who names reviewers), with no RFQ link. All four are flagged to the owner in the round report.

## Round 2.2 (revised quotation)

One route added to the walk (`apps/api/test/access-walk.db.test.ts`): `GET /rfqs/:id/quotation/version?version=n`, a read of one version of an RFQ's quotation (a replaced one included). Same reach as `GET /rfqs/:id/quotation`: the assignee (and any coordinator while it is unassigned) and the Owner's own RFQs as before; a Manager reads the RFQs of the coordinators they manage and changes nothing; the Admin and other companies get 404. `POST /rfqs/:id/quotation/revise` is unchanged in reach (it now also needs a revision open; 409 otherwise).
