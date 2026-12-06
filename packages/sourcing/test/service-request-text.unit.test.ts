import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { cleanQuote, findForbidden, partnerFollowupMessage, partnerReminderMessage, partnerRequestMessage, toRequestInput, type RfqFacts } from '../src/service/index.ts';
import { CUSTOMER, CUSTOMER_STRINGS } from './service-kit.ts';

const DEADLINE = new Date('2026-11-14T08:00:00Z');
const ZONE = { zone: 'Asia/Qatar', label: 'Qatar' };

/** An RFQ row as a careless loader might hand it over: the shipment AND every distinctive fact about the customer and the requester. */
const FACTS = {
  reference: 'RFQ-2026-0042', goods: 'ceramic tiles', weight_kg: 24000, volume_cbm: 30, incoterm: 'FOB', ready_date: '2026-12-20', needed_by: '2027-01-15', transshipment_pref: 'via_hub',
  dangerous_goods: true, reefer: true, out_of_gauge: true, mode: 'FCL', equipment: { containerType: '40HC', count: 2 },
  origin_locode: 'CNSGH', origin_name: 'Shanghai', dest_locode: 'QAHMD', dest_name: 'Hamad', via_hub_locode: 'AEJEA', via_hub_name: 'Jebel Ali',
  customer_name: CUSTOMER.name, customer_name_read: CUSTOMER.name, contact_name: CUSTOMER.contact, customer_email: CUSTOMER.email, customer_ref: CUSTOMER.ref,
  requested_by_name: CUSTOMER.requester, requested_by_email: CUSTOMER.requesterEmail, margin_pct: 12.5, cost: 'USD 1,111',
} as unknown as RfqFacts;

