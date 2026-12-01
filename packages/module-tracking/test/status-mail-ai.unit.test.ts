import { describe, expect, it } from 'vitest';
import { readStatusMail, validateModelAnswer, type StatusReader } from '../src/index.ts';

const NOW = new Date('2026-11-20T12:00:00Z');
const reader = (answer: unknown): StatusReader & { calls: number } => ({ id: 'fake', calls: 0, async readJson() { this.calls++; return answer; } });
const mail = (body: string, subject = 'Update') => ({ subject, body, date: new Date('2026-11-14T08:00:00Z') });

describe('the model answer is validated, never trusted', () => {
  const ok = { kind: 'discharged', date: '2026-11-12', container_no: 'MSKU1234565', bl_no: null, booking_no: null, cause: null };
  it('keeps a real fact', () => { expect(validateModelAnswer({ is_status: true, events: [ok] }, mail('box MSKU1234565 came off'), NOW).events).toHaveLength(1); });
  it('drops a number that is not in the mail (invented), and counts it as unreferenced', () => {
    const v = validateModelAnswer({ is_status: true, events: [{ ...ok, container_no: 'ZZZU9999990' }] }, mail('box MSKU1234565 came off'), NOW);
    expect(v.events).toHaveLength(0); expect(v.unreferenced).toBe(1);
  });
  it('drops a kind that is not ours, a date a week ahead, and malformed answers; falls back to the mail date when none is given', () => {
    expect(validateModelAnswer({ is_status: true, events: [{ ...ok, kind: 'teleported' }] }, mail('MSKU1234565'), NOW).events).toHaveLength(0);
    expect(validateModelAnswer({ is_status: true, events: [{ ...ok, date: '2026-12-25' }] }, mail('MSKU1234565'), NOW).events).toHaveLength(0);
    expect(validateModelAnswer('nonsense', mail('MSKU1234565'), NOW)).toMatchObject({ isStatus: false, events: [] });
    expect(validateModelAnswer(null, mail('MSKU1234565'), NOW).events).toEqual([]);
    expect(validateModelAnswer({ is_status: true, events: [{ ...ok, date: null }] }, mail('MSKU1234565'), NOW).events[0]!.occurredAt.toISOString().slice(0, 10)).toBe('2026-11-14');
  });
  it('a number matches however it is spaced or hyphenated', () => {
    expect(validateModelAnswer({ is_status: true, events: [{ ...ok, container_no: 'MSKU 123456-5' }] }, mail('box msku1234565'), NOW).events).toHaveLength(1);
  });
});

describe('rules first, then the model', () => {
  it('rules find it: the model is not asked', async () => {
    const r = reader({ is_status: false, events: [] });
    const out = await readStatusMail(r, mail('Container MSKU1234565 was discharged on 12 Nov 2026.'), NOW);
    expect(out.via).toBe('rules'); expect(r.calls).toBe(0);
  });
  it('rules find nothing: the model is asked and its grounded fact is used', async () => {
    const r = reader({ is_status: true, events: [{ kind: 'arrived', date: '2026-11-14', container_no: 'MSKU1234565', bl_no: null, booking_no: null, cause: null }] });
    const out = await readStatusMail(r, mail('Our vessel docked this morning, box MSKU1234565 is on the quay.'), NOW);
    expect(out.via).toBe('model'); expect(r.calls).toBe(1);
  });
  it('a newsletter is not even sent to the model', async () => {
    const r = reader({ is_status: false, events: [] });
    expect(await readStatusMail(r, mail('Our November newsletter with new services and an invitation.', 'Newsletter'), NOW)).toMatchObject({ via: 'none', noReference: false });
    expect(r.calls).toBe(0);
  });
  it('a status with no reference goes to a person: with a model that says so, with one that finds only an invented number, and with no model at all', async () => {
    const m = mail('Your shipment was discharged yesterday.');
    expect(await readStatusMail(null, m, NOW)).toMatchObject({ noReference: true });
    expect(await readStatusMail(reader({ is_status: true, events: [] }), m, NOW)).toMatchObject({ noReference: true });
    expect(await readStatusMail(reader({ is_status: true, events: [{ kind: 'discharged', date: null, container_no: 'ZZZU1111110', bl_no: null, booking_no: null, cause: null }] }), m, NOW)).toMatchObject({ noReference: true });
  });
  it('a model that fails (null) on a mail with a status phrase still routes it to a person, never drops it', async () => {
    expect(await readStatusMail(reader(null), mail('The vessel left port this morning.'), NOW)).toMatchObject({ noReference: true });
  });
  it('a model that fails on a mail with no phrase and no status gives nothing', async () => {
    expect(await readStatusMail(reader(null), mail('Please see invoice INV-2291 attached for booking services.'), NOW)).toMatchObject({ noReference: false });
  });
});
