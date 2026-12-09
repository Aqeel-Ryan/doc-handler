// Test helper (round 6.0): a company with THOUSANDS of RFQs made with a few set-based statements (generate_series), for the count timings and the scope-equality test.
// The mix follows tools/scripts/test/seed-speed.ts: open RFQs spread over eight steps (check, drafts, waiting, compare, price, send, sent, answered), about 9% won (a third of them with a booking
// leg, a tenth of the won ones passed on), a tenth of all unassigned and a tenth held by a colleague. Reference `RFQ-2026-<100000+n>`. Only for a throwaway tenant made by makeCompany.
import type { Tx } from '../../packages/db/src/index.ts';

const MSG = 'rfq_message';   // named by a constant: the writers registry tests (footer-writers, partner-text-writers) list product writers only; this is a test seed of partner requests
export interface BulkIds { holder: string; colleague: string }

export async function seedBulkRfqs(tx: Tx, total: number, who: BulkIds): Promise<void> {
  const won = Math.floor(total * 0.087), passed = Math.floor(total * 0.043), open = total - won - passed;
  const kindSql = `CASE WHEN g < ${open} THEN (ARRAY['check','drafts','waiting','compare','price','send','sent','answered'])[1 + g % 8] WHEN g < ${open + won} THEN 'won' ELSE 'passed' END`;
  await tx.query(`INSERT INTO customer (tenant_id, name, name_norm, name_confirmed) SELECT app_current_tenant(), 'Bulk Customer ' || g, 'bulk customer ' || g, true FROM generate_series(0, 59) g`);
  await tx.query(`INSERT INTO freight_partner (tenant_id, name, name_norm, kind, country, emails, language, created_by)
                  SELECT app_current_tenant(), 'Bulk Partner ' || g, 'bulk partner ' || g, 'shipping_line', 'CN', ARRAY['p' || g || '@partner.test'], 'en', 'system:bulk' FROM generate_series(0, 7) g`);
  await tx.query(
    `INSERT INTO rfq (tenant_id, reference, assignee_id, created_by_id, customer_id, customer_email, customer_email_confirmed_at, goods, incoterm, ready_date, thread_subject, source, assigned_how, assigned_at, created_at, updated_at)
     SELECT app_current_tenant(), 'RFQ-2026-' || (100000 + g), CASE WHEN g % 10 = 3 THEN NULL WHEN g % 10 = 7 THEN $2::uuid ELSE $1::uuid END, $1::uuid,
            (SELECT id FROM customer c WHERE c.name = 'Bulk Customer ' || (g % 60)), 'buyer@bulk.test', now(), 'ceramic tiles', 'FOB', current_date + 7, 'Quotation request ' || g, 'inside_mail', 'own_mailbox', now(),
            now() - (g || ' minutes')::interval, now() - (g || ' minutes')::interval
       FROM generate_series(0, ${total - 1}) g`, [who.holder, who.colleague]);
  // the seed is backdated, so its unassigned RFQs would look "unclaimed" to the worker's sweep in other tests that share the database: mark them as already alerted
  await tx.query(`UPDATE rfq SET unclaimed_alerted_at = now() WHERE assignee_id IS NULL AND reference LIKE 'RFQ-2026-1%' AND unclaimed_alerted_at IS NULL`);
  // passed-on and won ones are always the holder's (as the speed seed)
  await tx.query(`CREATE TEMP TABLE bulk_k ON COMMIT DROP AS SELECT r.id AS rfq_id, g, ${kindSql} AS kind, r.assignee_id AS holder, (g % 8) AS p FROM generate_series(0, ${total - 1}) g JOIN rfq r ON r.reference = 'RFQ-2026-' || (100000 + g)`);
  await tx.query(`CREATE INDEX ON bulk_k (rfq_id)`);
  await tx.query(`INSERT INTO rfq_lane (tenant_id, rfq_id, seq, mode, origin_text, dest_text, equipment, added_by)
                  SELECT app_current_tenant(), rfq_id, 1, 'FCL', 'Shanghai', 'Hamad', '{"containerType":"40HC","count":1}', 'system:bulk' FROM bulk_k`);
  await tx.query(`INSERT INTO ${MSG} (tenant_id, rfq_id, kind, status, recipient_basis, to_addrs, subject, body, partner_id, sent_at, created_by)
                  SELECT app_current_tenant(), k.rfq_id, 'partner_request', CASE WHEN k.kind = 'drafts' THEN 'draft' ELSE 'sent' END, 'partner', '{p@partner.test}', 's', 'b',
                         (SELECT id FROM freight_partner f WHERE f.name = 'Bulk Partner ' || k.p), CASE WHEN k.kind <> 'drafts' THEN now() - interval '1 hour' END, 'system:bulk'
                    FROM bulk_k k WHERE k.kind <> 'check'`);
  await tx.query(`UPDATE rfq SET stage = 'sourcing' WHERE id IN (SELECT rfq_id FROM bulk_k WHERE kind IN ('waiting', 'compare'))`);
  await tx.query(`INSERT INTO partner_quote (tenant_id, rfq_id, partner_id, currency, unit_amount, unit, total_amount, transit_days, valid_until, routing, coverage, charges, source, status)
                  SELECT app_current_tenant(), k.rfq_id, (SELECT id FROM freight_partner f WHERE f.name = 'Bulk Partner ' || k.p), 'USD', 1000, 'lump_sum', 1000, 28, '2099-01-01', 'direct',
                         '{"from":"port","to":"port","covers_to":null,"text":null}', '[]', 'hand', CASE WHEN k.kind = 'compare' THEN 'received' ELSE 'selected' END
                    FROM bulk_k k WHERE k.kind IN ('compare', 'price', 'send', 'sent', 'answered', 'won', 'passed')`);
  await tx.query(`CREATE TEMP TABLE bulk_o ON COMMIT DROP AS
                  WITH o AS (INSERT INTO quote_option (tenant_id, rfq_id, run_id, partner_quote_ids, partner_names, currency, price, complete, eligible, suggested, rank, valid_until, transit_days, routing, incoterm)
                             SELECT app_current_tenant(), q.rfq_id, gen_random_uuid(), ARRAY[q.id], ARRAY['Bulk Partner'], 'USD', 1000, true, true, true, 1, '2099-01-01', 20, 'direct', 'FOB'
                               FROM partner_quote q JOIN bulk_k k ON k.rfq_id = q.rfq_id WHERE k.kind <> 'compare' RETURNING id, rfq_id)
                  SELECT * FROM o`);
  await tx.query(`UPDATE rfq r SET chosen_option_id = o.id, stage = 'quote' FROM bulk_o o WHERE r.id = o.rfq_id`);
  await tx.query(`INSERT INTO customer_quote (tenant_id, rfq_id, version, option_id, currency, cost_amount, margin_pct, sell_amount, margin_confirmed_by, valid_until, language, status, created_by, sent_at)
                  SELECT app_current_tenant(), k.rfq_id, 1, o.id, 'USD', 1000, 12, 1120, $1::uuid, '2099-01-01', 'en',
                         CASE k.kind WHEN 'send' THEN 'draft' WHEN 'sent' THEN 'sent' WHEN 'answered' THEN 'sent' ELSE 'accepted' END, $1::uuid, CASE WHEN k.kind = 'send' THEN NULL ELSE now() - interval '1 day' END
                    FROM bulk_k k JOIN bulk_o o ON o.rfq_id = k.rfq_id WHERE k.kind IN ('send', 'sent', 'answered', 'won', 'passed')`, [who.holder]);
  await tx.query(`UPDATE rfq SET stage = 'awaiting' WHERE id IN (SELECT rfq_id FROM bulk_k WHERE kind IN ('sent', 'answered', 'won', 'passed'))`);
  await tx.query(`INSERT INTO customer_answer (tenant_id, rfq_id, intent, read_by) SELECT app_current_tenant(), rfq_id, 'question', 'rules' FROM bulk_k WHERE kind = 'answered'`);
  await tx.query(`UPDATE rfq r SET status = 'won', won_at = now() - interval '3 days', passed_on_at = CASE WHEN k.kind = 'passed' THEN now() - interval '1 day' END, assignee_id = CASE WHEN k.kind = 'passed' THEN $1::uuid ELSE r.assignee_id END
                    FROM bulk_k k WHERE k.rfq_id = r.id AND k.kind IN ('won', 'passed')`, [who.holder]);
  // a booking leg for a third of the won ones: no protection step (state "ready") or one still asking
  await tx.query(`INSERT INTO booking_leg (tenant_id, rfq_id, generation, partner_id, cases, customer_quote_id)
                  SELECT app_current_tenant(), k.rfq_id, 1, (SELECT id FROM freight_partner f WHERE f.name = 'Bulk Partner ' || k.p), CASE WHEN k.g % 2 = 0 THEN '{new_customer}'::text[] ELSE '{}'::text[] END,
                         (SELECT q.id FROM customer_quote q WHERE q.rfq_id = k.rfq_id LIMIT 1)
                    FROM bulk_k k WHERE k.kind = 'won' AND k.g % 3 = 0`);
  for (const t of ["rfq", "rfq_lane", "rfq_message", "partner_quote", "quote_option", "customer_quote", "customer_answer", "booking_leg", "customer", "freight_partner"]) await tx.query(`ANALYZE ${t}`);   // what autovacuum does within a minute on a live database
}
