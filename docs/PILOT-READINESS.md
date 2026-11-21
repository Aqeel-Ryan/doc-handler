---
type: plan
status: current
summary: "The gate before the first pilot customer: each requirement, met / not met / unverified, with its evidence. Written 21 Nov 2026 at the end of the hardening phase. Four rows block the pilot: real-scan accuracy, the two reachable high advisories (postal-mime, sharp), the D-08 decision, and a production backup."
aliases: ["Pilot readiness"]
tags: [marsa/plan, marsa/ops]
---
# Pilot readiness checklist

Status words: **met** (a test, a run or a record shows it), **not met**, **unverified** (could not be checked here). The blocks, in the order that matters, are in [[docs/END-CHECKLIST]] ("Start here"). A pilot starts when every **not met** row marked *blocks* is met or accepted by you in writing.

## Product

| Requirement | Status | Evidence |
|---|---|---|
| Nothing is sent, filed or written outside without a person's approval | **met** | `no-auto-send.unit.test.ts` (a structural test over every send path), ApprovalGate |
| Every extracted field shows where it was read and by which model | **met** | evidence boxes, `extracted_field.read_model`; [[docs/guides/model-routing]] |
| Supplier-invoice scan accuracy (target 18/190 misses) | **met on made-up scans** | 10/190 on the parity gate, 6/152 in the routing eval ([[docs/EVAL_REPORT]]). **Not measured on real scans** |
| Accuracy on real scans and phone photos | **not met** *blocks* | needs your ~50 scans (END-CHECKLIST F) |
| Arabic and English, right to left, in every journey | **met** | the end-to-end suite runs every journey in both, plus the accessibility check |
| Sea, air and road quotes from the company's own sheets | **met** | `rates.db.test.ts`, `rates-air-road.db.test.ts`, `air-road.unit.test.ts` |
| No customs rule, tariff or price invented | **met** | rates, borders and rules come only from imported data; "No rule configured" otherwise |

## Security and privacy

| Requirement | Status | Evidence |
|---|---|---|
| Tenant isolation at the database | **met** | row-level security on 123 tables, isolation tests, isolation at load size |
| No critical advisory in production dependencies | **met** | `audit-gate`: 0 critical |
| No high advisory reachable from outside | **not met** *blocks* | `postal-mime`, `sharp` ([[docs/records/AUDIT-ACCEPTED.json]]) |
| Security headers, request ids, secret and dependency scanning in CI | **met** | [[docs/records/ASVS-L2-REVIEW]] |
| Tamper-evident audit log | **not met** | append-only only; a hash chain is open |
| Encryption-key rotation without breaking data | **not met** | no key versioning ([[docs/guides/runbooks]] section 3) |
| Production malware scanning | **not met** | a no-op scanner in development; none chosen |
| An independent security test | **not met** | none done; this review is a code review |
| Where model processing may happen for real documents (D-08) | **not met** *blocks* | your decision |

## Operations

| Requirement | Status | Evidence |
|---|---|---|
| Restore procedure tried on a copy, migrated forward | **met on the dev database** | [[docs/records/RESTORE-DRILL]] |
| A production backup exists and a restore from it was tried | **not met** *blocks* | hosting not chosen |
| Load: one company, 20 mailboxes, a day of mail | **met for our processing** | [[docs/records/LOAD-TEST]]; model and OCR time not measured |
| Operator is told when cost goes over the ceiling | **met in code, unconfigured** | needs `OPERATOR_ALERT_*` set |
| Someone is told when jobs fail or the site is down | **not met** | structured logs and an observability interface exist; no error tracker or pager chosen |
| Runbooks: restore, rollback, keys, queue, outage, cost alert, exposure | **met** | [[docs/guides/runbooks]] |

## Quality gates

| Requirement | Status | Evidence |
|---|---|---|
| Full unit, database, golden and browser (English and Arabic) suites green on the final commit | **met** | the closing run recorded in [[docs/PROGRESS]] |
| Accessibility: WCAG 2.1 AA, automated | **see record** | [[docs/records/WCAG-AUDIT]] |
| Accessibility: keyboard and screen-reader pass | **not met** | needs a person |

## Commercial and data

| Requirement | Status |
|---|---|
| Plan prices, payment route, invoice numbering | **not met** (yours: F13) |
| Retention period confirmed with a broker | **not met** (PRE-DEPLOY-CHECKLIST item 7) |
| Customer implementation playbook (discovery, set-up, shadow run, tuning, live) | **not met**: not written; the shadow-mode sorting and agreement report it would rely on exist |
