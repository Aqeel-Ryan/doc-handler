// Runs Build with Alex's reading of a request over the SYNTHETIC set (fixtures/alex/build-set.json, English and Arabic) and writes docs/records/ALEX-BUILD-EVAL.md.
//   LLM_MODE=record pnpm alex:build-eval    asks the model (Haiku) and records each answer to fixtures/alex-cassettes (needs ANTHROPIC_API_KEY; costs cents)
//   pnpm alex:build-eval                    replays the recordings
// Right = the same KIND of setting and the key fields the label names; a request that needs code is right when it is not turned into a setting; an unclear one when Alex asks.
import fs from 'node:fs';
import path from 'node:path';
import { CassetteJsonReader, alexReaderFromEnv } from '@marsa/platform';
import { interpret, modelInterpret, type Interpreted, type JsonRead } from '@marsa/module-workflow';
import { fileSink, setUsageSink } from '@marsa/platform';
import { loadEnv } from '../../packages/db/src/env.ts';

loadEnv();
setUsageSink(fileSink);   // a model call needs a usage record: these runs write theirs to MARSA_USAGE_LOG
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..', '..');
interface Row { id: string; lang: 'en' | 'ar'; q: string; expect: Record<string, unknown> & { kind: string } }
const load = (f: string) => JSON.parse(fs.readFileSync(path.join(root, 'fixtures/alex', f), 'utf8')) as Row[];
const tuned = load('build-set.json'), heldout = load('build-heldout.json');
const set = [...tuned, ...heldout];
const reader = alexReaderFromEnv() as (JsonRead & { id: string; usage?: { calls: number; input_tokens: number; output_tokens: number }; misses?: number }) | null;
if (!reader) { console.error('No reader: LLM_MODE=record or live needs ANTHROPIC_API_KEY.'); process.exit(1); }

export function judge(e: Row['expect'], r: Interpreted | 'invalid' | null): boolean {
  if (r === null || r === 'invalid') return false;
  if (e.kind === 'unsupported') return 'unsupported' in r && r.whyCode !== 'unclear';
  if (e.kind === 'unclear') return 'unsupported' in r && r.whyCode === 'unclear';
  if ('unsupported' in r) return false;
  const p = r.plan as unknown as Record<string, any>;
  if (p.kind !== e.kind) return false;
  const f = p.filters ?? {};
  for (const [k, v] of Object.entries(e)) {
    if (k === 'kind') continue;
    if (k === 'label') { if (!String(p.labelEn).toLowerCase().includes(String(v))) return false; continue; }
    if (k === 'name') { if (!String(p.name).toLowerCase().includes(String(v))) return false; continue; }
    if (k === 'choices') { if (p.choices.length !== v) return false; continue; }
    if (k === 'tlang') { if (p.lang !== v) return false; continue; }
    if (['status', 'department', 'olderThanDays', 'idleDays'].includes(k) && p.kind === 'saved_view') { if (f[k] !== v) return false; continue; }
    if (p[k] !== v) return false;
  }
  return true;
}
const rows = [] as Array<{ r: Row; rules: Interpreted; model: Interpreted | 'invalid' | null; final: Interpreted; by: string }>;
for (const r of set) {
  const rules = interpret(r.q);
  const model = await modelInterpret(reader, r.q);
  const useModel = model && model !== 'invalid';
  rows.push({ r, rules, model, final: useModel ? model : rules, by: useModel ? 'model' : 'rules' });
}
const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}% (${a}/${b})` : 'n/a');
const ok = (pick: (x: (typeof rows)[number]) => Interpreted | 'invalid' | null, sub = rows) => sub.filter((x) => judge(x.r.expect, pick(x))).length;
const kinds = [...new Set(set.map((s) => s.expect.kind))];
const byKind = kinds.map((k) => { const rs = rows.filter((x) => x.r.expect.kind === k); return `| ${k} | ${rs.length} | ${pct(ok((x) => x.rules, rs), rs.length)} | ${pct(ok((x) => x.model, rs), rs.length)} | ${pct(ok((x) => x.final, rs), rs.length)} |`; });
const byLang = (['en', 'ar'] as const).map((l) => { const rs = rows.filter((x) => x.r.lang === l); return `| ${l === 'en' ? 'English' : 'Arabic'} | ${rs.length} | ${pct(ok((x) => x.rules, rs), rs.length)} | ${pct(ok((x) => x.model, rs), rs.length)} | ${pct(ok((x) => x.final, rs), rs.length)} |`; });
const wrong = rows.filter((x) => !judge(x.r.expect, x.final));
const describe = (i: Interpreted) => ('unsupported' in i ? `not a setting (${i.whyCode})` : JSON.stringify(i.plan));
const usage = reader.usage;
const part = (sub: typeof rows) => ({ total: sub.length, rules: ok((x) => x.rules, sub), model: ok((x) => x.model, sub), modelAnswered: sub.filter((x) => x.model !== null).length, modelInvalid: sub.filter((x) => x.model === 'invalid').length, final: ok((x) => x.final, sub) });
const heldIds = new Set(heldout.map((h) => h.id));
const summary = { tuned: part(rows.filter((x) => !heldIds.has(x.r.id))), heldout: part(rows.filter((x) => heldIds.has(x.r.id))) };
const line = (name: string, p: ReturnType<typeof part>) => `| ${name} | ${p.total} | ${pct(p.rules, p.total)} | ${pct(p.model, p.total)} (${p.modelAnswered} answered, ${p.modelInvalid} outside the schema) | **${pct(p.final, p.total)}** |`;

const md = `---
type: record
status: current
summary: "SYNTHETIC ONLY. How well Build with Alex reads ${rows.length} made-up (a tuned set and a held-out set) English and Arabic requests into one of the five setting types (or declines): the rules alone, the model alone (Haiku, recorded), and what Alex does."
tags: [marsa/alex, marsa/eval]
---
# Build with Alex: reading a request, rules against the model (synthetic only)

