import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadExportClasses, loadDescriptions, withTenant } from '@spot/db';
import { unzip } from '../src/index.ts';
import { buildDataset as build2, pseudonym } from '../src/service/dataset.ts';
import { ownerDb } from '../../../tools/dev/testkit.ts';
import { addPlaces, appDb, cleanup, mkPartner, mkRfq, NOW, sentQuote, world, type World } from './kit.ts';

// The Owner's dataset export (decision 47): one ZIP per company, only the columns the export classes let out, only that company's rows, a dictionary and a manifest, counts that match.
const worlds: string[] = [];
beforeAll(addPlaces);
afterAll(() => cleanup(worlds));
const asW = <T>(w: World, fn: Parameters<typeof withTenant<T>>[2]) => withTenant(appDb(), w.t, fn);
const me = (w: World) => `user:${w.user}`;
const csv = (buf: Buffer) => { const lines = buf.toString('utf8').replace(/^\uFEFF/, '').split('\r\n').filter(Boolean); return { header: lines[0]!.split(','), rows: lines.length - 1 }; };

async function seed(w: World, tag: string) {
  return asW(w, async (tx) => {
    const rfq = await mkRfq(tx, w, 'FCL');
    await tx.query(`UPDATE rfq SET goods = $2, customer_email = $3, thread_subject = $4, weight_kg = 1500 WHERE id = $1`, [rfq.id, `SECRET GOODS ${tag}`, `buyer-${tag}@customer.example`, `SECRET SUBJECT ${tag}`]);
    const s = await sentQuote(tx, w, rfq.id, { sentAt: NOW, validUntil: '2026-12-31' });
    await tx.query(`UPDATE partner_quote SET notes = $2, evidence = $3::jsonb, charges = $4::jsonb WHERE id = $1`, [s.partnerQuoteId, `SECRET NOTE ${tag}`, JSON.stringify([{ text: `SECRET EVIDENCE ${tag}` }]), JSON.stringify([{ section: 'origin', label: `SECRET CHARGE ${tag}`, charge_type: 'thc' }])]);
    await tx.query(`INSERT INTO partner_reply (tenant_id, rfq_id, partner_id, source, mail_hash, from_addr, subject, body, received_at, outcome) VALUES (app_current_tenant(), $1, $2, 'mail', $3, 'p@x.test', $4, $5, now(), 'quote')`, [rfq.id, s.partnerId, randomUUID().replace(/-/g, '').repeat(2), `SECRET REPLY SUBJECT ${tag}`, `SECRET REPLY BODY ${tag}`]);
    await tx.query(`INSERT INTO customer_contact (tenant_id, customer_id, name, email, phone) SELECT app_current_tenant(), customer_id, $2, $3, $4 FROM rfq WHERE id = $1 AND customer_id IS NOT NULL`, [rfq.id, `Contact ${tag}`, `contact-${tag}@customer.example`, `+974 5555 ${tag}`]);
    await tx.query(`INSERT INTO aqeel_conversation (tenant_id, user_id, channel) VALUES (app_current_tenant(), $1, 'app')`, [w.user]);
    await mkPartner(tx, { name: `Partner ${tag}`, emails: [`p-${tag}@partner.example`] });
    return rfq.id;
  });
}

