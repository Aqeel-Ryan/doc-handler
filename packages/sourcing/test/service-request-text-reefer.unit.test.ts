import { describe, expect, it } from 'vitest';
import { partnerRequestMessage, reeferLines, toRequestInput, type RfqFacts } from '../src/service/index.ts';
import { CUSTOMER_STRINGS } from './service-kit.ts';

// DECISION 72 (round 6.4): a reefer's request states its equipment in words, its set temperature (the fact line), the optional lines only when given, and asks for each reefer charge as a line of its own.
const DEADLINE = new Date('2026-11-14T08:00:00Z');
const ZONE = { zone: 'Asia/Qatar', label: 'Qatar' };
const TEMP = { temperature: { value: { min: -18, max: -18, mode: 'controlled' }, unit: 'C', evidence: 'Keep at -18 C.', how: 'typed' } };
const BASE = { reference: 'RFQ-2026-0042', goods: 'frozen chicken', weight_kg: 18000, incoterm: 'FOB', mode: 'FCL', origin_locode: 'CNSGH', origin_name: 'Shanghai', dest_locode: 'QAHMD', dest_name: 'Hamad' };
const request = (equipment: Record<string, unknown>, language: 'en' | 'ar' = 'en', cargo_facts: unknown = TEMP) =>
  partnerRequestMessage({ ...toRequestInput({ ...BASE, equipment, cargo_facts } as unknown as RfqFacts), partner: { name: 'Han River Logistics' }, company: 'Gulf Forwarding Co', deadline: DEADLINE, zone: ZONE, language });

describe('the reefer in the partner request', () => {
  it('says reefer in words after the code, states the set temperature, and asks for each reefer charge on its own line', () => {
    const m = request({ containerType: '40RF', count: 1 });
    expect(m.body).toContain('Equipment: 1 x 40RF (reefer)');
    expect(m.body).toContain('Temperature: -18°C');
    expect(m.body).toContain('each reefer charge (generator set, plug-in power, monitoring) as a line of its own');
    expect(m.subject).toContain('1 x 40RF (reefer)');
    expect(m.body).not.toMatch(/Ventilation|Humidity|Power needed/);   // the optional ones are not asked for when not given
  });
  it('the optional lines appear only when the lane holds them: ventilation, humidity, power on the road leg', () => {
    const m = request({ containerType: '40RF', count: 1, ventilationCbmH: 25, humidityPct: 60, powerOnRoad: 'yes' });
    expect(m.body).toContain('Ventilation: 25 cbm per hour');
    expect(m.body).toContain('Humidity: 60%');
    expect(m.body).toContain('Power needed on the road leg: yes');
    expect(reeferLines({ containerType: '40RF', humidityPct: 60 }, 'en')).toEqual(['Humidity: 60%']);
  });
  it('the same lines are in Arabic', () => {
    const m = request({ containerType: '20RF', count: 2, ventilationCbmH: 25, humidityPct: 60, powerOnRoad: 'yes' }, 'ar');
    expect(m.body).toContain('حاوية مبرّدة');
    expect(m.body).toContain('التهوية: 25 متر مكعب في الساعة');
    expect(m.body).toContain('الرطوبة: 60٪');
    expect(m.body).toContain('الطاقة مطلوبة في المقطع البري: نعم');
    expect(m.body).toContain('رسوم الحاوية المبرّدة');
  });
  it('open top and flat rack say so; a dry box is exactly what it was (no reefer words, no extra ask)', () => {
    expect(request({ containerType: '40OT', count: 1 }, 'en', {}).body).toContain('1 x 40OT (open top)');
    expect(request({ containerType: '20FR', count: 1 }, 'en', {}).body).toContain('1 x 20FR (flat rack)');
    const dry = request({ containerType: '40HC', count: 1, ventilationCbmH: 25, humidityPct: 60, powerOnRoad: 'yes' }, 'en', {});
    expect(dry.body).toContain('Equipment: 1 x 40HC');
    expect(dry.body).not.toMatch(/reefer|Ventilation|Humidity|Power needed/i);
    expect(reeferLines({ containerType: '40HC', ventilationCbmH: 25 }, 'en')).toEqual([]);
  });
  it('nothing of the customer reaches the reefer lines', () => {
    const m = request({ containerType: '40RF', count: 1, ventilationCbmH: 25 });
    for (const s of CUSTOMER_STRINGS) expect(`${m.subject}\n${m.body}`.toLowerCase()).not.toContain(s.toLowerCase());
  });
});
