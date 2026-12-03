// Shared by the outcome db tests: a sent quotation made by hand (rows only: no PDF, no mail), on the sourcing test kit's worlds.
import { randomUUID } from 'node:crypto';
import type { Tx } from '@spot/db';
import { mkPartner, route, type World } from '../../sourcing/test/service-kit.ts';

export { addPlaces, appDb, cleanup, H, markSent, mkPartner, mkRfq, NOW, route, withTenant, workWeek, world, type World } from '../../sourcing/test/service-kit.ts';

/** A quotation that was SENT at `sentAt` (default NOW), valid until `validUntil`; cost 1000 and markup 12 give 1120. Returns the ids. */
export async function sentQuote(tx: Tx, w: World, rfqId: string, o: { sentAt: Date; validUntil: string; cost?: number; markup?: number; sell?: number; language?: 'en' | 'ar' | 'both'; partnerName?: string; partnerId?: string }) {
  const pname = o.partnerName ?? `Han River ${randomUUID().slice(0, 6)}`;
  const partnerId = o.partnerId ?? await mkPartner(tx, { name: pname, routes: [route('CN', 'QA')] });
  const cost = o.cost ?? 1000, markup = o.markup ?? 12, sell = o.sell ?? Math.round(cost * (1 + markup / 100) * 100) / 100;
  const pq = (await tx.query(
    `INSERT INTO partner_quote (tenant_id, rfq_id, partner_id, currency, unit_amount, unit, total_amount, transit_days, carrier, source, status) VALUES (app_current_tenant(), $1, $2, 'USD', $3, 'per_container', $4, 28, 'MSC', 'hand', 'selected') RETURNING id`,
    [rfqId, partnerId, cost / 2, cost])).rows[0].id as string;
  const opt = (await tx.query(
    `INSERT INTO quote_option (tenant_id, rfq_id, run_id, partner_quote_ids, partner_names, currency, price, complete, routing, transit_days) VALUES (app_current_tenant(), $1, $2, $3, $4, 'USD', $5, true, 'direct', 28) RETURNING id`,
    [rfqId, randomUUID(), [pq], [pname], cost])).rows[0].id as string;
  const msg = (await tx.query(
    `INSERT INTO rfq_message (tenant_id, rfq_id, kind, status, recipient_basis, to_addrs, subject, body, language, rfc_message_id, created_by, sent_at) VALUES (app_current_tenant(), $1, 'quotation', 'sent', 'customer', ARRAY['buyer@zebrafinch.example'], 'Quotation', 'Our quotation is attached.', $2, '<q1@spot.test>', $3, $4) RETURNING id`,
    [rfqId, o.language ?? 'en', `user:${w.user}`, o.sentAt])).rows[0].id as string;
  const q = (await tx.query(
    `INSERT INTO customer_quote (tenant_id, rfq_id, version, option_id, currency, cost_amount, margin_pct, sell_amount, margin_confirmed_by, valid_until, language, status, message_id, created_by, sent_at)
     VALUES (app_current_tenant(), $1, 1, $2, 'USD', $3, $4, $5, $6, $7, $8, 'sent', $9, $6, $10) RETURNING id`,
    [rfqId, opt, cost, markup, sell, w.user, o.validUntil, o.language ?? 'en', msg, o.sentAt])).rows[0].id as string;
  await tx.query(`UPDATE rfq SET chosen_option_id = $2, stage = 'awaiting' WHERE id = $1`, [rfqId, opt]);
  return { quoteId: q, messageId: msg, optionId: opt, partnerId, partnerQuoteId: pq };
}
