export type SanctionsErrorCode = 'invalid' | 'conflict' | 'not_found' | 'forbidden' | 'too_large';

/** A refusal with a plain English message the API passes on (the web shows it in the reader's language). */
export class SanctionsError extends Error {
  constructor(readonly code: SanctionsErrorCode, message: string, readonly details: string[] = []) { super(message); this.name = 'SanctionsError'; }
}

/** The one line on every screen for "no lists loaded". It never blocks anything. */
export const NO_LISTS_LINE = 'Sanctions lists are not loaded: this was not screened.';
/** Said to a coordinator whose send a match blocks while nobody is named to review matches. */
export const NO_REVIEWER_LINE = 'No sanctions reviewer is named: ask the Owner.';
/** What every screen says about the check, so nobody reads it as clearance. */
export const NAME_CHECK_NOTE = 'This is a name check against the lists you loaded, not clearance.';
