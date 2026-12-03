/**
 * The one typed error of the rate-sheet services (the same codes as the other services; the API turns `code` into a status and shows `message` to the person).
 *   invalid    the input is wrong (a name, a currency, a file with nothing in it)
 *   conflict   the state does not allow it (an active sheet is never changed; a sheet that is not a draft is not activated; a quotation was already sent)
 *   not_found  the row is not there (or belongs to another company: the two look the same)
 *   refused    a rule says no on purpose (a file with problems is not imported unless the person says to leave the bad lines out)
 */
export type RatesErrorCode = 'invalid' | 'conflict' | 'not_found' | 'refused';
export class RatesError extends Error {
  constructor(readonly code: RatesErrorCode, message: string, readonly params: Record<string, unknown> = {}) { super(message); this.name = 'RatesError'; }
}
