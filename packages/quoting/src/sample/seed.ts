import { createHash, randomUUID } from 'node:crypto';
import { withTenant, type Db } from '@spot/db';
import { isSampleCompany } from '@spot/kernel';
import type { ObjectStore } from '@spot/storage';
import { createRfq } from '@spot/intake/service';
import { chooseOption, runComparison } from '../service/compare.ts';
import { draftQuotation, type QuotationDeps } from '../quotation/service.ts';
import { recordSent } from '../send/prepare.ts';

/**
 * THE SAMPLE COMPANY'S MADE-UP DATA (round 7.5). One service, one transaction: made-up customers, partners and RFQs at six different steps, built by the product's own services wherever one exists
 * (createRfq, runComparison, chooseOption, draftQuotation, recordSent), so every figure on screen is computed by the same code as for a real company. Nothing here is a real company, person or address:
 * every name ends in "(sample)" or is plainly invented, every address ends in `.example`, and every partner price is made up. Nothing is sent: the two "sent" steps are recorded with the provider id
 * `sample:not-sent`. The sample mailbox and the links from these RFQs to the made-up mails are made when the prospect signs up (packages/access/src/sample.ts), because a mailbox belongs to a person.
 *
 * It REFUSES any company that is not a sample company (isSampleCompany), so it can never put made-up data into a real company by a slip. No fixed password exists anywhere in it: the one person it
 * makes, "Sample Coordinator", has no sign-in at all (no credential row), so nobody can ever sign in as them.
 */
export interface SampleSeedDeps {
  /** Where the quotation PDFs are kept (the product's sealed store). Without one, the two steps that need a PDF (a quotation to send, sent and waiting, won) are left out and said so in the result. */
  store: ObjectStore | null;
  /** Replaced in tests that have no Chromium. */
  render?: QuotationDeps['render'];
  now?: Date;
}
export interface SampleSeedResult { coordinatorId: string; rfqs: Array<{ key: string; step: SampleStep; id: string; reference: string }>; skipped: SampleStep[] }
export const SAMPLE_STEPS = ['new_request', 'partners_asked', 'prices_compared', 'quotation_to_send', 'sent_waiting', 'won'] as const;
export type SampleStep = (typeof SAMPLE_STEPS)[number];

const day = (d: Date, plus: number) => new Date(d.getTime() + plus * 86_400_000).toISOString().slice(0, 10);
const sha = (s: string) => createHash('sha256').update(s).digest('hex');

interface SampleCustomer { key: string; name: string; contact: string; email: string; goods: string }
const CUSTOMERS: Record<string, SampleCustomer> = {
  tiles: { key: 'tiles', name: 'Sample Tiles Trading (sample)', contact: 'Nadia Farouq', email: 'nadia@sample-tiles.example', goods: 'ceramic tiles (sample)' },
  foods: { key: 'foods', name: 'Sample Foods (sample)', contact: 'Karim Aziz', email: 'karim@sample-foods.example', goods: 'packed food items (sample)' },
  steel: { key: 'steel', name: 'Sample Steel Works (sample)', contact: 'Hadi Mansour', email: 'hadi@sample-steel.example', goods: 'steel fittings (sample)' },
  parts: { key: 'parts', name: 'Sample Auto Parts (sample)', contact: 'Rana Saleh', email: 'rana@sample-parts.example', goods: 'machine parts (sample)' },
  paper: { key: 'paper', name: 'Sample Paper Mill (sample)', contact: 'Tariq Younis', email: 'tariq@sample-paper.example', goods: 'paper reels (sample)' },
  furniture: { key: 'furniture', name: 'Sample Furniture (sample)', contact: 'Layla Haddad', email: 'layla@sample-furniture.example', goods: 'flat-pack furniture (sample)' },
};
interface SamplePartner { key: string; name: string; email: string; contact: string; country: string }
const PARTNERS: SamplePartner[] = [
  { key: 'seaway', name: 'Sample Seaway Lines (sample)', email: 'rates@sample-seaway.example', contact: 'Wei Rates', country: 'CN' },
  { key: 'gulfline', name: 'Sample Gulf Line (sample)', email: 'pricing@sample-gulfline.example', contact: 'Omar Lines', country: 'AE' },
  { key: 'harbor', name: 'Sample Harbor Carriers (sample)', email: 'quotes@sample-harbor.example', contact: 'Dina Quotes', country: 'SG' },
];

