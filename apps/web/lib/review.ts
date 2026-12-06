/**
 * THE ONE FUNCTION every confirm, correct and reject on the review screens goes through (decision 23, S2). It takes what the person did and runs it:
 *   kind        what the person did: confirmed what was shown, corrected it, or rejected it
 *   screen      where: "check_request", "review_price", or the RFQ page
 *   field       which field or decision (a code: "customer_name", "customer_address", "image_fields", "customer", "duplicate_hold", "coverage", "choose_option", "markup", ...)
 *   shown       the value the person was shown
 *   confirmed   the value the person confirmed (the same as `shown` for a plain confirm; the corrected value for a correction; null for a reject)
 *   shownFrom   where the shown value came from ("read from the mail", "typed", "read from an image", "the partner's reply", ...), or null
 * It STORES NOTHING YET. The review log (learning, part 1) hooks in here, and only here, next round: `onReview` is the hook point and is empty. The action itself (`act`) is returned untouched.
 */
export type ReviewKind = 'confirm' | 'correct' | 'reject';
export interface ReviewAction<T> { kind: ReviewKind; screen: 'check_request' | 'review_price' | 'rfq_page'; field: string; shown: unknown; confirmed: unknown; shownFrom: string | null; act: () => Promise<T> }

/** The hook point for the review log (next round). Empty on purpose. */
export const onReview: Array<(a: Omit<ReviewAction<unknown>, 'act'>, ok: boolean) => void> = [];

export async function reviewAction<T extends { ok?: boolean } | null | undefined>(a: ReviewAction<T>): Promise<T> {
  const { act, ...what } = a;
  const result = await act();
  const ok = !!result && (result as { ok?: boolean }).ok !== false;
  for (const f of onReview) f(what, ok);
  return result;
}
