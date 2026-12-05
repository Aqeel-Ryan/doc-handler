import type { Tx } from '@spot/db';
import { HABIT_MIN_RFQS, type DraftLanguage } from '@spot/kernel';

/**
 * The customer's habits, from their OWN past actions only (decision 37 item 5): the language of what the company sent them and the lanes they usually ask for. Worked out live from earlier
 * RFQs of the same customer, never stored, never from the words of a mail, and shown only when at least HABIT_MIN_RFQS earlier RFQs support the habit. Email only: WhatsApp is not built.
 */
export interface CustomerHabits {
  /** How many earlier RFQs the customer has (this one excluded). */
  earlierRfqs: number;
  /** The language of what was sent to them, when at least 3 earlier RFQs agree. */
  language: { value: DraftLanguage; rfqs: number } | null;
  /** Lanes asked for in at least 3 earlier RFQs, most often first (at most 3). */
  lanes: Array<{ origin: string; destination: string; rfqs: number }>;
  channel: 'email';
}

export async function customerHabits(tx: Tx, customerId: string | null, exceptRfqId: string | null): Promise<CustomerHabits> {
  const none: CustomerHabits = { earlierRfqs: 0, language: null, lanes: [], channel: 'email' };
  if (!customerId) return none;
  const ids = (await tx.query(`SELECT id FROM rfq WHERE customer_id = $1 AND ($2::uuid IS NULL OR id <> $2)`, [customerId, exceptRfqId])).rows.map((r) => r.id as string);
  if (ids.length < HABIT_MIN_RFQS) return { ...none, earlierRfqs: ids.length };
  // one language per RFQ: the one of its latest customer-facing mail that a person SENT
  const langs = (await tx.query(
    `SELECT DISTINCT ON (m.rfq_id) m.rfq_id, m.language FROM rfq_message m
      WHERE m.rfq_id = ANY($1) AND m.status = 'sent' AND m.kind IN ('customer_questions', 'customer_reply', 'quotation', 'customer_reminder')
      ORDER BY m.rfq_id, m.sent_at DESC NULLS LAST`, [ids])).rows as Array<{ language: DraftLanguage }>;
  const byLang = new Map<DraftLanguage, number>();
  for (const l of langs) byLang.set(l.language, (byLang.get(l.language) ?? 0) + 1);
  const top = [...byLang.entries()].sort((a, b) => b[1] - a[1])[0];
  const language = top && top[1] >= HABIT_MIN_RFQS ? { value: top[0], rfqs: top[1] } : null;
  const lanes = (await tx.query(
    `SELECT coalesce(o.name, l.origin_text, l.origin_locode) AS origin, coalesce(d.name, l.dest_text, l.dest_locode) AS destination, count(DISTINCT l.rfq_id)::int AS n
       FROM rfq_lane l LEFT JOIN ref_unlocode o ON o.code = l.origin_locode LEFT JOIN ref_unlocode d ON d.code = l.dest_locode
      WHERE l.rfq_id = ANY($1) AND coalesce(o.name, l.origin_text, l.origin_locode) IS NOT NULL AND coalesce(d.name, l.dest_text, l.dest_locode) IS NOT NULL
      GROUP BY 1, 2 HAVING count(DISTINCT l.rfq_id) >= $2 ORDER BY n DESC, 1 LIMIT 3`, [ids, HABIT_MIN_RFQS])).rows as Array<{ origin: string; destination: string; n: number }>;
  return { earlierRfqs: ids.length, language, lanes: lanes.map((x) => ({ origin: x.origin, destination: x.destination, rfqs: x.n })), channel: 'email' };
}
