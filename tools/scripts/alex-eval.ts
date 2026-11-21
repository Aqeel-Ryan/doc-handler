// Runs Alex's tool choice over the SYNTHETIC question set (fixtures/alex/set.json, English and Arabic) and writes docs/records/ALEX-TOOL-CHOICE-EVAL.md.
//   LLM_MODE=record pnpm alex:eval     asks the model (Haiku) and records each answer to fixtures/alex-cassettes (needs ANTHROPIC_API_KEY; costs cents)
//   pnpm alex:eval                     replays the recordings (no model, no key)
// Three numbers: the rules alone, the model alone, and what Alex does (the model, the rules when the model gives no valid tool). The labels were written by the authors with the questions.
import fs from 'node:fs';
import path from 'node:path';
import { CassetteJsonReader, alexReaderFromEnv } from '@marsa/platform';
import { choose, modelChoose, type Chosen, type JsonRead } from '@marsa/module-workflow';
import { fileSink, setUsageSink } from '@marsa/platform';
import { loadEnv } from '../../packages/db/src/env.ts';

loadEnv();
setUsageSink(fileSink);   // a model call needs a usage record: these runs write theirs to MARSA_USAGE_LOG
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..', '..');
interface Row { id: string; lang: 'en' | 'ar'; q: string; tool: string; ref?: string }
const set = JSON.parse(fs.readFileSync(path.join(root, 'fixtures/alex/set.json'), 'utf8')) as Row[];
const reader = alexReaderFromEnv() as (JsonRead & { id: string; usage?: { calls: number; input_tokens: number; output_tokens: number }; misses?: number }) | null;
if (!reader) { console.error('No reader: LLM_MODE=record or live needs ANTHROPIC_API_KEY.'); process.exit(1); }

const squash = (s: string | undefined) => (s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const okArgs = (r: Row, args: Record<string, string>) => (r.ref ? squash(args.ref) === squash(r.ref) : r.tool === 'create_task' ? (args.title ?? '').length >= 3 : true);
const rows = [];
for (const r of set) {
  const rules = choose(r.q);
  const model = await modelChoose(reader, r.q);
  // What pickTool does, without asking the model twice: the model's tool when it gave one, else the rules.
  const final: Chosen & { by: 'model' | 'rules' } = model && model.tool !== 'unknown' ? { ...model, by: 'model' } : { ...rules, by: 'rules' };
  rows.push({ r, rules, model, final });
}
const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}% (${a}/${b})` : 'n/a');
const right = (pick: (x: (typeof rows)[number]) => { tool: string; args: Record<string, string> } | null, sub = rows) => sub.filter((x) => { const p = pick(x); return p && p.tool === x.r.tool && okArgs(x.r, p.args); }).length;
const answered = rows.filter((x) => x.model !== null);
const tools = [...new Set(set.map((s) => s.tool))];
const byTool = tools.map((t) => { const rs = rows.filter((x) => x.r.tool === t); return `| ${t} | ${rs.length} | ${pct(right((x) => x.rules, rs), rs.length)} | ${pct(right((x) => x.model, rs), rs.length)} | ${pct(right((x) => x.final, rs), rs.length)} |`; });
const byLang = (['en', 'ar'] as const).map((l) => { const rs = rows.filter((x) => x.r.lang === l); return `| ${l === 'en' ? 'English' : 'Arabic'} | ${rs.length} | ${pct(right((x) => x.rules, rs), rs.length)} | ${pct(right((x) => x.model, rs), rs.length)} | ${pct(right((x) => x.final, rs), rs.length)} |`; });
const wrong = rows.filter((x) => !(x.final.tool === x.r.tool && okArgs(x.r, x.final.args)));
const fellBack = rows.filter((x) => x.final.by === 'rules' && x.model?.tool !== 'unknown').length;
const usage = reader instanceof CassetteJsonReader ? reader.usage : reader.usage;
const summary = { total: rows.length, rules: right((x) => x.rules), model: right((x) => x.model), modelAnswered: answered.length, final: right((x) => x.final) };

const md = `---
type: record
status: current
summary: "SYNTHETIC ONLY. How well Alex picks one of its 11 fixed tools on ${rows.length} made-up English and Arabic questions: the rules alone, the model alone (Haiku, recorded), and what Alex does (model first, rules as fallback)."
tags: [marsa/alex, marsa/eval]
---
# Alex: choosing a tool, rules against the model (synthetic only)

> [!warning] SYNTHETIC ONLY: ${rows.length} made-up questions (${rows.filter((x) => x.r.lang === 'ar').length} in Arabic), labelled by the authors, including unusual phrasing and requests that must be refused. It does not say how staff will really ask. The log of what people ask (\`alex_message\`) is the measure on real use.

Written by \`pnpm alex:eval\`. Model: \`${reader.id}\`. ${usage && usage.calls ? `This run asked the model ${usage.calls} times: ${usage.input_tokens} input and ${usage.output_tokens} output tokens.` : 'This run replayed the recordings in fixtures/alex-cassettes (no model call).'} A choice counts as right only when the tool AND its argument (the reference; a non-empty title for a task) are right.

| | Right |
|---|---|
| Rules alone | ${pct(summary.rules, rows.length)} |
| Model alone (${summary.modelAnswered} of ${rows.length} answered) | ${pct(summary.model, rows.length)} |
| **What Alex does** (model, rules when the model gives no valid tool) | **${pct(summary.final, rows.length)}** |

## By language

| | Questions | Rules | Model | Alex |
|---|---|---|---|---|
${byLang.join('\n')}

## By tool

| Tool | Questions | Rules | Model | Alex |
|---|---|---|---|---|
${byTool.join('\n')}

## Where Alex chose wrongly

${wrong.length ? `| Question | Wanted | Alex chose | By |\n|---|---|---|---|\n${wrong.map((x) => `| ${x.r.q.replace(/\|/g, '/')} | ${x.r.tool}${x.r.ref ? ` ${x.r.ref}` : ''} | ${x.final.tool} ${Object.values(x.final.args).join(' ')} | ${x.final.by} |`).join('\n')}` : 'Nowhere.'}

Rules fell in when the model gave no valid tool: ${fellBack} of ${rows.length}.
`;
fs.writeFileSync(path.join(root, 'docs/records/ALEX-TOOL-CHOICE-EVAL.md'), md);
fs.writeFileSync(path.join(root, 'fixtures/alex/baseline.json'), `${JSON.stringify(summary, null, 2)}\n`);
console.log(JSON.stringify(summary), `misses: ${reader instanceof CassetteJsonReader ? reader.misses : 0}`);
