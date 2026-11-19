import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { ROUTE, extractFacts, sortMail, summaryOf, INTENTS } from '../src/inbox/index.ts';

const TODAY = new Date('2026-11-12T00:00:00Z');
const set = JSON.parse(fs.readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../fixtures/mail/sorting/set.json'), 'utf8')) as Array<{ id: string; subject: string; body: string }>;
const mail = (id: string) => { const m = set.find((x) => x.id === id)!; return `${m.subject}\n${m.body}`; };

describe('facts from a mail body', () => {
  it('a pre-alert: container, vessel, voyage, sailing and arrival', () => {
    const f = extractFacts(mail('pa1'), TODAY);
    expect(f).toMatchObject({ containers: ['MSKU1234565'], vessel: 'MSC AURORA', voyage: 'FA441W', etd: '2026-12-12', eta: '2026-12-29' });
  });
  it('a booking confirmation: booking number and vessel', () => {
    const f = extractFacts(mail('bc2'), TODAY);
    expect(f.bookings).toContain('BKG-SYN-77');
    expect(f.vessel).toBe('FEEDER ONE');
    expect(f.voyage).toBe('FD101');
  });
  it('explicit voyage and dates in the usual shapes', () => {
    const f = extractFacts('Vessel: MAERSK KOWLOON, Voyage 441W. ETD 11/10/2026, ETA 17 Oct 2026.', TODAY);
    expect(f).toMatchObject({ vessel: 'MAERSK KOWLOON', voyage: '441W', etd: '2026-10-11', eta: '2026-10-17' });
  });
  it('a mail with no such facts gives none, and never a guess', () => {
    const f = extractFacts('Hello, please call me about the rates. Thanks.', TODAY);
    expect(f).toEqual({ containers: [], bls: [], bookings: [], jobRefs: [], vessel: null, voyage: null, etd: null, eta: null });
  });
  it('words after "vessel" that are not a name are not a vessel', () => {
    expect(extractFacts('The vessel will sail on Friday.', TODAY).vessel).toBeNull();
  });
});

describe('summary and routing', () => {
  it('a pre-alert reads at a glance', () => {
    const f = extractFacts(mail('pa1'), TODAY);
    expect(summaryOf('pre_alert', f, 'x')).toBe('Pre-alert: MSKU1234565, on MSC AURORA FA441W, sails 12 Dec, ETA 29 Dec');
  });
  it('with no facts the subject is the summary, and it is never longer than 200 characters', () => {
    const f = extractFacts('', TODAY);
    expect(summaryOf('rate_request', f, 'Rates please')).toBe('Rate request: Rates please');
    expect(summaryOf('rate_request', f, 'x'.repeat(500)).length).toBeLessThanOrEqual(200);
  });
  it('every kind has a route (or none, on purpose)', () => {
    for (const i of INTENTS) expect(i in ROUTE, i).toBe(true);
    expect(ROUTE.pre_alert).toBe('operations');
    expect(ROUTE.rate_request).toBe('sales');
    expect(ROUTE.complaint).toBe('manager');
    expect(ROUTE.not_shipment).toBeNull();
  });
  it('the whole synthetic set: every mail of a kind that carries facts yields some', () => {
    for (const m of set.filter((x) => /^pa[1-3]$/.test(x.id))) {
      const t = `${m.subject}\n${m.body}`;
      expect(sortMail({ from: 'a@b.co', subject: m.subject, body: m.body }).intent).toBe('pre_alert');
      const f = extractFacts(t, TODAY);
      expect(f.containers.length + f.bls.length + f.bookings.length + (f.vessel ? 1 : 0) + (f.eta ? 1 : 0), m.id).toBeGreaterThan(0);
    }
  });
});
