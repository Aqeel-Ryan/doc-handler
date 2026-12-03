/**
 * The one typed error of the sourcing services. The API turns `code` into a status and shows `message` to the person (every message says what to do next).
 *   invalid    the input is wrong (a bad email, an amount that is not above zero, a date that is not a date)
 *   conflict   the state does not allow it (a name already taken, a draft that was already sent, a stage that cannot move)
 *   not_found  the row is not there (or belongs to another company: the two look the same)
 *   not_ready  waiting is still right (sourcing cannot close before a quote or the deadline)
 *   refused    a rule says no on purpose (the text would show the customer to a partner)
 */
export type SourcingErrorCode = 'invalid' | 'conflict' | 'not_found' | 'not_ready' | 'refused';
export class SourcingError extends Error {
  constructor(readonly code: SourcingErrorCode, message: string) { super(message); this.name = 'SourcingError'; }
}

/** The actor the automation writes as: timelines say "Automatic" for it. */
export const SOURCING_ACTOR = 'system:sourcing';

export const EMAIL_RE = /^[^@\s,;<>]+@[^@\s,;<>]+\.[^@\s,;<>]+$/;
/** A name as it is compared for "one partner per name": lower case, single spaces. */
export const nameNorm = (s: string): string => s.trim().toLowerCase().replace(/\s+/g, ' ');
/** First `n` characters by code point (a surrogate pair is never cut in half) with NUL removed (Postgres text cannot hold it). */
export const clip = (s: string, n: number): string => { const t = s.split('\u0000').join(''); const a = Array.from(t); return a.length > n ? a.slice(0, n).join('') : t; };
