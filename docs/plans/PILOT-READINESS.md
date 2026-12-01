---
type: plan
status: current
summary: "The gate before the first pilot customer: each requirement, met / not met / unverified, with its evidence. Written 21 Nov 2026, updated after the security, quotes and accessibility session. Three rows block the pilot: real-scan accuracy, the D-08 decision, and a production backup."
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
| Arabic and English, right to left, in every journey | **partly met** | layout right to left on 56 screens, every interface string in the components has Arabic (lint, parity test, browser check: [[docs/records/ARABIC-UI]]). **Not met:** server-composed text (API and workflow messages, timeline, emails, alerts, task titles) is English, and all Arabic is unreviewed by a native speaker (END-CHECKLIST N) |
| Sea, air and road quotes from the company's own sheets | **met** | `rates.db.test.ts`, `rates-air-road.db.test.ts`, `air-road.unit.test.ts` |
| An emailed air or road enquiry becomes a quote draft, English and Arabic | **met on made-up mail** | `rates-air-road.db.test.ts`, the browser journey, [[docs/records/AIR-ROAD-ENQUIRY-EVAL]]. **Not measured on real mail** (END-CHECKLIST M) |
| No customs rule, tariff or price invented | **met** | rates, borders and rules come only from imported data; "No rule configured" otherwise |

## Security and privacy

| Requirement | Status | Evidence |
|---|---|---|
| Tenant isolation at the database | **met** | row-level security on 123 tables, isolation tests, isolation at load size |
| No critical advisory in production dependencies | **met** | `audit-gate`: 0 critical |
| No high advisory in production dependencies | **met** | sharp 0.35.5, postal-mime 4.2.1, multer 2.5.0, zod 4.6.7: `AUDIT-ACCEPTED.json` is empty, `pnpm audit --prod` shows no high or critical; moderate and low remain and are not gated |
| Security headers, request ids, secret and dependency scanning in CI | **met** | [[docs/records/ASVS-L2-REVIEW]] |
| Tamper-evident audit log | **met, with one limit** | per-company hash chain, daily verification and alert, tamper tests (D-58, `audit-chain.db.test.ts`). Not caught: someone who rewrites chain, head and checkpoints together; keep the daily head hashes outside the database (END-CHECKLIST L) |
| Encryption-key rotation without breaking data | **met** | versioned keys and a re-encrypt job, tested end to end (D-57, `key-rotation.db.test.ts`, [[docs/guides/runbooks]] section 3) |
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
| Full unit, database, golden and browser (English and Arabic) suites green on the final commit | **met** | the closing run recorded in [[docs/plans/PROGRESS]] |
| Accessibility: WCAG 2.1 AA, automated | **see record** | [[docs/records/WCAG-AUDIT]] |
| Accessibility: keyboard only, every module home, Tasks, File page, review, public tools, English and Arabic | **met (automated)** | `keyboard.spec.ts`, 40 tests, [[docs/records/WCAG-AUDIT]] |
| Accessibility: screen-reader pass (VoiceOver, Arabic and English) | **not met** | needs a person |
| Dev-only variables cannot change a test result | **met** | `vitest.setup.ts` override, `test-env.unit.test.ts` |

## Commercial and data

| Requirement | Status |
|---|---|
| Plan prices, payment route, invoice numbering | **not met** (yours: F13) |
| Retention period confirmed with a broker | **not met** (PRE-DEPLOY-CHECKLIST item 7) |
| Customer implementation playbook (discovery, set-up, shadow run, tuning, live) | **not met**: not written; the shadow-mode sorting and agreement report it would rely on exist |
