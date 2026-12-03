// Shared by the service-*.db.test.ts files: a few real places, worlds (a company with a coordinator), RFQs for every mode, partners with routes, and tiny in-memory fakes of the
// object store, the malware scanner and the reply reader. Not a test file itself.
import { randomUUID } from 'node:crypto';
import { withTenant, type Tx } from '@spot/db';
import { createRfq, type NewLane } from '@spot/intake/service';
import type { Mode, ObjectStorePort, PartnerReplyRead, QuoteReaderContext, QuoteUnit, ReadPartnerReply, ReplyMail, ScannerPort, TotalFor } from '../src/contracts.ts';
import { addRoute, createPartner, type NewRoute } from '../src/service/index.ts';
import { appDb, closeDbs, makeCompany, ownerDb } from '../../../tools/dev/testkit.ts';

export { appDb, withTenant };
export const PLACES = [
  ['CNSGH', 'CN', 'Shanghai', '1-------'], ['CNNGB', 'CN', 'Ningbo', '1-------'], ['QAHMD', 'QA', 'BGN/PCGN1956 - HAMAD', '1-------'], ['QADOH', 'QA', 'Doha', '1--45---'],
  ['AEJEA', 'AE', 'Jebel Ali', '1-------'], ['DEFRA', 'DE', 'Frankfurt', '1--45---'], ['TRIST', 'TR', 'Istanbul', '1-3-----'], ['SGSIN', 'SG', 'Singapore', '1--45---'],
] as const;
const CODES = PLACES.map((p) => p[0]);

export async function addPlaces(): Promise<void> {
  for (const [code, c, name, fn] of PLACES) await ownerDb().query(`INSERT INTO ref_unlocode (code, country, name, functions, source) VALUES ($1,$2,$3,$4,'test') ON CONFLICT DO NOTHING`, [code, c, name, fn]);
}
/** Everything the tests made, in the order the foreign keys need, then the places, then the connections. Run in afterAll. */
export async function cleanup(worlds: string[]): Promise<void> {
  // Row-level security applies to everyone, the owner included, so each company's rows go through that company's own session. The lanes, routes and aliases
  // point at the shared test places; deleting a lane leaves the requests and quotes that named it with no lane (ON DELETE SET NULL).
  for (const t of worlds) {
    await withTenant(appDb(), t, async (tx) => { for (const table of ['partner_route', 'rfq_lane', 'company_port_alias']) await tx.query(`DELETE FROM ${table}`); }).catch((e) => console.error('CLEANUP', e.message));
  }
  await ownerDb().query(`DELETE FROM ref_unlocode WHERE source = 'test' AND code = ANY($1)`, [CODES]).catch((e) => console.error('CLEANUP places', e.message));
  await closeDbs();
}

export const NOW = new Date('2026-11-12T08:00:00Z');
export const H = 3_600_000;

export const LANES: Record<Mode, NewLane> = {
  FCL: { mode: 'FCL', originText: 'Shanghai', originLocode: 'CNSGH', destText: 'Hamad', destLocode: 'QAHMD', equipment: { containerType: '40HC', count: 2 } },
  LCL: { mode: 'LCL', originText: 'Shanghai', originLocode: 'CNSGH', destText: 'Hamad', destLocode: 'QAHMD', equipment: { cbm: 7.5, kg: 3000 } },
  AIR: { mode: 'AIR', originText: 'Frankfurt', originLocode: 'DEFRA', destText: 'Doha', destLocode: 'QADOH', equipment: { pieces: 6, chargeable_kg: 480 } },
  FTL: { mode: 'FTL', originText: 'Istanbul', originLocode: 'TRIST', destText: 'Doha', destLocode: 'QADOH', equipment: { trucks: 2, truckType: 'tautliner' } },
  LTL: { mode: 'LTL', originText: 'Jebel Ali', originLocode: 'AEJEA', destText: 'Doha', destLocode: 'QADOH', equipment: { pallets: 4, kg: 1800 } },
};