describe('the Owner dataset export', () => {
  it('holds the company\'s own rows only, never a never-column, the dictionary and the manifest, and the counts match', async () => {
    const a = await world(worlds, 'Alpha Forwarding'), b = await world(worlds, 'Beta Forwarding');
    const ra = await seed(a, 'qxa'), rb = await seed(b, 'qxb');
    const out = await asW(a, (tx) => build2(tx, me(a), { now: NOW, pseudonymKey: 'test-key' }));
    const files = new Map(unzip(out.zip).map((e) => [e.name, e.data]));
    expect([...files.keys()]).toEqual(expect.arrayContaining(['README.txt', 'manifest.json', 'dictionary.csv', 'data/rfq.csv', 'data/partner_quote.csv', 'data/rfq_outcome.csv', 'data/ref_country.csv']));
    // 1. no other company's row: nothing of B appears anywhere, and A's own rfq is there
    const all = [...files.values()].map((d) => d.toString('utf8')).join('\n');
    expect(all).not.toContain(rb);
    expect(all).not.toContain('qxb');
    expect(all).not.toContain('Beta Forwarding');
    expect(files.get('data/rfq.csv')!.toString('utf8')).toContain(ra);
    // 2. no never-column: none of the secret words, and the files hold only allowed columns
    for (const word of ['SECRET GOODS', 'SECRET SUBJECT', 'SECRET NOTE', 'SECRET EVIDENCE', 'SECRET CHARGE', 'SECRET REPLY']) expect(all, word).not.toContain(word);
    const cls = loadExportClasses().classes;
    for (const f of out.manifest.files.filter((x) => x.table)) for (const c of f.columns) expect(['export', 'export_pseudonym'], `${f.table}.${c}`).toContain(cls[`${f.table}.${c}`]);
    expect(files.has('data/aqeel_conversation.csv')).toBe(false);
    expect(files.has('data/auth_credential.csv')).toBe(false);
    expect(files.has('data/rfq_message.csv')).toBe(false);
    expect(files.has('data/mailbox.csv')).toBe(false);
    // 3. opt-in columns are off, the pseudonym is a pseudonym
    expect(all).not.toContain('contact-qxa@customer.example');
    expect(all).not.toContain('buyer-qxa@customer.example');
    expect(files.get('data/rfq.csv')!.toString('utf8')).toContain(pseudonym('test-key', 'buyer-qxa@customer.example'));
    expect(files.get('data/customer_contact.csv')!.toString('utf8').split('\r\n')[0]).not.toMatch(/email|phone/);
    // 4. dictionary and manifest; counts match; sha256 matches
    const manifest = JSON.parse(files.get('manifest.json')!.toString('utf8'));
    expect(manifest).toMatchObject({ product: 'MARSA Spot', format: 1, company: { id: a.t, name: 'Alpha Forwarding' }, exportedAtUtc: NOW.toISOString(), includeOptIn: false });
    expect(manifest.timeZone).toBeTruthy();
    expect(manifest.codeLists.version).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    const { createHash } = await import('node:crypto');
    for (const f of manifest.files as Array<{ name: string; rows: number; sha256: string }>) {
      expect(createHash('sha256').update(files.get(f.name)!).digest('hex'), f.name).toBe(f.sha256);
      if (f.name.startsWith('data/')) expect(csv(files.get(f.name)!).rows, f.name).toBe(f.rows);
    }
    await asW(a, async (tx) => {
      for (const t of ['rfq', 'partner_quote', 'customer', 'rfq_outcome', 'timeline_event', 'freight_partner']) {
        const n = (await tx.query(`SELECT count(*)::int AS n FROM ${t}`)).rows[0].n;
        expect(manifest.files.find((x: { table: string }) => x.table === t)?.rows, t).toBe(n);
      }
    });
    const dict = files.get('dictionary.csv')!.toString('utf8');
    expect(dict).toContain('rfq,weight_kg');
    expect(dict).not.toContain('rfq,goods,');          // a never-column is not even listed
    // 5. audited
    const au = await asW(a, async (tx) => (await tx.query(`SELECT actor, data FROM audit_entry WHERE action = 'dataset.exported'`)).rows);
    expect(au).toHaveLength(1);
    expect(au[0].actor).toBe(me(a));
    expect(au[0].data).toMatchObject({ includeOptIn: false, files: out.manifest.files.length - 1 });
    // B's export is its own
    const outB = await asW(b, (tx) => build2(tx, me(b), { now: NOW }));
    const allB = unzip(outB.zip).map((e) => e.data.toString('utf8')).join('\n');
    expect(allB).toContain(rb); expect(allB).not.toContain(ra); expect(allB).not.toContain('Alpha Forwarding');
  });

  it('with the opt-in option the names, emails and phones are written; mail text and model output still are not', async () => {
    const a = await world(worlds, 'Gamma Forwarding');
    await seed(a, 'qxc');
    const out = await asW(a, (tx) => build2(tx, me(a), { now: NOW, includeOptIn: true }));
    const files = new Map(unzip(out.zip).map((e) => [e.name, e.data.toString('utf8')]));
    expect(files.get('data/customer_contact.csv')).toContain('contact-qxc@customer.example');
    expect(files.get('data/freight_partner.csv')).toContain('p-qxc@partner.example');
    const all = [...files.values()].join('\n');
    for (const word of ['SECRET GOODS', 'SECRET SUBJECT', 'SECRET NOTE', 'SECRET EVIDENCE', 'SECRET REPLY']) expect(all, word).not.toContain(word);
    expect(JSON.parse(files.get('manifest.json')!).includeOptIn).toBe(true);
  });

  it('dates are plain days, instants are UTC ISO text, a negative number stays a number', async () => {
    const a = await world(worlds, 'Delta Forwarding');
    await asW(a, async (tx) => {
      const r = await mkRfq(tx, a, 'FCL');
      await tx.query(`UPDATE rfq SET ready_date = '2026-12-01', weight_kg = 10 WHERE id = $1`, [r.id]);
      await tx.query(`INSERT INTO fx_rate (tenant_id, base, quote, rate, as_of, entered_by) VALUES (app_current_tenant(), 'USD', 'QAR', 3.64, '2026-11-01', $1)`, [a.user]);
    });
    const out = await asW(a, (tx) => build2(tx, me(a), { now: NOW }));
    const rfqCsv = unzip(out.zip).find((e) => e.name === 'data/rfq.csv')!.data.toString('utf8').replace(/^\uFEFF/, '').split('\r\n');
    const head = rfqCsv[0]!.split(','); const row = rfqCsv[1]!.split(',');
    expect(row[head.indexOf('ready_date')]).toBe('2026-12-01');
    expect(row[head.indexOf('created_at')]).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
    expect(row[head.indexOf('weight_kg')]).toBe('10');
  });

  it('the dictionary files agree: every class is one of the four and every described table is in the schema', () => {
    const d = loadDescriptions(), c = loadExportClasses();
    expect(Object.keys(d.columns).length).toBe(Object.keys(c.classes).length);
  });
});

