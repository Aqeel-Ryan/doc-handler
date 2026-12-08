// The product's name dictionary (decision 28; NAME-SHIELD.md 3.2, 3.3; reconcile N10): loaded from the company's own records inside withTenant, kept in memory only (no new
// table), rebuilt when the records change, and never mixed between companies. The gateway over it, with a fake client: the model is sent none of the names.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant } from '@spot/db';
import { appDb, closeDbs, makeCompany, makeRfq, makeUser, ownerDb } from '../../../tools/dev/testkit.ts';
import { createGateway, dbDictionarySource, loadDictionaryRecords, runWithUsage, setUsageSink, shieldText, type MessagesCreate } from '../src/index.ts';

let a: string, b: string;
beforeAll(async () => {
  // two places of the resolver's list (round 4.0), before any dictionary is built (the place list is loaded once per process)
  await ownerDb().query(`INSERT INTO ref_unlocode (code, country, name, functions, source) VALUES ('ZZQRH', 'ZZ', 'Qurayn Harbour', '1-------', 'test'), ('ZZQRI', 'ZZ', 'Qurayn Inland', '--3-----', 'test') ON CONFLICT DO NOTHING`);
  a = await makeCompany('Shield Freight Services');
  b = await makeCompany('Other Forwarders');
  await withTenant(appDb(), a, async (tx) => {
    const c = (await tx.query(`INSERT INTO customer (tenant_id, name, name_norm) VALUES (app_current_tenant(), 'Zamzam Foods LLC', 'zamzam foods') RETURNING id`)).rows[0].id as string;
    await tx.query(`INSERT INTO customer_contact (tenant_id, customer_id, name, email, phone) VALUES (app_current_tenant(), $1, 'Rashid Kareem', 'rashid@zamzam.test', '+974 5551 2345')`, [c]);
    await tx.query(`INSERT INTO freight_partner (tenant_id, name, name_norm, emails, contact_name) VALUES (app_current_tenant(), 'Blue Dune Logistics', 'blue dune logistics', ARRAY['rates@bluedune.test'], 'Layla Nour')`);
    await makeUser(tx, 'coordinator');
    await tx.query(`INSERT INTO company_domain (tenant_id, domain) VALUES (app_current_tenant(), 'shieldfreight.test')`);
    const rfq = await makeRfq(tx);
    await tx.query(`INSERT INTO rfq_party (tenant_id, rfq_id, role, name, source, created_by) VALUES (app_current_tenant(), $1, 'consignee', 'Qamar Ceramics', 'person', 'test')`, [rfq]);
  });
  await withTenant(appDb(), b, async (tx) => { await tx.query(`INSERT INTO customer (tenant_id, name, name_norm) VALUES (app_current_tenant(), 'Other Customer Trading', 'other customer')`); });
});
afterAll(async () => { setUsageSink(null); await closeDbs(); });

const MAIL = 'From: Rashid Kareem <rashid@zamzam.test>\nZamzam Foods LLC needs 2x40HC, consignee Qamar Ceramics, via Blue Dune Logistics (Layla Nour). Call +974 5551 2345. Our team at Shield Freight Services, ops@shieldfreight.test. Also Other Customer Trading.';

