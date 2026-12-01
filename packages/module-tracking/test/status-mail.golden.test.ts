import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { CassetteJsonReader, STATUS_CASSETTE_DIR } from '@marsa/platform';
import { parseStatusMail, readStatusMail, type PortEventInput } from '../src/index.ts';

/** Replays the recorded Haiku answers on the 29 SYNTHETIC status mails (EN and AR). No model call. Floors, not goals: a regression in the rules, the validation or the prompt fails it. */
interface Fact { kind: string; date: string; container_no: string | null; bl_no: string | null; booking_no: string | null }
interface Row { id: string; lang: string; subject: string; body: string; date: string; is_status: boolean; has_reference: boolean; expected: Fact[] }
const set = JSON.parse(fs.readFileSync(path.resolve(import.meta.dirname, '../../../fixtures/mail/status/set.json'), 'utf8')) as Row[];
const norm = (s: string | null | undefined) => (s ?? '').toUpperCase().replace(/[\s-]/g, '');
const same = (e: PortEventInput, f: Fact) => e.kind === f.kind && e.occurredAt.toISOString().slice(0, 10) === f.date && ((e.containerNo && norm(e.containerNo) === norm(f.container_no)) || (e.blNo && norm(e.blNo) === norm(f.bl_no)) || (e.bookingNo && norm(e.bookingNo) === norm(f.booking_no)));
const reader = new CassetteJsonReader(null, STATUS_CASSETTE_DIR, 'cassette', 'claude-haiku-5-5');
const NOW = new Date('2026-11-20T12:00:00Z');

describe('status mails: rules first, then the recorded model', async () => {
  const results = new Map<string, Awaited<ReturnType<typeof readStatusMail>>>();
  for (const m of set) results.set(m.id, await readStatusMail(reader, { subject: m.subject, body: m.body, date: new Date(m.date) }, NOW));
  const facts = set.filter((m) => m.expected.length);
  const total = facts.reduce((a, m) => a + m.expected.length, 0);

  it('every mail has a recording where the rules find nothing (none missing)', () => { expect(reader.misses).toBe(0); });
  it('the model step lifts the facts found from the rules alone (floor 38%) to at least 90% (19 of 21 today), in English (at least 80%) and in Arabic (at least 95%)', () => {
    const found = (rows: Row[], viaRules: boolean) => rows.reduce((a, m) => a + m.expected.filter((f) => (viaRules ? parseStatusMail({ subject: m.subject, body: m.body, date: new Date(m.date) }) : results.get(m.id)!.events).some((e) => same(e, f))).length, 0);
    expect(found(facts, true) / total).toBeGreaterThan(0.3);
    expect(found(facts, false) / total).toBeGreaterThanOrEqual(0.9);
    for (const [l, floor] of [['en', 0.8], ['ar', 0.95]] as const) { const rs = facts.filter((m) => m.lang === l); expect(found(rs, false) / rs.reduce((a, m) => a + m.expected.length, 0)).toBeGreaterThanOrEqual(floor); }
  });
  it('no wrong fact in the whole set, and never an invented number (every number is in the mail)', () => {
    let wrong = 0;
    for (const m of set) for (const e of results.get(m.id)!.events) {
      if (!m.expected.some((f) => same(e, f))) wrong++;
      const text = norm(`${m.subject} ${m.body}`);
      for (const n of [e.containerNo, e.blNo, e.bookingNo]) if (n) expect(text).toContain(norm(n));
    }
    expect(wrong).toBe(0);
  });
  it('a status mail with no usable reference is routed to a person, every one', () => {
    for (const m of set.filter((x) => x.is_status && !x.has_reference)) expect(results.get(m.id), m.id).toMatchObject({ via: 'none', noReference: true });
  });
  it('a mail that is not a status gives no event and nothing for the Inbox', () => {
    for (const m of set.filter((x) => !x.is_status)) { const r = results.get(m.id)!; expect(r.events, m.id).toHaveLength(0); expect(r.noReference, m.id).toBe(false); }
  });
});
