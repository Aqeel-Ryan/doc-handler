/**
 * The one typed error of the quoting services (the same codes as the sourcing services; the API turns `code` into a status and shows `message` to the person).
 *   invalid    the input is wrong (a margin outside 0..99.99, a country that is not two letters)
 *   conflict   the state does not allow it (a quotation was already sent; the RFQ is not at a stage where it can be compared)
 *   not_found  the row is not there (or belongs to another company: the two look the same)
 *   refused    a rule says no on purpose (an incomplete or not-eligible option cannot be chosen)
 */
export type QuotingErrorCode = 'invalid' | 'conflict' | 'not_found' | 'refused';
export class QuotingError extends Error {
  /** `params`: what the screen needs to explain a refusal (for the acknowledgement: the list of what is not priced). */
  constructor(readonly code: QuotingErrorCode, message: string, readonly params: Record<string, unknown> = {}) { super(message); this.name = 'QuotingError'; }
}
