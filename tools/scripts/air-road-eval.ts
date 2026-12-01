// Reads the SYNTHETIC air and road enquiries (fixtures/air-road/set.json, English and Arabic) with the rules alone and with the model, and scores each against the expected fields.
//   LLM_MODE=record pnpm air-road:eval     asks the model (Haiku) and records each answer to fixtures/air-road-cassettes (needs ANTHROPIC_API_KEY; costs cents; MARSA_USAGE_LOG for the usage)
//   pnpm air-road:eval                     replays the recordings (no model, no key)
//   UPDATE_BASELINE=1 pnpm air-road:eval   writes fixtures/air-road/baseline.json (what apps/api/test/air-road-enquiry.unit.test.ts holds the replay to)
import fs from 'node:fs';
import path from 'node:path';
import { airRoadReaderFromEnv, fileSink, setUsageSink } from '@marsa/platform';
import { parseCsv, PortIndex, readEnquiry, type JsonReader, type MailText } from '@marsa/module-workflow';
import { loadEnv } from '../../packages/db/src/env.ts';
import { scoreEnquiry, type Expect } from '../../apps/api/test/air-road-score.ts';

loadEnv();
setUsageSink(fileSink);
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..', '..');
interface Row { id: string; lang: 'en' | 'ar'; subject: string; body: string; expect: Expect }
const set = JSON.parse(fs.readFileSync(path.join(root, 'fixtures/air-road/set.json'), 'utf8')) as Row[];
const ports = new PortIndex(parseCsv(fs.readFileSync(path.join(root, 'packages/kernel/src/reference-data/unlocode.csv'), 'utf8')).slice(1).map(([code, country, , name]) => ({ code: code!, country: country!, name: name! })));
const reader = airRoadReaderFromEnv() as (JsonReader & { usage?: { calls: number; input_tokens: number; output_tokens: number }; misses?: number }) | null;
const today = new Date('2026-11-12T00:00:00Z');
const mail = (r: Row): MailText => ({ messageId: `<${r.id}@x>`, from: 'buyer@argus.example', fromName: 'Buyer', to: ['sales@gulf.example'], cc: [], subject: r.subject, body: r.body, date: today, inReplyTo: [], references: [], attachmentNames: [] } as unknown as MailText);

const tally = { rules: { hit: 0, total: 0, en: [0, 0], ar: [0, 0] }, model: { hit: 0, total: 0, en: [0, 0], ar: [0, 0] } };
for (const r of set) {
  for (const [name, rd] of [['rules', null], ['model', reader]] as const) {
    if (name === 'model' && !reader) continue;
    const e = await readEnquiry(mail(r), { reader: rd, ports, tenantCountry: 'QA', today });
    const s = scoreEnquiry(e, r.expect);
    const t = tally[name]; t.hit += s.hit; t.total += s.total; t[r.lang][0] += s.hit; t[r.lang][1] += s.total;
    if (s.missed.length) console.log(`${name.padEnd(5)} ${r.id}: missed ${s.missed.join(', ')}`);
  }
}
const pct = (h: number, t: number) => (t ? `${Math.round((h / t) * 100)}% (${h}/${t})` : 'n/a');
for (const n of ['rules', 'model'] as const) console.log(`${n}: ${pct(tally[n].hit, tally[n].total)}  English ${pct(...(tally[n].en as [number, number]))}  Arabic ${pct(...(tally[n].ar as [number, number]))}`);
if (reader?.usage) console.log(`model usage: ${reader.usage.calls} calls, ${reader.usage.input_tokens} in / ${reader.usage.output_tokens} out tokens; recordings missing: ${reader.misses ?? 0}`);
if (process.env.UPDATE_BASELINE === '1') {
  fs.writeFileSync(path.join(root, 'fixtures/air-road/baseline.json'), `${JSON.stringify({ cases: set.length, rules: { hit: tally.rules.hit, total: tally.rules.total }, model: { hit: tally.model.hit, total: tally.model.total } }, null, 2)}\n`);
  console.log('baseline written');
}
