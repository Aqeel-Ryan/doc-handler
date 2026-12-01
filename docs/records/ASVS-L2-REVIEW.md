---
type: record
status: current
summary: "21 Nov 2026: OWASP ASVS L2 review by reading the code and tests, with what was fixed (security headers, X-Powered-By, critical dependency advisories, request ids) and what is open (no CSP for scripts, in-memory rate limits). Closed later the same day: the 8 high dependency advisories, the audit hash chain and key versioning."
known-issues:
  - "Done by reading code and tests and running the suites, not by a penetration test or an external reviewer: an unknown number of findings remain. ASVS has about 280 L2 requirements; this review covers the controls listed, by chapter, and says 'not reviewed' for the rest"
  - "No Content-Security-Policy for scripts and styles (Next.js inlines scripts; a nonce-based policy is a task of its own); only frame-ancestors, base-uri, form-action and object-src are set"
tags: [marsa/ops, marsa/security]
---
# OWASP ASVS L2 review (21 Nov 2026)

Method: read the code and tests behind each control, run the unit, database, golden and end-to-end suites, run `pnpm audit`, and add tests for what was fixed. **verified** = a test or a command I ran shows it; **read** = I read the code and did not run an attack; **open** = a gap; **not reviewed** = not looked at. This is not a penetration test.

## Fixed in this review

| Finding | Fix | Test |
|---|---|---|
| 6 critical and 25 high advisories in production dependencies (Next.js: remote code execution in image optimisation, middleware authorisation bypass, denial of service; fast-xml-parser; body-parser; path-to-regexp; postcss) | Next.js 15.1.3 to 15.5.29; overrides for fast-xml-parser, body-parser, path-to-regexp, postcss; **0 critical, 8 high remain** (below) | `tools/dev/audit-gate.mjs` in CI; web build and the end-to-end suite on the new Next |
| No security headers on the web app | `X-Frame-Options`, `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy`, HSTS, and a CSP limited to `frame-ancestors/base-uri/form-action/object-src` | `web-headers.unit.test.ts` |
| API answered with `X-Powered-By: Express` and no hardening headers | removed; `nosniff`, `frame-ancestors 'none'`, `no-referrer`, `no-store` on every response | `security-headers.db.test.ts` |
| No request id in logs; no structured logs | one request id per call (a caller's only if it is a plain token), returned as `X-Request-Id`, on every log line with the tenant; ids and tokens collapsed out of logged paths; vendor-neutral observability interface | `observability.unit.test.ts`, `request-log.unit.test.ts`, `security-headers.db.test.ts` |
| No secret or dependency scanning in CI | `.github/workflows/security.yml`: `tools/dev/secret-scan.mjs` and `tools/dev/audit-gate.mjs`, weekly too; Dependabot for npm and Actions | `secret-scan.unit.test.ts`, `audit-gate.unit.test.ts` |

## Open (in order of weight)

1. ~~8 high advisories~~ **Closed 21 Nov 2026.** `sharp` 0.35.5 (OCR and vision cassettes re-recorded, golden gate passes), `postal-mime` 4.2.1, `multer` 2.5.0 (an override under Nest 10.4.22) and `zod` 4.6.7; `docs/records/AUDIT-ACCEPTED.json` is empty and `pnpm audit --prod` reports no high or critical advisory. Moderate and low advisories remain and are not gated.
2. ~~Audit log is not tamper-evident~~ **Closed 21 Nov 2026 (D-58, migration 0094).** Per-company hash chain, written by a trigger, readable but not writable by the app role; daily verification with an operator alert; tamper detection tested. Residual: an attacker who rewrites chain, head and checkpoints together is not caught by the database alone (the daily head hashes are logged and sent so they can be kept elsewhere).
3. **No script CSP.** XSS would run. React escapes by default and no `dangerouslySetInnerHTML` was found in `apps/web` (searched), which lowers the risk; it does not remove it.
4. **Rate limits are in memory per process** (`RateLimiter`, `auth.controller.ts`; PRE-DEPLOY-CHECKLIST item 12): with two API processes the limit doubles. Move to Redis.
5. ~~No key versioning~~ **Closed 21 Nov 2026 (D-57).** Every encrypted value names its key, several keys are active, `pnpm keys:reencrypt` rotates them; tested end to end ([[docs/guides/runbooks]] section 3).
6. **Malware scanning is a port with a no-op in development** (`NoopScanner`); the production scanner is not chosen or tested.
7. **SSRF:** outbound HTTP exists (Telegram, tracking providers, the operator alert). Destinations are fixed provider hosts or configuration, none comes from a document or a mail (read); no allow-list test exists.

## By chapter

| ASVS | Control | Status | Evidence |
|---|---|---|---|
| V2 Authentication | Passwords hashed with Argon2id | verified | `login.db.test.ts` ("stored as Argon2id") |
| | Email verification, single-use hashed reset links, TOTP two-step sign-in with a 5-attempt challenge, recovery codes | read | `packages/access/src/auth.ts`, `mfa.ts`; RFC 4226/6238 vectors in tests |
| | Sign-in, reset and registration rate limits | verified in a single process | `RateLimiter` tests; open item 4 |
| | Account enumeration on sign-in and reset | not reviewed | |
| | Password length and breached-password policy | not reviewed | |
| V3 Session | httpOnly, Secure, SameSite cookies verified by `login.db.test.ts`; `__Host-` prefix in production and revocation (`revoked_at`) read | verified / read | `login.db.test.ts`; `auth.ts`, `auth.guard.ts` |
| | CSRF | read in part | a CSRF cookie is defined (`CSRF_COOKIE` in `auth.guard.ts`); the check itself was not re-read; the end-to-end journeys and API tests send it, so a missing check would not show |
| V4 Access control | Every route declares a module or is platform-only; roles and permissions enforced server-side; 403 tests | verified | `ModuleGuard`, `PermissionGuard`; module and permission tests in the suite |
| | Tenant isolation at the database | verified | row-level security on 123 tables (restore drill), `tenancy.db.test.ts`, isolation at load size ([[docs/records/LOAD-TEST]]) |
| | Margins hidden without `margin.view` | verified | `rates.db.test.ts` |
| V5 Validation | Request bodies validated with zod schemas, unknown keys refused (`.strict()`) on the settings routes read | read | controllers |
| V6 Cryptography | Two-step secrets and mailbox tokens: AES-256-GCM, 12-byte random IV per value, key id and purpose bound in as additional data, several keys with rotation (D-57) | verified | `keyring.unit.test.ts`, `key-rotation.db.test.ts` |
| V7 Logging | Append-only audit with a hash chain (D-58); structured logs with request and tenant ids; no content or secrets in logs | verified | `audit-chain.db.test.ts`; `observability.unit.test.ts` redaction |
| V8 Data protection | `Cache-Control: no-store` for documents and API responses | verified | `security-headers.db.test.ts`; `documents.controller.ts` |
| V9 Communications | TLS | not reviewed | hosting not chosen (END-CHECKLIST); HSTS now sent |
| V10 Malicious code | Dependency scanning; secret scanning | verified (new) | CI workflow |
| V12 Files | Size limits on uploads; type checks; malware scan port | read | `FileInterceptor` limits; open item 6 |
| V13 API | CORS limited to `WEB_ORIGIN`; no automatic send (ApprovalGate); structural test of every send path | verified | `no-auto-send.unit.test.ts` |
| V14 Configuration | Production refuses dev settings; headers; no framework banner | verified | `assertSafeAuthConfig`; header tests |
| Other chapters (V1 architecture, V11 business logic, V1x) | | not reviewed | |