describe('a partner never learns who the customer is', () => {
  for (const language of ['en', 'ar'] as const) {
    it(`the request in ${language}: none of the customer's, the requester's or our own money facts is in the subject or the body`, () => {
      const input = toRequestInput(FACTS);
      const m = partnerRequestMessage({ ...input, partner: { name: 'Han River Logistics' }, company: 'Gulf Forwarding Co', deadline: DEADLINE, zone: ZONE, language });
      const all = `${m.subject}\n${m.body}`;
      for (const s of [...CUSTOMER_STRINGS, '12.5', '1,111', 'margin']) expect(all.toLowerCase(), s).not.toContain(s.toLowerCase());
      // what it MUST carry: the shipment and our reference in the subject so a reply links back
      expect(m.subject).toContain('[RFQ-2026-0042]');
      for (const s of ['Shanghai', 'CNSGH', 'Hamad', 'QAHMD', 'ceramic tiles', 'FOB', '24,000 kg', '30 cbm', '2 x 40HC', 'Jebel Ali', 'AEJEA']) expect(all, s).toContain(s);
      expect(all).toContain('Gulf Forwarding Co');
      expect(all).toContain('Han River Logistics');
      expect(all).toContain('Qatar time');
      if (language === 'ar') expect(all).toMatch(/[؀-ۿ]{3,}/);
      else { expect(all).toContain('20 Dec 2026'); expect(all).toContain('15 Jan 2027'); expect(all).toMatch(/dangerous goods/); expect(all).toMatch(/temperature controlled/); expect(all).toMatch(/out of gauge/); }
    });
  }

  for (const language of ['en', 'ar'] as const) {
    it(`the TWO-LANE request in ${language}: both lanes are listed, the final destination is named, and nothing of the customer or our money is in it`, () => {
      const input = toRequestInput(FACTS);
      const lane1 = { ...input.lane, destination: { name: 'Jebel Ali', locode: 'AEJEA' }, origin: { name: 'Shanghai', locode: 'CNSGH' } };
      const lane2 = { mode: 'FTL' as const, origin: { name: 'Jebel Ali', locode: 'AEJEA' }, destination: { name: 'Doha', locode: 'QADOH' }, equipment: { trucks: 1 } };
      const m = partnerRequestMessage({ ...input, lane: lane1, lanes: [lane1, lane2], finalDestination: { name: 'Doha', locode: 'QADOH' }, partner: { name: 'Han River Logistics' }, company: 'Gulf Forwarding Co', deadline: DEADLINE, zone: ZONE, language });
      const all = `${m.subject}\n${m.body}`;
      for (const s of [...CUSTOMER_STRINGS, '12.5', '1,111', 'margin']) expect(all.toLowerCase(), s).not.toContain(s.toLowerCase());
      expect(m.subject).toContain('[RFQ-2026-0042]');
      for (const s of ['Shanghai', 'CNSGH', 'Jebel Ali', 'AEJEA', 'Doha', 'QADOH', '2 x 40HC', 'ceramic tiles']) expect(all, s).toContain(s);
      if (language === 'en') {
        expect(m.body).toContain('Lane 1: Shanghai (CNSGH) to Jebel Ali (AEJEA) by sea, 2 x 40HC');
        expect(m.body).toContain('Lane 2: Jebel Ali (AEJEA) to Doha (QADOH) by road, 1 truck');
        expect(m.body).toMatch(/a rate per lane, or a through rate for both lanes \(say which\)/);
        expect(m.body).toMatch(/covers delivery to Doha \(QADOH\)/);
      } else {
        expect(m.body).toContain('المسار 1: من Shanghai (CNSGH) إلى Jebel Ali (AEJEA) بحراً');
        expect(m.body).toContain('المسار 2: من Jebel Ali (AEJEA) إلى Doha (QADOH) براً');
        expect(m.body).toMatch(/سعراً لكل مسار، أو سعراً شاملاً واحداً/);
        expect(m.body).toMatch(/التسليم حتى Doha/);
      }
      // one-lane requests are unchanged: no lane numbering
      const one = partnerRequestMessage({ ...input, partner: { name: 'X' }, company: 'C', deadline: DEADLINE, zone: ZONE, language });
      expect(one.body).not.toMatch(/Lane 1|المسار 1/);
    });
  }

  it('the reminder and the follow-up never name the customer either', () => {
    const input = toRequestInput(FACTS);
    for (const language of ['en', 'ar'] as const) {
      const r = partnerReminderMessage({ reference: input.reference, lane: input.lane, partner: { name: 'Han River' }, company: 'Gulf Forwarding Co', requestedOn: DEADLINE, step: 2, language, requestSubject: '[RFQ-2026-0042] Rate request' });
      const f = partnerFollowupMessage({ reference: input.reference, lane: input.lane, partner: { name: 'Han River' }, company: 'Gulf Forwarding Co', language, asks: ['validity', 'routing', 'coverage'], requestSubject: null });
      for (const m of [r, f]) for (const s of CUSTOMER_STRINGS) expect(`${m.subject}\n${m.body}`.toLowerCase()).not.toContain(s.toLowerCase());
      expect(r.body).toContain('RFQ-2026-0042');
    }
  });

  it('toRequestInput takes only the shipment: nothing else on the row survives into the input', () => {
    const json = JSON.stringify(toRequestInput(FACTS));
    for (const s of CUSTOMER_STRINGS) expect(json).not.toContain(s);
    expect(Object.keys(toRequestInput(FACTS)).sort()).toEqual(['cargo', 'lane', 'reference']);
  });

  it('every mode writes its own equipment and its own question', () => {
    const base = toRequestInput(FACTS);
    const mk = (mode: 'FCL' | 'LCL' | 'AIR' | 'FTL' | 'LTL', equipment: Record<string, unknown>) => partnerRequestMessage({ ...base, lane: { ...base.lane, mode, equipment }, partner: { name: 'P' }, company: 'C', deadline: DEADLINE, zone: ZONE, language: 'en' });
    expect(mk('FCL', { container_type: '40HC', count: 2 }).body).toMatch(/Equipment: 2 x 40HC[\s\S]*per container/);
    expect(mk('LCL', { cbm: 7.5, kg: 3000 }).body).toMatch(/Equipment: 7.5 cbm, 3,000 kg[\s\S]*per cbm/);
    expect(mk('AIR', { pieces: 6, chargeable_kg: 480 }).body).toMatch(/6 pieces, chargeable weight 480 kg[\s\S]*per kg/);
    expect(mk('FTL', { trucks: 2, truck_type: 'tautliner' }).body).toMatch(/2 x tautliner[\s\S]*per truck/);
    expect(mk('LTL', { pallets: 4, kg: 1800 }).body).toMatch(/4 pallets, 1,800 kg[\s\S]*per pallet/);
  });

  it('the guard on a person\'s edit finds the customer, the contact, the email, the reference, the requester and our margin', () => {
    const f = { names: [CUSTOMER.name, CUSTOMER.contact, CUSTOMER.requester], emails: [CUSTOMER.email, CUSTOMER.requesterEmail], refs: [CUSTOMER.ref] };
    expect(findForbidden(['Please quote for Zebrafinch Trading Company.'], f)).toMatch(/names the customer/);
    expect(findForbidden(['attn quillon pemberton'], f)).toMatch(/names the customer/);
    expect(findForbidden(['cc quillon.pemberton@zebrafinch-trading.example'], f)).toMatch(/email address/);
    expect(findForbidden(['their PO is ZF-PO-77241'], f)).toMatch(/reference/);
    expect(findForbidden(['our margin is 12%'], f)).toMatch(/margin/);
    expect(findForbidden(['Please add the ZEBRAFINCH-TRADING-COMPANY'], f)).toMatch(/names the customer/);
    expect(findForbidden(['Please quote 2 x 40HC Shanghai to Hamad, keep it tight.'], f)).toBeNull();
  });
});