export interface World { t: string; user: string; tx?: never }
export async function world(worlds: string[], name = 'Gulf Forwarding Co'): Promise<World> {
  const t = await makeCompany(name);
  worlds.push(t);
  const user = await withTenant(appDb(), t, async (tx) => (await tx.query(
    `INSERT INTO app_user (tenant_id, email, display_name, role, handle) VALUES (app_current_tenant(), $1, 'Sara Coordinator', 'coordinator', 'sara') RETURNING id`, [`sara-${randomUUID().slice(0, 8)}@${randomUUID().slice(0, 6)}.test`])).rows[0].id as string);
  // Waits count in working hours; the tests that are not about the calendar work round the clock, so an hour is an hour. Calendar tests call workWeek().
  await withTenant(appDb(), t, (tx) => tx.query(`UPDATE company_setting SET working_days = '{0,1,2,3,4,5,6}', working_start = '00:00', working_end = '24:00'`));
  return { t, user };
}
/** The company's usual week: Sunday to Thursday, 08:00 to 17:00 in Qatar. */
export const workWeek = (tx: Tx) => tx.query(`UPDATE company_setting SET working_days = '{0,1,2,3,4}', working_start = '08:00', working_end = '17:00', timezone = 'Asia/Qatar'`);

/** Distinctive customer facts: if any of them reaches a partner, a test finds it. */
export const CUSTOMER = {
  name: 'Zebrafinch Trading Company', contact: 'Quillon Pemberton', email: 'quillon.pemberton@zebrafinch-trading.example', ref: 'ZF-PO-77241',
  requester: 'Marigold Vanterpool', requesterEmail: 'marigold.vanterpool@insideco.example',
};
export const CUSTOMER_STRINGS = [CUSTOMER.name, CUSTOMER.contact, CUSTOMER.email, CUSTOMER.ref, CUSTOMER.requester, CUSTOMER.requesterEmail, 'Zebrafinch', 'Pemberton', 'Vanterpool'];

export async function mkRfq(tx: Tx, w: World, mode: Mode, o: { lane?: Partial<NewLane>; withCustomer?: boolean; extra?: Record<string, unknown>; dg?: boolean } = {}): Promise<{ id: string; reference: string }> {
  let customerId: string | null = null, contactId: string | null = null;
  if (o.withCustomer !== false) {
    customerId = (await tx.query(`INSERT INTO customer (tenant_id, name, name_norm) VALUES (app_current_tenant(), $1, lower($1)) RETURNING id`, [CUSTOMER.name])).rows[0].id as string;
    contactId = (await tx.query(`INSERT INTO customer_contact (tenant_id, customer_id, name, email) VALUES (app_current_tenant(), $1, $2, $3) RETURNING id`, [customerId, CUSTOMER.contact, CUSTOMER.email])).rows[0].id as string;
  }
  return createRfq(tx, {
    source: 'form', actor: 'system:test', lane: { ...LANES[mode], ...o.lane }, assignment: { assigneeId: w.user, how: null, note: null }, now: NOW,
    customerId, contactId, customerEmail: CUSTOMER.email, customerNameRead: CUSTOMER.name, customerRef: CUSTOMER.ref, requestedByName: CUSTOMER.requester, requestedByEmail: CUSTOMER.requesterEmail,
    goods: 'ceramic tiles', weightKg: 24000, volumeCbm: 30, incoterm: 'FOB', readyDate: '2026-12-20', dangerousGoods: !!o.dg, ...o.extra,
  });
}

let pn = 0;
export async function mkPartner(tx: Tx, o: { name?: string; emails?: string[]; language?: 'en' | 'ar'; kind?: 'agent' | 'shipping_line' | 'airline' | 'haulier' | 'co_loader' | 'nvocc'; routes?: NewRoute[]; active?: boolean }): Promise<string> {
  pn += 1;
  const p = await createPartner(tx, 'user:test', { name: o.name ?? `Partner ${pn} ${randomUUID().slice(0, 4)}`, emails: o.emails ?? [`rates${pn}-${randomUUID().slice(0, 5)}@partner.example`], language: o.language ?? 'en', kind: o.kind ?? 'agent' });
  for (const r of o.routes ?? []) await addRoute(tx, 'user:test', p.id, r);
  if (o.active === false) await tx.query(`UPDATE freight_partner SET active = false WHERE id = $1`, [p.id]);
  return p.id;
}
export const route = (oc: string, dc: string, mode: Mode | null = null, olo: string | null = null, dlo: string | null = null): NewRoute => ({ mode, origin_country: oc, destination_country: dc, origin_locode: olo, destination_locode: dlo });

