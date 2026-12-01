// Runs the mail sorter over the SYNTHETIC mail set (fixtures/mail/sorting/set.json) and writes docs/records/MAIL-SORTING-EVAL.md.
//   LLM_MODE=record pnpm sorter:eval     asks the model (Haiku) and records each answer to fixtures/sorter-cassettes (needs ANTHROPIC_API_KEY; costs cents)
//   LLM_BATCH=on LLM_MODE=record pnpm sorter:eval   the same through the Batch API: half price, answers within a day (the script waits)
//   pnpm sorter:eval                     replays the recordings (no model, no key)
// Three numbers: the rules against the labels, the model against the labels, and how often the rules and the model agree (what the shadow-mode report shows).
// The labels were written by the authors with the mails: they say what the set is meant to test, not what a customer would call it.
import fs from 'node:fs';
import path from 'node:path';
import { CassetteJsonReader, sorterReaderFromEnv } from '@marsa/platform';
import { inbox } from '@marsa/module-workflow';
import { fileSink, setUsageSink } from '@marsa/platform';
import { loadEnv } from '../../packages/db/src/env.ts';

loadEnv();
setUsageSink(fileSink);   // a model call needs a usage record: these runs write theirs to MARSA_USAGE_LOG
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..', '..');
interface Row { id: string; expected_intent: string; expected_priority: string; from_addr: string; subject: string; body: string; attachments: string[] }
const set = JSON.parse(fs.readFileSync(path.join(root, 'fixtures/mail/sorting/set.json'), 'utf8')) as Row[];
const reader = sorterReaderFromEnv();
if (!reader) { console.error('No reader: LLM_MODE=record or live needs ANTHROPIC_API_KEY.'); process.exit(1); }
// LLM_BATCH=on: the recordings that are missing are asked through the Batch API (half price, answers within a day) in one go, then replayed below. Off: one call per mail.
if (process.env.LLM_BATCH === 'on' && reader.readMany) await reader.readMany(set.map((m) => inbox.sorterTask({ from: m.from_addr, subject: m.subject, body: m.body, attachmentNames: m.attachments })));
const sorter = inbox.readerSorter(reader);
const INTERNAL = ['marsa-test.example'];

const rows: Array<{ id: string; expected: string; rules: string; ai: string | null; expectedPriority: string; rulesPriority: string; aiPriority: string | null }> = [];
for (const m of set) {
  const facts = { from: m.from_addr, subject: m.subject, body: m.body, attachmentNames: m.attachments };
  const rule = inbox.sortMail({ ...facts, internalDomains: INTERNAL });
  const ai = await sorter(facts);
  rows.push({ id: m.id, expected: m.expected_intent, rules: rule.intent, ai: ai?.intent ?? null, expectedPriority: m.expected_priority, rulesPriority: rule.priority, aiPriority: ai?.priority ?? null });
}
const answered = rows.filter((r) => r.ai !== null);
const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}% (${a}/${b})` : 'n/a');
const rulesRight = rows.filter((r) => r.rules === r.expected).length;
const aiRight = answered.filter((r) => r.ai === r.expected).length;
const agree = answered.filter((r) => r.ai === r.rules).length;
const prioRules = rows.filter((r) => r.rulesPriority === r.expectedPriority).length;
const prioAi = answered.filter((r) => r.aiPriority === r.expectedPriority).length;
const byIntent = inbox.INTENTS.map((i) => {
  const rs = rows.filter((r) => r.expected === i);
  return `| ${inbox.INTENT_LABEL[i]} | ${rs.length} | ${pct(rs.filter((r) => r.rules === i).length, rs.length)} | ${pct(rs.filter((r) => r.ai === i).length, rs.filter((r) => r.ai !== null).length)} |`;
});
const diff = answered.filter((r) => r.ai !== r.rules).map((r) => `| ${r.id} | ${r.expected} | ${r.rules} | ${r.ai} |`);
const usage = reader instanceof CassetteJsonReader ? reader.usage : (reader as { usage?: { calls: number; input_tokens: number; output_tokens: number } }).usage;
const misses = reader instanceof CassetteJsonReader ? reader.misses : 0;

const md = `---
type: record
status: current
summary: "SYNTHETIC ONLY. How the mail sorter does on 42 made-up mails: the rules, the model (Haiku, recorded), and how often they agree."
tags: [marsa/inbox, marsa/eval]
---
# Mail sorting: rules against the model (synthetic only)

> [!warning] SYNTHETIC ONLY: 42 made-up mails, labelled by the authors, in English and Arabic. It does not say how real customer mail sorts. The shadow-mode agreement report (\`GET /inbox/agreement\`) is the measure on real mail.

Written by \`pnpm sorter:eval\`. Model: \`${reader.id}\`. ${usage && usage.calls ? `This run asked the model ${usage.calls} times: ${usage.input_tokens} input and ${usage.output_tokens} output tokens.` : 'This run replayed the recordings in fixtures/sorter-cassettes (no model call).'}${misses ? ` ${misses} mail(s) had no recording and got no model answer.` : ''}

| | Kind of mail | Priority |
|---|---|---|
| Rules against the labels | ${pct(rulesRight, rows.length)} | ${pct(prioRules, rows.length)} |
| Model against the labels | ${pct(aiRight, answered.length)} | ${pct(prioAi, answered.length)} |
| Rules and model agree | ${pct(agree, answered.length)} | |

## By kind

| Kind | Mails | Rules right | Model right |
|---|---|---|---|
${byIntent.join('\n')}

## Where the rules and the model differ

${diff.length ? `| Mail | Label | Rules | Model |\n|---|---|---|---|\n${diff.join('\n')}` : 'Nowhere.'}
`;
fs.writeFileSync(path.join(root, 'docs/records/MAIL-SORTING-EVAL.md'), md);
fs.writeFileSync(path.join(root, 'docs/records/mail-sorting-eval.json'), `${JSON.stringify({ model: reader.id, rows }, null, 2)}\n`);
console.log(`rules ${pct(rulesRight, rows.length)} | model ${pct(aiRight, answered.length)} | agree ${pct(agree, answered.length)}${usage?.calls ? ` | ${usage.calls} calls, ${usage.input_tokens} in / ${usage.output_tokens} out tokens` : ''}`);
