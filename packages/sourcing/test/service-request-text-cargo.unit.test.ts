import { describe, expect, it } from 'vitest';
import { partnerRequestMessage, toRequestInput, type RfqFacts } from '../src/service/index.ts';
import { CUSTOMER, CUSTOMER_STRINGS } from './service-kit.ts';

// DECISION 49: the cargo facts the customer stated go into the partner request draft as plain lines made by the TEMPLATE (never a model, never the customer's own sentence).
const DEADLINE = new Date('2026-11-14T08:00:00Z');
const ZONE = { zone: 'Asia/Qatar', label: 'Qatar' };
const BASE = { reference: 'RFQ-2026-0042', goods: 'machines', weight_kg: 24000, incoterm: 'FOB', mode: 'FCL', equipment: { containerType: '40HC', count: 1 }, origin_locode: 'CNSGH', origin_name: 'Shanghai', dest_locode: 'QAHMD', dest_name: 'Hamad' };
const FACTS = {
  piece_size: { value: { length: 13.2, width: 2.4, height: 2.5 }, unit: 'm', evidence: `${CUSTOMER.name} wrote: the piece is 13.2 x 2.4 x 2.5 m.`, how: 'read_by_rules' },
  piece_weight: { value: 3200, unit: 'kg', evidence: 'It weighs 3,200 kg each.', how: 'read_by_rules' },
  stackable: { value: false, unit: null, evidence: 'Not stackable.', how: 'read_by_rules' },
  dangerous_goods: { value: { un: ['1950'], classes: ['2.1'] }, unit: null, evidence: 'UN 1950.', how: 'read_by_rules' },
  temperature: { value: { min: 2, max: 8, mode: 'range' }, unit: 'C', evidence: 'Keep at 2 to 8 C.', how: 'read_by_rules' },
};
const request = (cargo_facts: unknown, language: 'en' | 'ar' = 'en') => partnerRequestMessage({ ...toRequestInput({ ...BASE, cargo_facts } as unknown as RfqFacts), partner: { name: 'Han River Logistics' }, company: 'Gulf Forwarding Co', deadline: DEADLINE, zone: ZONE, language });

describe('the stated cargo facts in the partner request', () => {
  it('each stated fact is one plain line with its figure and unit', () => {
    const m = request(FACTS);
    for (const line of ['Piece size: 13.2 x 2.4 x 2.5 m', 'Piece weight: 3200 kg', 'Stackable: no', 'Dangerous goods: UN 1950, class 2.1', 'Temperature: 2 to 8°C']) expect(m.body, line).toContain(line);
  });
  it('the same lines are in the Arabic request, and no sentence of the customer is copied into either', () => {
    const ar = request(FACTS, 'ar');
    expect(ar.body).toContain('13.2 x 2.4 x 2.5 m');
    expect(ar.body).toContain('UN 1950');
    for (const m of [request(FACTS), ar]) {
      expect(`${m.subject}\n${m.body}`).not.toContain('wrote:');
      for (const s of CUSTOMER_STRINGS) expect(`${m.subject}\n${m.body}`.toLowerCase()).not.toContain(s.toLowerCase());
    }
  });
  it('no lines when the customer stated nothing (the request is exactly what it was)', () => {
    const none = request({});
    expect(none.body).not.toMatch(/Piece size|Piece weight|Stackable|Temperature:/);
    expect(request(undefined).body).toBe(none.body);
    expect(request(null).body).toBe(none.body);
    // a fact that was not stated stays out while another is in
    const only = request({ stackable: FACTS.stackable });
    expect(only.body).toContain('Stackable: no');
    expect(only.body).not.toMatch(/Piece size|Piece weight|Dangerous goods: UN|Temperature:/);
  });
  it('a stored value that is not a fact (a wrong shape) is ignored, never printed', () => {
    const m = request({ piece_size: { value: 'big', unit: 'furlongs' }, junk: 'SECRET' });
    expect(m.body).not.toMatch(/Piece size|SECRET/);
  });
});