/** A person sent the request (Round 4 does this; the tests do it by hand). */
export async function markSent(tx: Tx, messageId: string, at: Date): Promise<void> {
  await tx.query(`UPDATE rfq_message SET status = 'sent', sent_at = $2 WHERE id = $1`, [messageId, at]);
}

// ── fakes ──
export class FakeStore implements ObjectStorePort {
  objects = new Map<string, { bytes: Uint8Array; type: string }>();
  async put(key: string, bytes: Uint8Array, contentType: string) { this.objects.set(key, { bytes, type: contentType }); return { versionId: null }; }
  async get(key: string) { const o = this.objects.get(key); if (!o) throw new Error(`no object ${key}`); return o.bytes; }
}
/** Flags a file as infected when its bytes contain the text EICAR. */
export const fakeScanner: ScannerPort = {
  id: 'fake',
  async scan(bytes) { return Buffer.from(bytes).toString('latin1').includes('EICAR') ? { clean: false, result: 'clean', signature: 'Test.EICAR' } : { clean: true, result: 'clean' }; },
};
export const bytes = (s: string | number): Uint8Array => (typeof s === 'number' ? new Uint8Array(s).fill(65) : new TextEncoder().encode(s));

export function quoteRead(over: Record<string, unknown> = {}): PartnerReplyRead {
  return {
    kind: 'quote', currency: 'USD', unit_amount: 1850, unit: 'per_container' as QuoteUnit, transit_days: 28, etd: '2026-12-22', valid_until: '2026-12-31', carrier: 'MSC', notes: null,
    routing: 'via_hub', via_port: 'Jebel Ali', coverage: { from: 'port', to: 'door', covers_to: 'Doha warehouse', text: 'port to door' }, charges: [], charge_notes: [], warnings: [], confidence: 'likely', read_by: 'rules', evidence: { price: 'USD 1850 per 40HC, 28 days.' }, ...over,
  } as PartnerReplyRead;
}
export const readerReturning = (read: PartnerReplyRead | (() => PartnerReplyRead)): ReadPartnerReply & { calls: Array<{ subject: string; body: string; attachments?: string; lane: { mode: Mode }; incoterm: string | null; cargo?: { weightKg: number | null; volumeCbm: number | null }; volumetricDivisor?: number }> } => {
  const calls: Array<{ subject: string; body: string; attachments?: string; lane: { mode: Mode }; incoterm: string | null; cargo?: { weightKg: number | null; volumeCbm: number | null }; volumetricDivisor?: number }> = [];
  const fn = (async (mail: ReplyMail, ctx: QuoteReaderContext) => { calls.push({ subject: mail.subject, body: mail.body, attachments: mail.attachments, lane: ctx.lane, incoterm: ctx.incoterm, cargo: ctx.cargo, volumetricDivisor: ctx.volumetricDivisor }); return { read: typeof read === 'function' ? read() : read, usedModel: false, modelFailed: false, notes: [] }; }) as unknown as ReadPartnerReply & { calls: typeof calls };
  fn.calls = calls;
  return fn;
};
export const totalFor: TotalFor = (unit, amount, lane, cargo) => {
  const eq = lane.equipment as Record<string, number | undefined>;
  switch (unit) {
    case 'per_container': return eq.count ? amount * eq.count : null;
    case 'per_cbm': return (cargo.volumeCbm ?? eq.cbm) ? amount * (cargo.volumeCbm ?? eq.cbm!) : null;
    case 'per_kg': return (eq.chargeable_kg ?? cargo.weightKg) ? amount * (eq.chargeable_kg ?? cargo.weightKg!) : null;
    case 'per_truck': return eq.trucks ? amount * eq.trucks : null;
    case 'per_pallet': return eq.pallets ? amount * eq.pallets : null;
    case 'lump_sum': return amount;
  }
};