describe('the dictionary of one company', () => {
  it('holds its customers, contacts, partners, parties, staff, own name and domain, phones; never another company\'s', async () => {
    const src = dbDictionarySource(appDb());
    const s = shieldText(MAIL, await src.load(a));
    // the kind of each placeholder comes from the table the record is in (NAME-SHIELD.md 16)
    expect(s.text).toBe('From: CUSTOMER_PERSON_1 <CUSTOMER_EMAIL_1>\nCUSTOMER_1 needs 2x40HC, consignee OUTSIDE_1, via PARTNER_1 (PARTNER_PERSON_1). Call CUSTOMER_PHONE_1. Our team at OWN_COMPANY_1, COLLEAGUE_EMAIL_1. Also Other Customer Trading.');
  });
  it('round 4.0: a company named for the first time is hidden by its legal form, and never takes a place of the resolver\'s list (loaded once, shared)', async () => {
    const d = await dbDictionarySource(appDb()).load(a);
    expect(d.isPlace('qurayn harbour')).toBe(true);
    expect(d.isPlace('qurayn inland')).toBe(false);   // a place with no sea, airport or multimodal function
    expect(shieldText('Please quote Qurayn Harbour Rashidi Foods LLC, see www.rashidi-foods.test', d).text).toBe('Please quote Qurayn Harbour OUTSIDE_1, see OUTSIDE_DOMAIN_1');
    expect(shieldText('Shield Freight Services is ours: www.shieldfreight.test', d).text).toBe('OWN_COMPANY_1 is ours: COLLEAGUE_DOMAIN_1');
  });
  it('refuses with no company in context', async () => {
    await expect(dbDictionarySource(appDb()).load(null)).rejects.toMatchObject({ reason: 'no_tenant' });
  });
  it('sees a new record at the next check (no stored version row: a fingerprint of the records)', async () => {
    let t = 0;
    const src = dbDictionarySource(appDb(), { now: () => t, checkMs: 1000 });
    expect(shieldText('Sahar Pharma called', await src.load(a)).text).toBe('Sahar Pharma called');
    await withTenant(appDb(), a, (tx) => tx.query(`INSERT INTO customer (tenant_id, name, name_norm) VALUES (app_current_tenant(), 'Sahar Pharma', 'sahar pharma')`));
    expect(shieldText('Sahar Pharma called', await src.load(a)).text).toBe('Sahar Pharma called');   // within the check interval: the cached one
    t = 2000;
    expect(shieldText('Sahar Pharma called', await src.load(a)).text).toBe('CUSTOMER_1 called');
  });
  it('sees a renamed record at the next check, not after the 5-minute rebuild (customer and staff have no updated_at; a contact\'s updated_at moves too)', async () => {
    let t = 0;
    const src = dbDictionarySource(appDb(), { now: () => t, checkMs: 1000 });
    await withTenant(appDb(), a, (tx) => tx.query(`INSERT INTO customer (tenant_id, name, name_norm) VALUES (app_current_tenant(), 'Noor Textiles', 'noor textiles')`));
    expect(shieldText('Noor Textiles called', await src.load(a)).text).toBe('CUSTOMER_1 called');
    await withTenant(appDb(), a, (tx) => tx.query(`UPDATE customer SET name = 'Noor Fabrics', name_norm = 'noor fabrics' WHERE name = 'Noor Textiles'`));
    t = 2000;   // past the check interval, well within the 5-minute rebuild: only the fingerprint can see the rename (same count, same created_at)
    expect(shieldText('Noor Fabrics called', await src.load(a)).text).toBe('CUSTOMER_1 called');
    await withTenant(appDb(), a, (tx) => tx.query(`UPDATE customer_contact SET name = 'Rashid Al Kareem', updated_at = now() WHERE name = 'Rashid Kareem'`));
    t = 4000;
    expect(shieldText('Rashid Al Kareem wrote', await src.load(a)).text).toBe('CUSTOMER_PERSON_1 wrote');
    await withTenant(appDb(), a, (tx) => tx.query(`UPDATE customer_contact SET name = 'Rashid Kareem' WHERE name = 'Rashid Al Kareem'`));   // put back for the other tests
  });
  it('[N9, round 4.0 W3] the place list is kept a day by the INJECTED clock, not the wall clock', async () => {
    let t = 1_000;
    const keys = async () => (await withTenant(appDb(), a, (tx) => loadDictionaryRecords(tx, () => t))).placeKeys!;
    expect((await keys()).has('qurayn harbour')).toBe(true);   // (re)loaded at t: an earlier list kept by another clock is not taken as fresh
    await ownerDb().query(`INSERT INTO ref_unlocode (code, country, name, functions, source) VALUES ('ZZQRN', 'ZZ', 'Qurayn Newport', '1-------', 'test') ON CONFLICT DO NOTHING`);
    try {
      t += 23 * 60 * 60_000;
      expect((await keys()).has('qurayn newport')).toBe(false);   // within the day: the kept list
      t += 2 * 60 * 60_000;
      expect((await keys()).has('qurayn newport')).toBe(true);    // a day later by the injected clock: loaded again
    } finally {
      await ownerDb().query(`DELETE FROM ref_unlocode WHERE code = 'ZZQRN' AND source = 'test'`);
    }
  });
  it('through the gateway, inside runWithUsage, the model is sent none of the names', async () => {
    setUsageSink(() => {});
    const calls: unknown[] = [];
    const client: MessagesCreate = { beta: { messages: { create: async (p) => { calls.push(p); return { content: [{ type: 'text', text: '{"customer_name":"CUSTOMER_1"}' }], stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 } }; } } } };
    const r = createGateway({ mode: 'live', client, env: {} as never, dictionary: dbDictionarySource(appDb()) });
    expect(await runWithUsage({ tenantId: a }, () => r.readJson({ name: 'enquiry', instructions: 'Read.', schema: { type: 'object' }, text: MAIL }))).toEqual({ customer_name: 'Zamzam Foods LLC' });
    const body = JSON.stringify(calls[0]);
    for (const n of ['Zamzam', 'Rashid', 'zamzam.test', 'Qamar', 'Blue Dune', 'Layla', '5551', 'Shield Freight', 'shieldfreight']) expect(body, n).not.toContain(n);
  });
});
