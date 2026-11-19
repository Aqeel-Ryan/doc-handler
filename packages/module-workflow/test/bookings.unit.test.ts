import { describe, expect, it } from 'vitest';
import { bookings } from '../src/index.ts';

const { nameKey, nameScore, parseParties, parseNumbers, missingFor, askMessage, fillTemplate, checkTarget, redact, payloadOf, payloadHash, domainOf } = bookings;

describe('client names', () => {
  it('legal-form noise does not matter: W.L.L., WLL, LLC, Ltd, B.V., ذ.م.م', () => {
    expect(nameKey('ARGUS Middle East W.L.L.')).toBe(nameKey('Argus Middle East WLL'));
    expect(nameKey('Gulf Home Trading L.L.C.')).toBe(nameKey('GULF HOME TRADING LLC'));
    expect(nameKey('Han River Logistics Co., Ltd.')).toBe('han river logistics');
    expect(nameKey('شركة الخليج للتجارة ذ.م.م')).toBe('الخليج');
    expect(nameKey('W.L.L.')).toBe('');
  });
  it('the same company scores high, a reordered or shortened name is forgiven, a different company is not matched', () => {
    expect(nameScore(nameKey('Argus Middle East WLL'), nameKey('Argus Middle East'))).toBeGreaterThanOrEqual(0.85);
    expect(nameScore(nameKey('Middle East Argus'), nameKey('Argus Middle East'))).toBeGreaterThanOrEqual(0.85);
    expect(nameScore(nameKey('Argus Middle East'), nameKey('Orion Marine Services'))).toBeLessThan(0.5);
  });
  it('Arabic spelling variants of the same letters are one name (alef forms, ta marbuta, diacritics)', () => {
    expect(nameKey('إبراهيم')).toBe(nameKey('ابراهيم'));
    expect(nameKey('مؤسسة الفرسان')).toBe(nameKey('الفرسان'));
  });
  it('a mail domain counts, a free-mail domain never does', () => {
    expect(domainOf('buyer@argus.example')).toBe('argus.example');
    expect(domainOf('someone@gmail.com')).toBeNull();
  });
});

describe('the parties and numbers a mail states', () => {
  it('reads shipper, consignee and notify from labelled lines; the address after the name is dropped', () => {
    const p = parseParties('Hi,\nShipper: Nova Gear Trading Co Ltd, Tel +82 2 123\nConsignee: Qatar Sample Imports WLL | P.O. Box 123\nNotify party: SAME AS CONSIGNEE\nThanks');
    expect(p).toEqual({ shipper: 'Nova Gear Trading Co Ltd', consignee: 'Qatar Sample Imports WLL', notify: null });
  });
  it('Arabic labels', () => {
    const p = parseParties('المرسل: شركة نوفا للتجارة\nالمرسل إليه: الدوحة للاستيراد ذ.م.م');
    expect(p.shipper).toBe('شركة نوفا للتجارة');
    expect(p.consignee).toBe('الدوحة للاستيراد ذ.م.م');
  });
  it('nothing is made up: no label, no party', () => {
    expect(parseParties('Please book 2x40HC from Busan to Hamad')).toEqual({ shipper: null, consignee: null, notify: null });
  });
  it('CR, tax and packages', () => {
    expect(parseNumbers('CR No: 12345-67\nVAT: QA987654321\n460 cartons on 12 pallets')).toEqual({ cr: '12345-67', tax: 'QA987654321', packages: 460 });
    expect(parseNumbers('nothing here')).toEqual({ cr: null, tax: null, packages: null });
  });
});