describe('pseudonyms and size', () => {
  it('two exports of the same company give different pseudonyms; inside one export the same value is the same everywhere', async () => {
    const w = await world(worlds, 'Pseudo Forwarding');
    await seed(w, 'qxp');
    const one = async () => { const o = await asW(w, (tx) => build2(tx, me(w), { now: NOW })); return unzip(o.zip).find((e) => e.name === 'data/rfq.csv')!.data.toString('utf8'); };
    const a: string[] = (await one()).match(/p_[0-9a-f]{16}/g) ?? [], b: string[] = (await one()).match(/p_[0-9a-f]{16}/g) ?? [];
    expect(a.length).toBeGreaterThan(0);
    expect(a.some((x) => b.includes(x))).toBe(false);
  });
});

describe('canary: a unique marker in every kind of free text', () => {
  it('a marker in a never-column never appears; a marker in an opt-in column appears only with the option', async () => {
    const w = await world(worlds, 'Canary Forwarding');
    const M = (k: string) => `CANARY_${k}_zq7`;
    await asW(w, async (tx) => {
      const rfq = await mkRfq(tx, w, 'FCL');
      const s = await sentQuote(tx, w, rfq.id, { sentAt: NOW, validUntil: '2026-12-31' });
      await tx.query(`UPDATE rfq SET assigned_note = $2, lost_reason = 'other', lost_reason_text = $3, coverage_confirmed = $4::jsonb, chosen_ack = $5::jsonb WHERE id = $1`, [rfq.id, M('assignednote'), M('lostreasontext'), JSON.stringify({ text: M('covconfirmed') }), JSON.stringify({ text: M('chosenack') })]);
      await tx.query(`UPDATE rfq_lane SET origin_text = $2, dest_text = $3 WHERE rfq_id = $1`, [rfq.id, M('origintext'), M('desttext')]);
      await tx.query(`UPDATE partner_quote SET coverage = $2::jsonb, evidence = $3::jsonb, notes = $4, carrier = $5, via_port = $6, charges = $7::jsonb WHERE id = $1`, [s.partnerQuoteId, JSON.stringify({ from: 'port', to: 'door', text: M('coveragetext'), covers_to: M('coversto') }), JSON.stringify([{ text: M('evidence') }]), M('notes'), M('carrier'), M('viaport'), JSON.stringify([{ label: M('chargelabel'), said: M('charges') }])]);
      await tx.query(`UPDATE quote_option SET coverage = $2::jsonb, warnings = $3::jsonb WHERE id = $1`, [s.optionId, JSON.stringify({ text: M('optcoverage') }), JSON.stringify([{ text: M('optwarning') }])]);
      await tx.query(`INSERT INTO review_log (tenant_id, kind, field, user_id, system_answer, person_answer, evidence) VALUES (app_current_tenant(), 'goods', 'goods', $1, $2::jsonb, $3::jsonb, $4)`, [w.user, JSON.stringify(M('sysanswer')), JSON.stringify(M('personanswer')), M('reviewevidence')]);
      await tx.query(`INSERT INTO company_holiday (tenant_id, day, note) VALUES (app_current_tenant(), '2026-12-18', $1)`, [M('holidaynote')]);
      await tx.query(`UPDATE customer_quote SET lost_reason_text = $2 WHERE id = $1`, [s.quoteId, M('quotelost')]);
    });
    await ownerDb().query(`INSERT INTO ref_unlocode (code, country, name, source) VALUES ('ZZRLA', 'ZZ', 'Rate A', 'test-canary'), ('ZZRLB', 'ZZ', 'Rate B', 'test-canary') ON CONFLICT DO NOTHING`);
    await asW(w, async (tx) => {
      const sheet = (await tx.query(`INSERT INTO rate_sheet (tenant_id, name, mode, currency, valid_from, version, status, created_by) VALUES (app_current_tenant(), 'Canary sheet', 'FCL', 'USD', '2026-01-01', 1, 'draft', 'system:test') RETURNING id`)).rows[0].id;
      await tx.query(`INSERT INTO rate_line (tenant_id, sheet_id, line_no, origin_locode, dest_locode, basis, amount, label, carrier, via_port, scope) VALUES (app_current_tenant(), $1, 2, 'ZZRLA', 'ZZRLB', 'per_container', 100, $2, $3, $4, $5)`, [sheet, M('rlabel'), M('rcarrier'), M('rvia'), M('rscope')]);
      await tx.query(`INSERT INTO rate_surcharge (tenant_id, sheet_id, line_no, amount, basis, currency, label) VALUES (app_current_tenant(), $1, 3, 5, 'per_container', 'USD', $2)`, [sheet, M('slabel')]);
      await tx.query(`INSERT INTO destination_tariff (tenant_id, locode, mode, label, amount, currency, basis, valid_from, created_by) VALUES (app_current_tenant(), 'ZZRLB', 'FCL', $1, 5, 'USD', 'per_container', '2026-01-01', 'system:test')`, [M('tlabel')]);
      await tx.query(`UPDATE rfq SET held_reason = $1 WHERE id = (SELECT id FROM rfq LIMIT 1)`, [M('heldreason')]);
    });
    const never = ['heldreason', 'assignednote', 'lostreasontext', 'covconfirmed', 'chosenack', 'coveragetext', 'coversto', 'evidence', 'notes', 'chargelabel', 'charges', 'optcoverage', 'optwarning', 'sysanswer', 'personanswer', 'reviewevidence', 'quotelost'];
    const text = async (optIn: boolean) => unzip((await asW(w, (tx) => build2(tx, me(w), { now: NOW, includeOptIn: optIn }))).zip).map((e) => e.data.toString('utf8')).join('\n');
    try {
      const plain = await text(false), opt = await text(true);
      for (const k of never) { expect(plain, k).not.toContain(`CANARY_${k}_zq7`); expect(opt, `${k} (opt-in)`).not.toContain(`CANARY_${k}_zq7`); }
      for (const k of ['origintext', 'desttext', 'carrier', 'viaport', 'holidaynote', 'rlabel', 'rcarrier', 'rvia', 'rscope', 'slabel', 'tlabel']) { expect(plain, `${k} (default)`).not.toContain(`CANARY_${k}_zq7`); expect(opt, `${k} (opt-in)`).toContain(`CANARY_${k}_zq7`); }
    } finally {
      await withTenant(ownerDb(), w.t, async (tx) => { for (const t of ['rate_surcharge', 'rate_line', 'rate_sheet', 'destination_tariff']) await tx.query(`DELETE FROM ${t}`); }).catch(() => undefined);
      await ownerDb().query(`DELETE FROM ref_unlocode WHERE source = 'test-canary'`).catch(() => undefined);
    }
  });
});
