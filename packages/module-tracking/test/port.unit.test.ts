import { describe, expect, it } from 'vitest';
import { dedupeKey, findDate, parsePortCsv, parseStatusMail, sandboxScript, setPortSettingsCheck } from '../src/index.ts';

const MAIL = (body: string, subject = 'Status update') => parseStatusMail({ subject, body, date: new Date('2026-11-13T08:00:00Z') });
const day = (e: { occurredAt: Date }) => e.occurredAt.toISOString().slice(0, 10);

describe('dates in a status sentence', () => {
  it('ISO, day first, written months, either order', () => {
    expect(findDate('on 2026-11-12', 2026)?.toISOString().slice(0, 10)).toBe('2026-11-12');
    expect(findDate('on 12/11/2026', 2026)?.toISOString().slice(0, 10)).toBe('2026-11-12'); // day first, as written in the Gulf
    expect(findDate('on 12 Nov 2026', 2026)?.toISOString().slice(0, 10)).toBe('2026-11-12');
    expect(findDate('on November 12th, 2026', 2026)?.toISOString().slice(0, 10)).toBe('2026-11-12');
    expect(findDate('on 12 Nov', 2026)?.toISOString().slice(0, 10)).toBe('2026-11-12');
    expect(findDate('no date here', 2026)).toBeNull();
    expect(findDate('on 45/13/2026', 2026)).toBeNull();
  });
});

describe('a carrier or terminal status mail', () => {
  it('read by rules: kind, container, date', () => {
    const e = MAIL('Dear customer, container MSKU1234565 was discharged from MSC AURORA on 12 Nov 2026 at Hamad Port.');
    expect(e).toEqual([expect.objectContaining({ kind: 'discharged', containerNo: 'MSKU1234565' })]);
    expect(day(e[0]!)).toBe('2026-11-12');
  });
  it('several facts in one mail, one event each; a hold with its reason', () => {
    const e = MAIL('Container MSKU1234565 has arrived at Hamad on 10/11/2026.\nCustoms hold placed on MSKU1234565 on 11/11/2026 due to documents under review.\nReleased by customs on 12/11/2026 (MSKU1234565).');
    expect(e.map((x) => [x.kind, day(x)])).toEqual([['arrived', '2026-11-10'], ['customs_held', '2026-11-11'], ['customs_released', '2026-11-12']]);
    expect(e[1]!.cause).toBe('documents under review');
  });
  it('the mail date stands in when the sentence has none; a booking or B/L number is enough to tie it', () => {
    const e = MAIL('Booking no 249871553: the vessel has sailed.', 'Sailing notice');
    expect(e).toEqual([expect.objectContaining({ kind: 'departed', bookingNo: '249871553', containerNo: null })]);
    expect(day(e[0]!)).toBe('2026-11-13');
  });
  it('with no container, B/L or booking number there is nothing to tie it to, so nothing is read', () => {
    expect(MAIL('Your cargo was discharged yesterday. Thank you.')).toEqual([]);
  });
  it('a mail that says nothing about status gives nothing', () => {
    expect(MAIL('Please send the packing list for container MSKU1234565.')).toEqual([]);
  });
  it('one container per event when a sentence names several', () => {
    const e = MAIL('Containers MSKU1234565 and TGHU3456780 were discharged on 12 Nov 2026.');
    expect(e.map((x) => x.containerNo).sort()).toEqual(['MSKU1234565', 'TGHU3456780']);
  });
  it('Arabic phrases', () => {
    const e = MAIL('تم التفريغ للحاوية MSKU1234565 بتاريخ 12/11/2026');
    expect(e).toEqual([expect.objectContaining({ kind: 'discharged', containerNo: 'MSKU1234565' })]);
  });
  it('the same fact has the same key whichever way it arrived', () => {
    const a = { kind: 'discharged' as const, occurredAt: new Date('2026-11-12T12:00:00Z'), containerNo: 'MSKU1234565' };
    expect(dedupeKey(a)).toBe(dedupeKey({ ...a, occurredAt: new Date('2026-11-12T03:00:00Z'), containerNo: 'MSKU 1234565', vessel: 'X' }));
    expect(dedupeKey(a)).not.toBe(dedupeKey({ ...a, kind: 'arrived' }));
  });
});

describe('a CSV a person uploads', () => {
  const grid = (rows: string[]) => rows.map((r) => r.split(','));
  it('reads events by header, with the words people use for the kinds', () => {
    const r = parsePortCsv(grid(['Event,Date,Container,B/L,Reason', 'Discharge,12/11/2026,MSKU1234565,,', 'Customs hold,2026-11-13,MSKU1234565,,documents', 'Released,14 Nov 2026,,HBL-9001,']));
    expect(r.problems).toEqual([]);
    expect(r.events.map((e) => [e.kind, day(e)])).toEqual([['discharged', '2026-11-12'], ['customs_held', '2026-11-13'], ['customs_released', '2026-11-14']]);
    expect(r.events[1]!.cause).toBe('documents');
    expect(r.events[2]!.blNo).toBe('HBL-9001');
  });
  it('says what is wrong with each bad row and keeps the good ones', () => {
    const r = parsePortCsv(grid(['Status,Date,Container', 'Teleported,12/11/2026,MSKU1234565', 'Discharge,someday,MSKU1234565', 'Discharge,12/11/2026,NOTACONTAINER', 'Discharge,12/11/2026,', 'Discharge,12/11/2026,MSKU1234565']));
    expect(r.events).toHaveLength(1);
    expect(r.problems.map((p) => p.line)).toEqual([2, 3, 4, 5]);
    expect(r.problems[0]!.message).toMatch(/not an event MARSA knows/);
    expect(r.problems[3]!.message).toMatch(/container, B\/L or booking/);
  });
  it('needs an event column and a date column', () => {
    expect(parsePortCsv([['Container', 'Note'], ['MSKU1234565', 'x']]).problems[0]!.message).toMatch(/Event.*Date/);
    expect(parsePortCsv([['Event']]).problems[0]!.message).toMatch(/header row and at least one/);
  });
});

describe('the sandbox and the settings', () => {
  it('plays a deterministic sequence', () => {
    const s = sandboxScript({ containerNo: 'MSKU1234565', start: new Date('2026-11-12T00:00:00Z') });
    expect(s.map((e) => [e.kind, day(e)])).toEqual([['discharged', '2026-11-12'], ['customs_held', '2026-11-13'], ['customs_released', '2026-11-14'], ['gate_out', '2026-11-15']]);
  });
  it('credentials are named, never stored', () => {
    expect(() => setPortSettingsCheck('pcs', { username_env: 'sk-live-1' })).toThrow(/NAME of an environment variable/);
    expect(() => setPortSettingsCheck('pcs', { password: 'x' })).toThrow(/Unknown setting/);
    expect(() => setPortSettingsCheck('pcs', { url: 'https://pcs.example', username_env: 'PCS_USER', password_env: 'PCS_PASS' })).not.toThrow();
  });
});

describe('a booking\'s stage from its newest milestone', async () => {
  const { bookingStageFromMilestone } = await import('../src/milestones.ts');
  it('a hub event or a discharge at an unrecognised port is in transit, never arrived', () => {
    for (const k of ['transshipment_discharged', 'transshipment_loaded', 'hub_departed', 'unrecognised_discharge']) expect(bookingStageFromMilestone(k)).toBe('in_transit');
    expect(['arrived', 'discharged', 'customs_released'].map(bookingStageFromMilestone)).toEqual(['arrived', 'arrived', 'arrived']);
    expect(bookingStageFromMilestone(null)).toBeNull();
  });
});
