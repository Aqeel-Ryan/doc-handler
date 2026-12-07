// THE MOOD-LABEL RECORDING RUN. Calls the live model on SYNTHETIC customer mails (fixtures/mood-cases) through the same request readMood makes, writes the cassettes, and reports.
//   SPOT_RECORD=1 pnpm exec tsx tools/scripts/record-mood-cases.ts    (the key is read from .env by loadEnv; it is never printed)
//   REPORT_ONLY=1 pnpm exec tsx tools/scripts/record-mood-cases.ts    (replay only: no key, no call, no cost)
// Hard cap, approved by the owner: 60 calls or USD 0.30 by default (MAX_CALLS / MAX_USD replace it), whichever comes first; at the cap the run stops and says so. Cassettes hold only the synthetic text.
// Nothing is tuned here: the expected labels were written before the run (fixtures/mood-cases/cases.ts) and the report only counts.
import fs from 'node:fs';
import path from 'node:path';
import { loadEnv } from '../../packages/db/src/env.ts';
import { createGateway, fixedDictionary, cassetteDir, setUsageSink } from '../../packages/llm/src/index.ts';
import { emptyCapStats, type CapStats } from '../../packages/llm/src/record.ts';
import { capOf, dropKeyOnDryPass, endRun, halted, haltNote, liveCallsLine, PendingCalls, REPORT_ONLY, runClient } from './lib/recording.ts';
import { FIXTURE_DICTIONARY } from '../../fixtures/shield/dictionary.ts';
import { readMood } from '../../packages/signals/src/index.ts';
import { CASES, RFQ_ID } from '../../fixtures/mood-cases/index.ts';
import { observe, score, type Observed, type Score } from '../../fixtures/mood-cases/score.ts';

loadEnv();
dropKeyOnDryPass();
const CAP = capOf({ calls: 60, usd: 0.3 });
export const CAP_CALLS = CAP.calls, CAP_USD = CAP.usd;
const reportOnly = REPORT_ONLY;
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
const usage: Array<{ task: string; model: string; status: string; in: number | null; out: number | null; cost: number | null }> = [];
let cap: CapStats = emptyCapStats();