const dest = (amount: number, label = 'Terminal handling') => JSON.stringify([{ section: 'destination', label, currency: 'USD', amount, basis: 'flat', total: amount }]);

/** Makes the sample company's made-up data. Throws when the company is not a sample company. */
export async function seedSampleCompany(db: Db, tenantId: string, deps: SampleSeedDeps): Promise<SampleSeedResult> {
  const now = deps.now ?? new Date();
  return withTenant(db, tenantId, async (tx) => {
    if (!(await isSampleCompany(tx))) throw new Error('The sample data is only made for a sample company.');
    if ((await tx.query(`SELECT 1 FROM rfq LIMIT 1`)).rows[0]) throw new Error('The sample data is made once, into an empty company.');
    const skipped: SampleStep[] = [];
    const out: SampleSeedResult['rfqs'] = [];

    // the one made-up colleague: no credential row, so nobody can sign in as them; the quotations' markup is "confirmed by" them
    const coordinatorId = (await tx.query(
      `INSERT INTO app_user (tenant_id, email, email_verified_at, display_name, handle, role, created_by) VALUES (app_current_tenant(), $1, now(), 'Sample Coordinator (sample)', 'sample', 'coordinator', 'system:sample') RETURNING id`,
      [`sample.coordinator.${randomUUID().slice(0, 8)}@sample.example`])).rows[0].id as string;
    const actor = `user:${coordinatorId}`;

    const places = new Map<string, string>((await tx.query(`SELECT code, name FROM ref_unlocode WHERE code = ANY($1::text[])`, [['CNNGB', 'CNSHA', 'QAHMD', 'AEJEA']])).rows.map((r) => [r.code as string, r.name as string]));
    const loc = (code: string) => (places.has(code) ? code : null);   // a place the company's reference data does not hold is kept as text only

    const customerOf = async (c: SampleCustomer, confirmed = true) => {
      const id = (await tx.query(`INSERT INTO customer (tenant_id, name, name_norm, name_confirmed, name_source) VALUES (app_current_tenant(), $1, $2, $3, $4) RETURNING id`, [c.name, c.name.toLowerCase(), confirmed, confirmed ? null : 'domain'])).rows[0].id as string;
      const contact = (await tx.query(`INSERT INTO customer_contact (tenant_id, customer_id, name, email) VALUES (app_current_tenant(), $1, $2, $3) RETURNING id`, [id, c.contact, c.email])).rows[0].id as string;
      return { id, contact };
    };
    const partnerIds = new Map<string, string>();
    for (const p of PARTNERS) {
      const id = (await tx.query(
        `INSERT INTO freight_partner (tenant_id, name, name_norm, kind, country, emails, language, contact_name, created_by) VALUES (app_current_tenant(), $1, $2, 'shipping_line', $3, ARRAY[$4], 'en', $5, 'system:sample') RETURNING id`,
        [p.name, p.name.toLowerCase(), p.country, p.email, p.contact])).rows[0].id as string;
      await tx.query(`INSERT INTO partner_route (tenant_id, partner_id, mode, origin_country, destination_country) VALUES (app_current_tenant(), $1, 'FCL', $2, 'QA')`, [id, p.country]);
      partnerIds.set(p.key, id);
    }

    const newRfq = async (key: string, c: SampleCustomer, o: { confirmed?: boolean; origin: [string, string]; dest: [string, string]; equipment: Record<string, unknown>; nth: number }) => {
      const cu = await customerOf(c, o.confirmed ?? true);
      const r = await createRfq(tx, {
        source: 'inside_mail', actor: 'system:sample', customerId: cu.id, contactId: cu.contact, customerEmail: c.email, customerEmailSource: 'verified_sender', customerRef: `SAMPLE-${o.nth}`, goods: c.goods, incoterm: 'FOB', customerRole: 'buyer',
        lane: { mode: 'FCL', originText: o.origin[1], originLocode: loc(o.origin[0]), destText: o.dest[1], destLocode: loc(o.dest[0]), equipment: o.equipment },
        assignment: { assigneeId: null, how: null, note: 'Sample RFQ: open it to work on it' }, now,
      });
      const lane = (await tx.query(`SELECT id FROM rfq_lane WHERE rfq_id = $1`, [r.id])).rows[0].id as string;
      out.push({ key, step: 'new_request', id: r.id, reference: r.reference });
      return { ...r, lane, customer: cu, c };
    };
    const step = (key: string, s: SampleStep) => { const o = out.find((x) => x.key === key)!; o.step = s; };

    /** A partner's reply as it arrives (a pasted or mailed rate) and the price read from it. */
    const priced = async (rfqId: string, laneId: string, rows: Array<{ partner: string; total: number; days: number; charges: string; routing: 'direct' | 'via_hub'; valid: string; said: string }>) => {
      for (const q of rows) {
        const pid = partnerIds.get(q.partner)!;
        const reply = (await tx.query(
          `INSERT INTO partner_reply (tenant_id, rfq_id, partner_id, source, subject, body, outcome, read_by, received_at) VALUES (app_current_tenant(), $1, $2, 'pasted', 'Re: Rates request (sample)', $3, 'options', 'rules', $4) RETURNING id`,
          [rfqId, pid, q.said, new Date(now.getTime() - 20 * 3_600_000)])).rows[0].id as string;
        await tx.query(
          `INSERT INTO partner_quote (tenant_id, rfq_id, lane_id, partner_id, reply_id, currency, unit_amount, unit, total_amount, transit_days, valid_until, routing, coverage, charges, source)
           VALUES (app_current_tenant(), $1, $2, $3, $4, 'USD', $5, 'lump_sum', $5, $6, $7, $8, '{"from":"port","to":"port","covers_to":"Hamad","text":"to Hamad port"}', $9, 'read')`,
          [rfqId, laneId, pid, reply, q.total, q.days, q.valid, q.routing, q.charges]);
      }
      await tx.query(`UPDATE rfq SET stage = 'sourcing', sourcing_started_at = coalesce(sourcing_started_at, $2), updated_at = now() WHERE id = $1`, [rfqId, new Date(now.getTime() - 48 * 3_600_000)]);
    };
    const valid = day(now, 45);
    const shanghaiHamad: Array<Parameters<typeof priced>[2][number]> = [
      { partner: 'seaway', total: 2350, days: 24, charges: '[]', routing: 'direct', valid, said: 'Shanghai to Hamad, 1 x 40HC: USD 2,350 to the port, 24 days. Destination charges not included. (sample)' },
      { partner: 'gulfline', total: 2100, days: 22, charges: dest(380), routing: 'direct', valid, said: 'Shanghai to Hamad, 1 x 40HC: USD 2,100 plus terminal handling USD 380, 22 days. (sample)' },
      { partner: 'harbor', total: 2290, days: 27, charges: dest(300), routing: 'via_hub', valid, said: 'Shanghai to Hamad via hub, 1 x 40HC: USD 2,290 plus terminal handling USD 300, 27 days. (sample)' },
    ];

    // 1. a new request to check: the customer's name was made from the mail and is not confirmed yet
    await newRfq('new_request', CUSTOMERS.tiles!, { confirmed: false, origin: ['CNNGB', 'Ningbo'], dest: ['QAHMD', 'Hamad'], equipment: { containerType: '40HC', count: 2 }, nth: 1 });

    // 2. partners asked and waiting: two partner requests are out (recorded as sent, nothing left) and the deadline is ahead
    const asked = await newRfq('partners_asked', CUSTOMERS.foods!, { origin: ['AEJEA', 'Jebel Ali'], dest: ['QAHMD', 'Doha'], equipment: { containerType: '20GP', count: 1 }, nth: 2 });
    for (const pk of ['gulfline', 'harbor']) {
      const p = PARTNERS.find((x) => x.key === pk)!;
      const body = `Dear ${p.contact},\n\nPlease quote 1 x 20GP general cargo from Jebel Ali to Doha. (Sample request: nothing was sent.)\n\nSample Freight`;
      const m = (await tx.query(
        `INSERT INTO rfq_message (tenant_id, rfq_id, kind, status, recipient_basis, to_addrs, subject, body, language, partner_id, created_by) VALUES (app_current_tenant(), $1, 'partner_request', 'draft', 'partner', ARRAY[$2], $3, $4, 'en', $5, $6) RETURNING id`,
        [asked.id, p.email, `Rates request: Jebel Ali to Doha 20GP (sample)`, body, partnerIds.get(pk), actor])).rows[0].id as string;
      await recordSent(tx, { messageId: m, rfqId: asked.id, userId: coordinatorId, kind: 'partner_request', to: [p.email], hash: sha(body), providerMessageId: 'sample:not-sent', rfcMessageId: `<sample-${m}@sample.example>`, rfcMessageIdHash: sha(`sample-${m}`), now: new Date(now.getTime() - 6 * 3_600_000) });
    }
    await tx.query(`UPDATE rfq SET stage = 'sourcing', sourcing_started_at = $2, rfq_deadline = $3, updated_at = now() WHERE id = $1`, [asked.id, new Date(now.getTime() - 6 * 3_600_000), new Date(now.getTime() + 2 * 86_400_000)]);
    step('partners_asked', 'partners_asked');

    // 3. prices compared: three made-up prices read, the comparison built by the product's own code (one is incomplete, one goes via a hub)
    const compared = await newRfq('prices_compared', CUSTOMERS.steel!, { origin: ['CNSHA', 'Shanghai'], dest: ['QAHMD', 'Hamad'], equipment: { containerType: '40HC', count: 1 }, nth: 3 });
    await priced(compared.id, compared.lane, shanghaiHamad);
    await runComparison(tx, actor, compared.id, { now });
    step('prices_compared', 'prices_compared');

    // 4. a quotation to send, 5. sent and waiting for the customer, 6. won: each needs a PDF, so each needs the file store
    const withQuotation = async (key: string, c: SampleCustomer, nth: number, to: SampleStep) => {
      if (!deps.store) { skipped.push(to); return null; }
      const r = await newRfq(key, c, { origin: ['CNSHA', 'Shanghai'], dest: ['QAHMD', 'Hamad'], equipment: { containerType: '40HC', count: 1 }, nth });
      await priced(r.id, r.lane, shanghaiHamad);
      const run = await runComparison(tx, actor, r.id, { now });
      if (!run.suggested) throw new Error('The sample comparison suggested no option.');
      // choosing asks "does this rate cover delivery to the destination?": a person's answer. The made-up colleague answers it for the made-up partner, whose made-up words say "to Hamad port".
      await chooseOption(tx, actor, r.id, run.suggested, [], { now, coverage: { answer: 'yes' } });
      const q = await draftQuotation(tx, actor, r.id, { marginPct: 12, language: 'en', showRouting: false, validUntil: day(now, 14) }, { store: deps.store, render: deps.render, now });
      step(key, to);
      return { r, messageId: q.messageId };
    };
    await withQuotation('quotation_to_send', CUSTOMERS.parts!, 4, 'quotation_to_send');
    const sent = await withQuotation('sent_waiting', CUSTOMERS.paper!, 5, 'sent_waiting');
    const won = await withQuotation('won', CUSTOMERS.furniture!, 6, 'won');
    for (const x of [sent, won]) {
      if (!x) continue;
      const m = (await tx.query(`SELECT subject, body, to_addrs FROM rfq_message WHERE id = $1`, [x.messageId])).rows[0];
      await recordSent(tx, { messageId: x.messageId, rfqId: x.r.id, userId: coordinatorId, kind: 'quotation', to: m.to_addrs as string[], hash: sha(`${m.subject}\n${m.body}`), providerMessageId: 'sample:not-sent', rfcMessageId: `<sample-${x.messageId}@sample.example>`, rfcMessageIdHash: sha(`sample-${x.messageId}`), now: new Date(now.getTime() - 3 * 86_400_000) });
    }
    if (won) {
      // the customer accepted (the mail "sample-5" in the sample mailbox says so): the RFQ is closed as won, as the outcome records it
      await tx.query(`UPDATE customer_quote SET status = 'accepted' WHERE rfq_id = $1 AND status = 'sent'`, [won.r.id]);
      await tx.query(`UPDATE rfq SET status = 'won', stage = 'closed', closed_at = $2, won_at = $2, updated_at = now() WHERE id = $1`, [won.r.id, new Date(now.getTime() - 2 * 86_400_000)]);
      await tx.query(`INSERT INTO rfq_outcome (tenant_id, rfq_id, outcome, how, recorded_by) VALUES (app_current_tenant(), $1, 'won', 'hand', 'system:sample')`, [won.r.id]);
    }
    return { coordinatorId, rfqs: out, skipped };
  });
}