describe('what is missing, and whose answer it is', () => {
  const full = { client_id: 'c1', consignee_name: 'Qatar Sample Imports WLL', origin_port: 'Busan', origin_country: 'KR', destination_port: 'Hamad Port', destination_country: 'QA', mode: 'FCL' as const, commodity: 'auto parts', incoterm: 'FOB', container_type: '40HC', container_count: 2, volume_cbm: null, packages: 50, weight_kg: 18000, client_candidates: [] };
  it('a complete booking is ready', () => expect(missingFor(full)).toEqual([]));
  it('a person owes the client; the client owes the rest', () => {
    const m = missingFor({ ...full, client_id: null, consignee_name: null, incoterm: null });
    expect(m.map((x) => [x.field, x.who])).toEqual([['client_id', 'person'], ['consignee_name', 'client'], ['incoterm', 'client']]);
  });
  it('FCL needs containers; LCL needs the size of the load', () => {
    expect(missingFor({ ...full, container_count: null }).map((x) => x.field)).toEqual(['container_count']);
    expect(missingFor({ ...full, mode: 'LCL', container_type: null, container_count: null, packages: null, weight_kg: null }).map((x) => x.field)).toEqual(['volume_cbm']);
    expect(missingFor({ ...full, mode: 'LCL', container_type: null, container_count: null, volume_cbm: 8 })).toEqual([]);
  });
  it('the drafted email asks only for what the client owes, numbered, and never when the client owes nothing', () => {
    const m = missingFor({ ...full, client_id: null, consignee_name: null, incoterm: null });
    const msg = askMessage({ reference: 'BK-26-00001', origin_port: 'Busan', destination_port: 'Hamad Port' }, m, 'Noor Freight', 'Sir/Madam')!;
    expect(msg.subject).toBe('[BK-26-00001] Details needed for your booking');
    expect(msg.body).toContain('1. Who is the consignee');
    expect(msg.body).toContain('2. Which Incoterm');
    expect(msg.body).not.toContain('Is this a new client');
    expect(askMessage({ reference: 'x', origin_port: null, destination_port: null }, missingFor({ ...full, client_id: null }), 'Noor', 'Sir')).toBeNull();
  });
});

describe('pushing: the payload, the template, the target, the logs', () => {
  const b = { reference: 'BK-26-00001', client_name: 'Argus', shipper_name: 'Nova', consignee_name: 'Qatar <Imports> & Co', notify_name: null, direction: 'import', mode: 'FCL', origin_country: 'KR', origin_port: 'Busan', destination_country: 'QA', destination_port: 'Hamad Port', incoterm: 'FOB', commodity: 'parts', container_type: '40HC', container_count: 2, packages: 50, weight_kg: 18000, volume_cbm: null, ready_date: '2026-12-01' } as never;
  it('the hash changes with the content, so an approval is for exactly what was shown', () => {
    const p = payloadOf(b, []);
    expect(payloadHash(p)).toBe(payloadHash(payloadOf(b, [])));
    expect(payloadHash(p)).not.toBe(payloadHash({ ...p, weight_kg: 18001 }));
  });
  it('a CargoWise-style template is filled with escaped values; an unknown placeholder is refused', () => {
    const xml = fillTemplate('<Shipment><Ref>{{reference}}</Ref><Consignee>{{ consignee }}</Consignee><POD>{{destination_port}}</POD></Shipment>', payloadOf(b, []));
    expect(xml).toBe('<Shipment><Ref>BK-26-00001</Ref><Consignee>Qatar &lt;Imports&gt; &amp; Co</Consignee><POD>Hamad Port</POD></Shipment>');
    expect(() => fillTemplate('<A>{{secret_sauce}}</A>', payloadOf(b, []))).toThrow(/secret_sauce/);
  });
  it('an endpoint must be https on the internet', () => {
    expect(() => checkTarget('http://tms.example/api', {})).toThrow(/https/);
    expect(() => checkTarget('https://localhost/api', {})).toThrow(/https/);
    expect(() => checkTarget('https://10.0.0.5/api', {})).toThrow(/https/);
    expect(() => checkTarget('https://169.254.169.254/latest', {})).toThrow(/https/);
    expect(() => checkTarget(undefined, {})).toThrow(/No endpoint/);
    expect(checkTarget('https://tms.example/api', {}).hostname).toBe('tms.example');
    expect(checkTarget('http://localhost:9999/api', { TMS_ALLOW_PRIVATE: '1' }).port).toBe('9999');
  });
  it('logs hide secrets', () => {
    expect(redact('Authorization: Bearer abc123\nx-api-key: topsecret')).not.toMatch(/abc123|topsecret/);
  });
});
