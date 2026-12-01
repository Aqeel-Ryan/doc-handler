---
type: reference
status: current
summary: "The one error shape every API failure has, and the stable error_code to branch on. For anyone writing a client or an integration."
aliases: ["API errors", "error_code"]
tags: [marsa/api]
---
# API errors

Every failure the API sends has this shape (served in full at `GET /openapi.json`, `components.schemas.Error`):

```json
{ "statusCode": 402, "error": "Payment Required", "error_code": "plan_cancelled", "reason": "plan_cancelled", "message": "Your plan is cancelled, so changes are switched off. ..." }
```

- **`error_code`** is the stable identifier. **Branch on this.** It is always present.
- `message` is English for a person. It can be reworded or translated: never match on it.
- `code` and `params`, where present, are the message template the web translates from ([[docs/reference/DECISIONS]] D-63). `code` is a sentence, not an identifier.
- `reason` is set by some routes. When it is a plain identifier it is also the `error_code`.

Code lives in `packages/kernel/src/error-codes.ts` and `apps/api/src/common/coded-errors.ts`.

## Where `error_code` comes from

1. The error's own `reason` (or `code`), when it is a plain lowercase identifier such as `plan_cancelled`.
2. Otherwise the HTTP status: 400 `bad_request`, 401 `unauthenticated`, 402 `payment_required`, 403 `forbidden`, 404 `not_found`, 405 `method_not_allowed`, 409 `conflict`, 410 `gone`, 413 `payload_too_large`, 429 `rate_limited`, 5xx `server_error` and its relatives.

An error nobody expected is a plain 500 `server_error` with no detail; it is logged and captured on the server.

## Specific codes

These come with the status shown, on top of the status defaults. Identifiers are never reused for another meaning and never removed while a client may rely on one.

| `error_code` | Status | Meaning |
|---|---|---|
| `module_not_licensed` | 403 | The company does not have the module this action belongs to. The module is named in `module`. |
| `module_read_only` | 403 | The module is in its grace period: its data can be read, nothing can be changed. |
| `plan_cancelled` | 402 | The plan is cancelled. Reading and export still work; changes are refused. |
| `plan_past_due` | 402 | The invoice is overdue past the grace days (`PAST_DUE_GRACE_DAYS`, default 7). Reading and export still work; changes are refused. |
| `company_suspended` | 403 | The company is suspended by the platform operator. Sign-in and changes are refused. |
| `company_closed` | 403 | The company is closed. Sign-in and changes are refused. |
| `signup_closed` | 403 | Self sign-up is closed (`REGISTER_MODULES=none`); the platform operator creates companies. |
| `module_not_open` | 403 | Sign-up asked for a module that is not open for self sign-up (`REGISTER_MODULES`, default `sales`). |
| `hand_to_operations` | 409 | A company that has Operations hands a won Sales job to Operations instead of closing it as won. |
| `incomplete` | 409 | A step still has open items; `gaps` lists them. Repeat the request with `acknowledge` to move on anyway. |

## What a billing or company state refuses

Reading is never refused for billing reasons. Changing is refused (any method other than GET, HEAD, OPTIONS) except sign-in, sign-out and the account pages (`/auth`, `/me`, `/health`). Order of checks: company suspended or closed, then plan cancelled, then plan past due beyond its grace. A company with no plan row, a trial or an active plan is not refused. The check is `apps/api/src/common/plan-gate.ts`.
