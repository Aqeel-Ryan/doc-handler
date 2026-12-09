// THE FINAL BLIND PARTNER SET (round 5.4): 30 replies (fixtures/partner-final/partner-final-30.json), scored ONCE, untouched, on the final code. REPLAY ONLY: no key, no network, never a live call.
//   REPORT_ONLY=1 pnpm exec tsx tools/scripts/run-partner-final.ts   (dry pass: loads and maps the set, counts, says how many recordings are missing; scores NOTHING, writes only the .dry-pass.md)
//   pnpm exec tsx tools/scripts/run-partner-final.ts                 (the run: needs a recording for every reply (tools/scripts/record-partner-final.ts); refuses a second scoring unless ALLOW_RERUN=1)
// The report is as round 3.4's: whole replies right; fields right / wrong / blank; money wrong; stop-short read as reaching; stop-short read as "not stated"; outcome and coverage errors by kind.
// The two hard rules (no wrong money figure; no stop-short reply read as reaching) are flagged FIRST and set exit code 1. Nothing is tuned: the truths were fixed by the blind writer.
import fs from 'node:fs';
import path from 'node:path';
import { readCassette } from '../../packages/llm/src/index.ts';
import { PARTNER_QUOTE_TASK, QUOTE_INSTRUCTIONS, QUOTE_SCHEMA, readPartnerReply } from '../../packages/sourcing/src/quote/index.ts';
import { keyOfRead } from '../../fixtures/partner-cases/run.ts';
import { fixtureGateway } from '../../fixtures/shield/reader.ts';
import { plain, replayReader } from '../../evals/lib.ts';
import { appendRun, COVERAGE_CLASSES, finalCtx, finalRequestText, loadPartnerFinal, partnerReport, refuseSecondScore, runNumbers, scoreFinal, type FinalCase, type FinalResult } from './lib/final-sets.ts';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
const DRY = process.env.REPORT_ONLY === '1';

async function main(): Promise<void> {
  const cases = loadPartnerFinal();
  const gw = fixtureGateway();
  const hasCassette = async (c: FinalCase): Promise<boolean> => { const f = await gw.cassetteFileOf({ name: PARTNER_QUOTE_TASK, instructions: QUOTE_INSTRUCTIONS, schema: QUOTE_SCHEMA, text: finalRequestText(c), maxTokens: 4000 }); return !!f && !!readCassette(f); };
  const missing: string[] = [];
  for (const c of cases) if (!(await hasCassette(c))) missing.push(c.id);
  const n = runNumbers('partner');
  const count = <T>(xs: T[], f: (x: T) => string): string => Object.entries(xs.reduce<Record<string, number>>((a, x) => { const k = f(x); a[k] = (a[k] ?? 0) + 1; return a; }, {})).map(([k, v]) => `${k} ${v}`).join(', ');
  const head = [
    `Final blind partner set: ${cases.length} replies loaded and mapped.`,
    `Modes: ${count(cases, (c) => c.lane.mode)}. Outcomes: ${count(cases, (c) => c.truth.outcome)}. Coverage truth: ${count(cases, (c) => c.coverageTruth.cls ?? 'none (no price)')} (classes ${COVERAGE_CLASSES.join(' / ')}).`,
    `Run record (docs/records/blind-runs-final.json): ${n.live} live recording(s), ${n.scored} scoring run(s). Recordings missing: ${missing.length} of ${cases.length}.`,
    `Example request text: ${JSON.stringify(finalRequestText(cases[0]!).split('\n')[0])}`,
  ];
  console.log(head.join('\n'));
  if (DRY) {
    const md = ['# Final blind partner set, dry pass (nothing scored, nothing called)', '', ...head.map((x) => `- ${x}`), '', `Replies without a recording: ${missing.length ? missing.join(', ') : 'none'}.`].join('\n');
    fs.writeFileSync(path.join(root, 'docs/records/PARTNER-FINAL-RUN.dry-pass.md'), `${md}\n`);
    console.log('(dry pass: no scoring; docs/records/PARTNER-FINAL-RUN.dry-pass.md written)');
    return;
  }
  if (missing.length) { console.error(`REFUSED: ${missing.length} reply(ies) have no recording (${missing.join(', ')}). The set is scored whole or not at all: record first (tools/scripts/record-partner-final.ts).`); process.exitCode = 2; return; }
  const refusal = refuseSecondScore('partner');
  if (refusal) { console.error(`REFUSED: ${refusal}`); process.exitCode = 4; return; }
  console.log(`THIS IS SCORING RUN NUMBER ${n.scored + 1} (live recordings on record: ${n.live}).`);
  const { reader } = replayReader();
  const out: FinalResult[] = [];
  for (const c of cases) {
    const result = await readPartnerReply(c.reply, finalCtx(c, reader));
    const key = plain(keyOfRead(result.read, c));
    const opts = result.read && result.read.kind === 'options' ? result.read.options : [];
    out.push(scoreFinal(c, result.read, key, opts, `${c.reply.subject}\n${c.reply.body}${c.reply.attachments ? `\n${c.reply.attachments}` : ''}`, result.modelFailed));
  }
  const { md, hardFail } = partnerReport(out, `Final blind partner set (round 5.4), ${cases.length} replies, run ${n.scored + 1}`);
  fs.writeFileSync(path.join(root, 'docs/records/PARTNER-FINAL-RUN.md'), `${md}\n`);
  appendRun('partner', { kind: 'scored', note: `whole ${out.filter((r) => r.whole).length}/${out.length}; hard rules ${hardFail ? 'FAILED' : 'held'}` });
  console.log(`\n${md.split('\n').slice(0, 14).join('\n')}\n(full report: docs/records/PARTNER-FINAL-RUN.md)`);
  if (hardFail) { console.error('HARD RULE FAILED: see the top of the report.'); process.exitCode = 1; }
}
main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exitCode = 1; });