async function main(): Promise<void> {
  if (!reportOnly && (process.env.SPOT_RECORD !== '1' || !process.env.ANTHROPIC_API_KEY)) { console.error('Set SPOT_RECORD=1 and have ANTHROPIC_API_KEY in .env (never printed). Nothing was called.'); process.exitCode = 2; return; }
  setUsageSink((e) => { usage.push({ task: e.task, model: e.model, status: e.status, in: e.inputTokens, out: e.outputTokens, cost: e.cost }); });
  const capped = runClient(CAP);
  cap = capped.stats;
  const reader = createGateway({ dictionary: fixedDictionary(FIXTURE_DICTIONARY), mode: reportOnly ? 'replay' : 'fill', client: capped.client, dir: cassetteDir() });
  const pending = new PendingCalls();   // dry pass: the requests with no cassette (what a live run would call)
  if (reportOnly) pending.watch(reader);
  const rows: Array<{ c: (typeof CASES)[number]; o: Observed; s: Score }> = [];
  for (const c of CASES) {
    if (halted(cap)) break;
    pending.caseId = c.id;
    let o: Observed;
    try { o = observe(await readMood(reader, { rfqId: RFQ_ID, mailText: c.mail, language: c.lang, earlierCustomerMails: c.earlier })); } catch { o = { status: 'null' }; }
    const s = score(c, o);
    rows.push({ c, o, s });
    process.stdout.write(`${c.id.padEnd(22)} got=${o.status === 'null' ? 'NULL' : o.labels.map((l) => l.kind).join('+') || 'calm'}  expected=${c.must.join('+') || 'calm'}  [calls ${cap.answered} answered / ${cap.refused} refused, USD ${cap.spent.toFixed(4)}]\n`);
  }

  const ok = usage.filter((u) => u.status === 'ok');
  const sum = (f: (u: (typeof usage)[number]) => number | null) => ok.reduce((a, u) => a + (f(u) ?? 0), 0);
  const models = [...new Set(usage.map((u) => u.model))].join(', ') || 'none';
  const table = rows.map(({ c, o, s }) => `| ${c.id} | ${c.lang} | ${c.earlier} | ${c.must.join(', ') || 'none'}${c.may.length ? ` (may: ${c.may.join(', ')})` : ''} | ${o.status === 'null' ? '**call failed, nothing shown**' : o.labels.map((l) => `${l.kind}${l.reminderCount ? ` (${l.reminderCount})` : ''}`).join(', ') || 'none'} | ${s.wrong.length ? `WRONG ${s.wrong.join(', ')}` : ''}${s.missed.length ? ` MISSED ${s.missed.join(', ')}` : ''}${!s.wrong.length && !s.missed.length ? 'agrees' : ''}${s.countOk === false ? ' (count differs)' : ''} | ${[...s.groundingDrops.map((k) => `not in mail: ${k}`), ...s.otherDrops].join('; ') || '-'} |`);
  const tally = (lang: 'en' | 'ar' | 'all') => {
    const sel = rows.filter((r) => lang === 'all' || r.c.lang === lang);
    const kinds = ['urgent', 'reminder', 'unhappy'];
    const by = (f: (r: (typeof rows)[number]) => string[]) => kinds.map((k) => `${k} ${sel.reduce((a, r) => a + f(r).filter((x) => x === k).length, 0)}`).join(', ');
    return `| ${lang} | ${sel.length} | ${sel.reduce((a, r) => a + r.s.wrong.length, 0)} (${by((r) => r.s.wrong)}) | ${sel.reduce((a, r) => a + r.s.missed.length, 0)} (${by((r) => r.s.missed)}) | ${sel.reduce((a, r) => a + r.s.groundingDrops.length, 0)} (${by((r) => r.s.groundingDrops)}) | ${sel.reduce((a, r) => a + r.s.otherDrops.length, 0)} | ${sel.filter((r) => r.s.failed).length} |`;
  };
  const expected = (lang: 'en' | 'ar' | 'all') => rows.filter((r) => lang === 'all' || r.c.lang === lang).reduce((a, r) => a + r.c.must.length, 0);
  const md = [
    `# Mood-label recording run, ${new Date().toISOString().slice(0, 10)}${reportOnly ? ' (replay: no live call)' : ''}`,
    '',
    `Synthetic customer mails only (fixtures/mood-cases), ${rows.length} cases (${rows.filter((r) => r.c.lang === 'en').length} English, ${rows.filter((r) => r.c.lang === 'ar').length} Arabic). Model: ${models}. ${liveCallsLine(cap)} (cap ${CAP_CALLS}, counting both); cost from the usage log USD ${sum((u) => u.cost).toFixed(6)} (cap ${CAP_USD})${haltNote(cap)}. Tokens: ${sum((u) => u.in)} in, ${sum((u) => u.out)} out.`,
    'The expected labels were written before the run and were not changed after it. No prompt, rule or word list was tuned after the run.',
    '',
    `## How often a label was wrong`,
    `Expected labels in the case set: ${expected('all')} (English ${expected('en')}, Arabic ${expected('ar')}).`,
    '- wrong label = shown, and a person would not show it (not in the case\'s must or may). missed label = expected, not shown. grounding drop = the model proposed a sentence that is not in the mail and the check removed it (the screen never sees it). other drops = the other checks (price, injection, closed set, reminder without an earlier mail).',
    '',
    '| language | cases | wrong labels | missed labels | grounding drops | other drops | calls that failed |', '|---|---|---|---|---|---|---|', tally('en'), tally('ar'), tally('all'),
    '',
    '## Per case', '',
    '| case | lang | earlier customer mails | expected | shown | result | dropped by the checks |', '|---|---|---|---|---|---|---|', ...table,
    '', '## Refused or failed API calls', ...(cap.refusals.length ? cap.refusals.map((x) => `- ${x}`) : ['- none']),
    ...(reportOnly ? pending.report('record-mood-cases', CAP, 'MAX_CALLS / MAX_USD') : []),
  ].join('\n');
  fs.mkdirSync(path.join(root, 'docs/records'), { recursive: true });
  fs.writeFileSync(path.join(root, 'docs/records', reportOnly ? 'MOOD-RECORDING-RUN.dry-pass.md' : 'MOOD-RECORDING-RUN.md'), `${md}\n`);
  if (!reportOnly) {
    fs.appendFileSync(path.join(root, 'fixtures/mood-cases/usage.jsonl'), usage.length ? `${usage.map((u) => JSON.stringify({ ...u, run: new Date().toISOString() })).join('\n')}\n` : '');
    // not after a refusal: a run cut short would drop the cases it did not reach from observed.json (the replay test holds it)
    if (!cap.stopped) fs.writeFileSync(path.join(root, 'fixtures/mood-cases/observed.json'), `${JSON.stringify(Object.fromEntries(rows.map((r) => [r.c.id, r.o])), null, 2)}\n`);
  }
  console.log(`\n${md.split('\n').slice(0, 14).join('\n')}\n(full report: docs/records/)`);
  endRun(cap);
}
main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exitCode = 1; });
