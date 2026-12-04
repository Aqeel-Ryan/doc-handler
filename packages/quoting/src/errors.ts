/**
 * The one typed error of the quoting services (the same codes as the sourcing services; the API turns `code` into a status and shows `message` to the person).
 *   invalid    the input is wrong (a margin outside 0..99.99, a country that is not two letters)
 *   conflict   the state does not allow it (a quotation was already sent; the RFQ is not at a stage where it can be compared)
 *   not_found  the row is not there (or belongs to another company: the two look the same)
 *   refused    a rule says no on purpose (an incomplete or not-eligible option cannot be chosen)
 *   coverage_question  choosing needs the answer to "Does this rate cover delivery to <destination>?" (422, params {destination, quoteIds, questions: [{quoteId, destination, read, sentence, preAnswer: 'yes'|'no'|null, prePlace}]})
 *   place_unresolved   the place typed for where a rate stops is not one known place (422, params {suggestions}): pick it from the list
 */
export type QuotingErrorCode = 'invalid' | 'conflict' | 'not_found' | 'refused' | 'coverage_question' | 'place_unresolved';
export class QuotingError extends Error {
  /** `params`: what the screen needs to explain a refusal (for the acknowledgement: the list of what is not priced). */
  constructor(readonly code: QuotingErrorCode, message: string, readonly params: Record<string, unknown> = {}) { super(message); this.name = 'QuotingError'; }
}
