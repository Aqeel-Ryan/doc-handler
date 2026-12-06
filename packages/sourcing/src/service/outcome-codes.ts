import { DECLINE_REASONS, type Tx } from '@spot/db';

/**
 * What became of a partner's quote, and why a partner declined (decision 47: each company's data is its own dataset; the outcome is the label).
 * RULES only, no model: the code of a decline comes from the partner's own words by the patterns of DECLINE_REASONS (packages/db/src/code-lists.ts); the words stay where they were.
 * Nothing here changes a quote's `status`, a price, or what is sent. A quote that was superseded (replaced by a newer one from the same partner) keeps no outcome: it was never live when the RFQ closed.
 */
const DECLINE_RES = DECLINE_REASONS.filter((r) => r.pattern).map((r) => ({ code: r.code, re: new RegExp(r.pattern, 'i') }));

/** The code of a decline: 'no_reason_given' when there are no words, the first rule that matches, else 'other'. */
export function declineReasonOf(words: string | null | undefined): string {
  const t = (words ?? '').trim();
  if (!t) return 'no_reason_given';
  for (const r of DECLINE_RES) if (r.re.test(t)) return r.code;
  return 'other';
}

const LIVE = `status IN ('received', 'selected') AND outcome IS NULL`;

/**
 * An RFQ closed with `ending` (won, lost, expired or cancelled): its live partner quotes get an outcome.
 * won: the quotes of the chosen option are 'won'/'selected', the others 'lost'/'not_selected'.
 * any other ending: a quote whose own validity had passed on the closing day is 'expired'/'validity_passed', the rest 'lost'/'rfq_<ending>'.
 * Returns how many quotes were labelled.
 */
export async function closePartnerQuotes(tx: Tx, rfqId: string, ending: 'won' | 'lost' | 'expired' | 'cancelled', closedAt: Date): Promise<number> {
  let n = 0;
  if (ending === 'won') {
    const chosen = (await tx.query(`SELECT o.partner_quote_ids FROM rfq r JOIN quote_option o ON o.tenant_id = r.tenant_id AND o.id = r.chosen_option_id WHERE r.id = $1`, [rfqId])).rows[0]?.partner_quote_ids as string[] | undefined;
    if (chosen?.length) n += (await tx.query(`UPDATE partner_quote SET outcome = 'won', reason_code = 'selected' WHERE rfq_id = $1 AND id = ANY($2::uuid[]) AND ${LIVE}`, [rfqId, chosen])).rowCount ?? 0;
    n += (await tx.query(`UPDATE partner_quote SET outcome = 'lost', reason_code = 'not_selected' WHERE rfq_id = $1 AND ${LIVE}`, [rfqId])).rowCount ?? 0;
    return n;
  }
  return (await tx.query(
    `UPDATE partner_quote SET
       outcome = CASE WHEN valid_until IS NOT NULL AND valid_until < $3::timestamptz::date THEN 'expired' ELSE 'lost' END,
       reason_code = CASE WHEN valid_until IS NOT NULL AND valid_until < $3::timestamptz::date THEN 'validity_passed' ELSE $2 END
     WHERE rfq_id = $1 AND ${LIVE}`, [rfqId, `rfq_${ending}`, closedAt])).rowCount ?? 0;
}

/** An RFQ was reopened: the labels its closing wrote are cleared (a quote the partner withdrew keeps its label). */
export async function reopenPartnerQuotes(tx: Tx, rfqId: string): Promise<number> {
  return (await tx.query(`UPDATE partner_quote SET outcome = NULL, reason_code = NULL WHERE rfq_id = $1 AND outcome IN ('won', 'lost', 'expired')`, [rfqId])).rowCount ?? 0;
}

/** A partner declined after quoting: the quotes it still held on this RFQ are labelled 'withdrawn'. Their `status` is untouched (the comparison reads status; this only labels). */
export async function withdrawPartnerQuotes(tx: Tx, rfqId: string, partnerId: string, exceptReplyId: string | null = null): Promise<number> {
  return (await tx.query(
    `UPDATE partner_quote SET outcome = 'withdrawn', reason_code = 'partner_withdrew' WHERE rfq_id = $1 AND partner_id = $2 AND ${LIVE} AND ($3::uuid IS NULL OR reply_id IS DISTINCT FROM $3)`,
    [rfqId, partnerId, exceptReplyId])).rowCount ?? 0;
}
