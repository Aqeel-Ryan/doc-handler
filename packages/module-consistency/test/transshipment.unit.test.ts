import { describe, expect, it } from 'vitest';
import { CATALOGUE } from '@marsa/kernel';
import { evaluateV2 } from '../src/extract-v2/checks.ts';
import * as model from '../src/extract-v2/model.ts';
import { arrival, arrivalWrong, bill, booking, snapshotOf, type DocStub } from './v2/synthetic.ts';

/**
 * Transshipment, the document side (scenarios 1, 4, 6, 9 of docs/plans/TRANSSHIPMENT.md): the B/L, the booking confirmation and the arrival notice read together.
 * The vessel checks are extraction v2. A scenario that does not hold yet is `it.fails` (never skipped); it becomes a plain `it` when the fix is in.
 */
const findings = (stubs: DocStub[]) => evaluateV2(snapshotOf(stubs)).outcomes.filter((o) => o.status === 'finding').map((o) => (o as { candidate: { ruleId: string; severity: string; title: string; detail: string } }).candidate);
const legFindings = (stubs: DocStub[]) => findings(stubs).filter((f) => f.ruleId.startsWith('V2.leg'));
const leg = (sequence: number, vessel: string, voyage: string, from: string, to: string, extra: Record<string, string> = {}) => ({ sequence: String(sequence), vessel, voyage, load_port: from, discharge_port: to, ...extra });

const mother = leg(1, 'MSC AURORA', 'FA612E', 'SHANGHAI', 'JEBEL ALI', { imo: '9234567' });
const feeder = leg(2, 'X-PRESS FEED', 'V77', 'JEBEL ALI', 'HAMAD PORT');
const bookingS1: DocStub = { ...booking, name: 'BKG-S1', scalars: { ...booking.scalars, 'routing.vessel': 'MSC AURORA', 'routing.voyage': 'FA612E', 'routing.pol': 'SHANGHAI' }, groups: { 'routing.legs': [mother, feeder] } };
const blS1: DocStub = { ...bill, name: 'HBL-S1', scalars: { ...bill.scalars, 'routing.vessel': 'MSC AURORA', 'routing.voyage': 'FA612E', 'routing.pol': 'SHANGHAI', 'routing.pod': 'HAMAD PORT' } };
const anS1: DocStub = { ...arrival, name: 'AN-S1', scalars: { ...arrival.scalars, 'routing.vessel': 'X-PRESS FEED', 'routing.voyage': 'V77', 'routing.pod': 'HAMAD PORT' } };

describe('1. Shanghai → Jebel Ali (mother) → Hamad (feeder): the B/L names the mother vessel, the arrival notice the feeder', () => {
  it('is not a discrepancy: each document is compared with the leg it describes', () => {
    expect(legFindings([bookingS1, blS1, anS1])).toEqual([]);
  });
  it('a vessel that is on no leg of the journey is still flagged, and blocks', () => {
    const f = legFindings([bookingS1, blS1, arrivalWrong]);
    expect(f.map((x) => x.ruleId)).toContain('V2.leg.arrival');
    expect(f.find((x) => x.ruleId === 'V2.leg.arrival')!.severity).toBe('blocking');
  });
  it('the catalogue has the fields a transshipment B/L and booking print: port(s) of transshipment, pre-carriage, a "via" line', () => {
    for (const p of ['routing.port_of_transshipment', 'routing.pre_carriage', 'routing.via']) {
      expect(CATALOGUE.final_bill_of_lading.optional, p).toContain(p);
    }
    expect(CATALOGUE.booking_confirmation.optional).toContain('routing.port_of_transshipment');
  });
  it('a port of transshipment that is the same as the port of discharge is raised: one of the two is wrong', () => {
    const bl = { ...blS1, name: 'HBL-S1B', scalars: { ...blS1.scalars, 'routing.port_of_transshipment': 'HAMAD PORT' } };
    expect(findings([bookingS1, bl]).map((f) => f.ruleId)).toContain('V2.leg.hub');
    const ok = { ...blS1, name: 'HBL-S1C', scalars: { ...blS1.scalars, 'routing.port_of_transshipment': 'JEBEL ALI' } };
    expect(findings([bookingS1, ok]).map((f) => f.ruleId)).not.toContain('V2.leg.hub');
  });
});