> [!warning] SYNTHETIC ONLY: ${rows.length} made-up requests (${rows.filter((x) => x.r.lang === 'ar').length} in Arabic), labelled by the authors, including unusual phrasing, requests that need code and ones that are unclear. It does not say how people will really ask. Nothing here is applied: a proposal is previewed and the Owner approves it.

Written by \`pnpm alex:build-eval\`. The prompt was adjusted three times against the first set (a refusal on "email me the report", the Arabic word for a job, an unnamed view); the held-out set was written afterwards. Model: \`${reader.id}\`. ${usage && usage.calls ? `This run asked the model ${usage.calls} times: ${usage.input_tokens} input and ${usage.output_tokens} output tokens.` : 'This run replayed the recordings in fixtures/alex-cassettes (no model call).'} Right means the same kind of setting and the fields the label names (for a request that needs code: not turned into a setting; for an unclear one: Alex asks).

| Set | Requests | Rules alone | Model alone | **What Alex does** (model; rules when it gives no valid proposal) |
|---|---|---|---|---|
${line('Tuned on (the prompt was adjusted three times against it: reads high)', summary.tuned)}
${line('Held out (written after the last adjustment, recorded once)', summary.heldout)}

The held-out line is the honest one.

## By language

| | Requests | Rules | Model | Alex |
|---|---|---|---|---|
${byLang.join('\n')}

## By kind

| Kind | Requests | Rules | Model | Alex |
|---|---|---|---|---|
${byKind.join('\n')}

## Where Alex read it wrongly

${wrong.length ? `| Request | Wanted | Alex read | By |\n|---|---|---|---|\n${wrong.map((x) => `| ${x.r.q.replace(/\|/g, '/')} | ${JSON.stringify(x.r.expect)} | ${describe(x.final).replace(/\|/g, '/')} | ${x.by} |`).join('\n')}` : 'Nowhere.'}
`;
fs.writeFileSync(path.join(root, 'docs/records/ALEX-BUILD-EVAL.md'), md);
fs.writeFileSync(path.join(root, 'fixtures/alex/build-baseline.json'), `${JSON.stringify(summary, null, 2)}\n`);
console.log(JSON.stringify(summary), `misses: ${reader instanceof CassetteJsonReader ? reader.misses : 0}`);
