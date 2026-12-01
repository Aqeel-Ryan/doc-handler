import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { airRoadReaderFromEnv } from '@marsa/platform';
import { parseCsv, PortIndex, readEnquiry, type JsonReader, type MailText } from '@marsa/module-workflow';
import { scoreEnquiry, type Expect } from './air-road-score.ts';

/**
 * Golden gate for the emailed air and road enquiry (English and Arabic), on a SYNTHETIC set (fixtures/air-road/set.json, labels written by the authors with the mails): the rules alone
 * and the model's recorded answers (Haiku, replayed here: no model call) are each held to the committed baseline. The rules were tuned on this very set after its first run, so their
 * score is an upper bound for real mail, not an estimate of it. Refresh on purpose: LLM_MODE=record then UPDATE_BASELINE=1 pnpm air-road:eval.
 */
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
interface Row { id: string; lang: 'en' | 'ar'; subject: string; body: string; expect: Expect }
const set = JSON.parse(fs.readFileSync(path.join(root, 'fixtures/air-road/set.json'), 'utf8')) as Row[];
const baseline = JSON.parse(fs.readFileSync(path.join(root, 'fixtures/air-road/baseline.json'), 'utf8')) as { cases: number; rules: { hit: number; total: number }; model: { hit: number; total: number } };
const ports = new PortIndex(parseCsv(fs.readFileSync(path.join(root, 'packages/kernel/src/reference-data/unlocode.csv'), 'utf8')).slice(1).map(([code, country, , name]) => ({ code: code!, country: country!, name: name! })));
const today = new Date('2026-11-12T00:00:00Z');
const mail = (r: Row): MailText => ({ messageId: `<${r.id}@x>`, from: 'buyer@argus.example', fromName: 'Buyer', to: ['sales@gulf.example'], cc: [], subject: r.subject, body: r.body, date: today, inReplyTo: [], references: [], attachmentNames: [] } as unknown as MailText);
const reader = airRoadReaderFromEnv({ LLM_MODE: 'cassette' } as NodeJS.ProcessEnv) as JsonReader & { misses?: number };

async function run(rd: JsonReader | null) {
  let hit = 0, total = 0;
  const missed: string[] = [];
  for (const r of set) {
    const s = scoreEnquiry(await readEnquiry(mail(r), { reader: rd, ports, tenantCountry: 'QA', today }), r.expect);
    hit += s.hit; total += s.total; if (s.missed.length) missed.push(`${r.id}: ${s.missed.join(', ')}`);
  }
  return { hit, total, missed };
}

describe('emailed air and road enquiries', () => {
  it('the set is the one the baseline was made from, in both languages, air and road', () => {
    expect(set.length).toBe(baseline.cases);
    expect(set.filter((r) => r.lang === 'ar').length).toBeGreaterThanOrEqual(6);
    expect(new Set(set.map((r) => r.expect.mode))).toEqual(new Set(['AIR', 'FTL', 'LTL']));
  });
  it('the rules alone are no worse than the baseline', async () => {
    const r = await run(null);
    expect(r.total).toBe(baseline.rules.total);
    expect(r.hit, `missed: ${r.missed.join(' | ')}`).toBeGreaterThanOrEqual(baseline.rules.hit);
  });
  it('the recorded model answers are no worse than the baseline, and every mail has a recording', async () => {
    const r = await run(reader);
    expect(reader.misses).toBe(0);
    expect(r.total).toBe(baseline.model.total);
    expect(r.hit, `missed: ${r.missed.join(' | ')}`).toBeGreaterThanOrEqual(baseline.model.hit);
  });
});