describe('4. double transshipment: Rotterdam → Algeciras → Jebel Ali → Hamad', () => {
  const legs = [leg(1, 'MAERSK ALFA', 'A101', 'ROTTERDAM', 'ALGECIRAS'), leg(2, 'MAERSK BETA', 'B202', 'ALGECIRAS', 'JEBEL ALI'), leg(3, 'X-PRESS FEED', 'V77', 'JEBEL ALI', 'HAMAD PORT')];
  const bk: DocStub = { ...booking, name: 'BKG-S4', scalars: { ...booking.scalars, 'routing.pol': 'ROTTERDAM' }, groups: { 'routing.legs': legs } };
  const bl: DocStub = { ...bill, name: 'HBL-S4', scalars: { ...bill.scalars, 'routing.vessel': 'MAERSK ALFA', 'routing.voyage': 'A101', 'routing.pol': 'ROTTERDAM', 'routing.pod': 'HAMAD PORT' } };
  const an: DocStub = { ...arrival, name: 'AN-S4', scalars: { ...arrival.scalars, 'routing.vessel': 'X-PRESS FEED', 'routing.voyage': 'V77', 'routing.pod': 'HAMAD PORT' } };
  it('the first vessel on the B/L and the last on the arrival notice are both legs of the chain: no finding', () => {
    expect(legFindings([bk, bl, an])).toEqual([]);
  });
  it('the arrival notice naming a middle leg\'s vessel (not the one into the final port) is flagged', () => {
    const wrong = { ...an, name: 'AN-S4B', scalars: { ...an.scalars, 'routing.vessel': 'MAERSK BETA', 'routing.voyage': 'B202' } };
    expect(legFindings([bk, bl, wrong]).map((f) => f.ruleId)).toContain('V2.leg.arrival');
  });
});

describe('6. same vessel, new voyage number at the end of a rotation: not a transshipment', () => {
  const bk: DocStub = { ...booking, name: 'BKG-S6', scalars: { ...booking.scalars, 'routing.vessel': 'MSC AURORA', 'routing.voyage': 'FA441W' }, groups: { 'routing.legs': [leg(1, 'MSC AURORA', 'FA441W', 'BUSAN', 'HAMAD PORT', { imo: '9234567' })] } };
  const an: DocStub = { ...arrival, name: 'AN-S6', scalars: { ...arrival.scalars, 'routing.vessel': 'MSC AURORA', 'routing.voyage': 'FA442E', 'routing.pod': 'HAMAD PORT' } };
  it('is at most a non-blocking warning, never a blocking discrepancy', () => {
    const f = legFindings([bk, bill, an]).filter((x) => x.ruleId === 'V2.leg.arrival');
    expect(f.every((x) => x.severity !== 'blocking')).toBe(true);
    expect(f.length).toBeGreaterThan(0); // still shown: a person may want to know the voyage changed
  });
  it('a different vessel that matches no leg is still blocking', () => {
    expect(legFindings([bk, bill, arrivalWrong]).find((x) => x.ruleId === 'V2.leg.arrival')?.severity).toBe('blocking');
  });
});

describe('9. air: Incheon → Dubai → Doha, two flights on the AWB routing', () => {
  const rows = [
    ['routing.flights[0].sequence', '1'], ['routing.flights[0].flight_no', 'EK 323'], ['routing.flights[0].from_airport', 'ICN'], ['routing.flights[0].to_airport', 'DXB'], ['routing.flights[0].date', '2026-11-10'],
    ['routing.flights[1].sequence', '2'], ['routing.flights[1].flight_no', 'QR 1011'], ['routing.flights[1].from_airport', 'DXB'], ['routing.flights[1].to_airport', 'DOH'], ['routing.flights[1].date', '2026-11-10'],
  ].map(([path, raw], i) => ({ id: `f${i}`, path: path!, raw: raw!, norm: null as never }));
  it('the AWB routing becomes air legs, in order, the hub airport being the end of one and the start of the next', () => {
    const flightLegsOf = (model as Record<string, any>).flightLegsOf as (r: typeof rows) => Array<Record<string, unknown>>;
    expect(typeof flightLegsOf).toBe('function');
    expect(flightLegsOf(rows)).toMatchObject([
      { sequence: 1, mode: 'air', voyage: 'EK323', loadPort: 'ICN', dischargePort: 'DXB' },
      { sequence: 2, mode: 'air', voyage: 'QR1011', loadPort: 'DXB', dischargePort: 'DOH' },
    ]);
  });
});
