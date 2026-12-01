/**
 * The stable identifier on every API error: `error_code`. A client branches on it, never on the English `message` (which may be reworded or translated) and never on `code` (the message template the web
 * translates from, D-63, which is a sentence). Documented for integrators in docs/reference/API-ERRORS.md; a unit test keeps this list and that note in step.
 *
 * Where it comes from, in order: the error's own `reason` (or `code`) when it is a plain identifier such as plan_cancelled; otherwise one the HTTP status implies (not_found, forbidden, ...).
 * An identifier is never reused for a different meaning and never removed while a client may rely on it: add a new one instead.
 */
export const STATUS_ERROR_CODES: Readonly<Record<number, string>> = {
  400: 'bad_request', 401: 'unauthenticated', 402: 'payment_required', 403: 'forbidden', 404: 'not_found', 405: 'method_not_allowed', 406: 'not_acceptable', 409: 'conflict', 410: 'gone',
  413: 'payload_too_large', 415: 'unsupported_media_type', 422: 'unprocessable', 429: 'rate_limited', 500: 'server_error', 501: 'not_implemented', 502: 'bad_gateway', 503: 'unavailable', 504: 'gateway_timeout',
};

/** The identifiers an API error can carry beyond the status defaults: what each means and the status it comes with. */
export const ERROR_CODES: Readonly<Record<string, { status: number; meaning: string }>> = {
  module_not_licensed: { status: 403, meaning: 'The company does not have the module this action belongs to. The module is named in `module`.' },
  module_read_only: { status: 403, meaning: 'The module is in its grace period: its data can be read, nothing can be changed. The module is named in `module`.' },
  plan_cancelled: { status: 402, meaning: 'The plan is cancelled. Reading and export still work; changes are refused.' },
  plan_past_due: { status: 402, meaning: 'The invoice is overdue past the grace days (PAST_DUE_GRACE_DAYS). Reading and export still work; changes are refused.' },
  company_suspended: { status: 403, meaning: 'The company is suspended by the platform operator. Sign-in and changes are refused.' },
  company_closed: { status: 403, meaning: 'The company is closed. Sign-in and changes are refused.' },
  signup_closed: { status: 403, meaning: 'Self sign-up is closed; the platform operator creates companies.' },
  module_not_open: { status: 403, meaning: 'Sign-up asked for a module that is not open for self sign-up.' },
  hand_to_operations: { status: 409, meaning: 'A company that has Operations hands a won Sales job to Operations instead of closing it as won.' },
  incomplete: { status: 409, meaning: 'A step still has open items; `gaps` lists them. Repeat the request with `acknowledge` to move on anyway.' },
};

const PLAIN = /^[a-z][a-z0-9_]{1,63}$/;

/** The stable identifier for an error response. `body` is the response object Nest built (or null for a bare string). */
export function errorCodeFor(status: number, body: Record<string, unknown> | null): string {
  for (const k of ['reason', 'code'] as const) { const v = body?.[k]; if (typeof v === 'string' && PLAIN.test(v)) return v; }
  return STATUS_ERROR_CODES[status] ?? (status >= 500 ? 'server_error' : 'bad_request');
}