describe('structural rules of the module', () => {
  const src = path.resolve(import.meta.dirname, '../src');
  const read = (rel: string) => fs.readFileSync(path.join(src, rel), 'utf8');
  const walk = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : /\.ts$/.test(e.name) ? [path.join(d, e.name)] : []));

  it('the module that builds the partner request imports nothing that reads a customer row, and reads no row at all', () => {
    const text = read('service/request-text.ts');
    const imports = [...text.matchAll(/(?:import|export)[^'";]*?from\s+['"]([^'"]+)['"]/g)].map((m) => m[1]);
    expect(imports).toEqual(['../contracts.ts', '@spot/kernel/arabic-count', '@spot/kernel/cargo']);   // a type, and the two PURE kernel files (Arabic counts; the cargo facts as lines, which imports nothing at all): no database, no other kernel code, no other service
    expect(fs.readFileSync(path.resolve(import.meta.dirname, '../../kernel/src/cargo.ts'), 'utf8')).not.toMatch(/^\s*(?:import|export)[^;]*from\s/m);
    expect(text).not.toMatch(/\btx\b|\.query\(|FROM\s+customer|JOIN\s+customer|customer_contact/i);
    expect(read('contracts.ts')).not.toMatch(/\.query\(|FROM\s+customer/i);
  });

  it('the shared RFQ loader selects no customer column and joins no customer table', () => {
    const text = read('service/context.ts');
    expect(text).not.toMatch(/customer_|JOIN\s+customer|FROM\s+customer|requested_by|forwarded_by/i);
  });

  it('nothing in the sourcing package calls .sendRaw( or any other way to put mail on the wire, and no draft is inserted as sent', () => {
    for (const f of walk(src)) {
      const t = fs.readFileSync(f, 'utf8');
      expect(/\.sendRaw\(|\.sendMail\(|nodemailer|@spot\/mail\/send|createTransport\(/.test(t), f).toBe(false);
      expect(/INSERT INTO rfq_message[^;]*'(sent|sending)'/s.test(t), f).toBe(false);
    }
  });
});

describe('a quote is checked the same way wherever it comes from', () => {
  const ok = { currency: 'usd', unit_amount: 1850, unit: 'per_container' as const };
  it('a person\'s entry is refused when it is wrong; the message says what to fix', () => {
    expect(cleanQuote(ok, false).currency).toBe('USD');
    expect(() => cleanQuote({ ...ok, currency: 'US' }, false)).toThrow(/three-letter/);
    expect(() => cleanQuote({ ...ok, unit_amount: 0 }, false)).toThrow(/above zero/);
    expect(() => cleanQuote({ ...ok, unit_amount: Number.NaN }, false)).toThrow(/above zero/);
    expect(() => cleanQuote({ ...ok, unit: 'per_bag' as never }, false)).toThrow(/unit must be/);
    expect(() => cleanQuote({ ...ok, valid_until: '31/12/2026' }, false)).toThrow(/YYYY-MM-DD/);
    expect(() => cleanQuote({ ...ok, etd: '2026-02-30' }, false)).toThrow(/YYYY-MM-DD/);
    expect(() => cleanQuote({ ...ok, transit_days: 0 }, false)).toThrow(/transit/);
  });
  it('a quote READ from a mail loses an unusable date with a warning instead of failing', () => {
    const q = cleanQuote({ ...ok, valid_until: 'next week', transit_days: -3, coverage: { from: 'port', to: 'warehouse' as never, covers_to: null, text: null } }, true);
    expect(q.valid_until).toBeNull();
    expect(q.transit_days).toBeNull();
    expect(q.warnings.join(' ')).toMatch(/validity date.*left out/);
    expect(q.coverage).toEqual({ from: 'port', to: null, covers_to: null, text: null });
  });
});
