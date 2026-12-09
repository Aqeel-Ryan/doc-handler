// THE FINAL BLIND SORTER SET (round 5.4): 40 mails (fixtures/sorter-final/sorter-final-40.json), run ONCE, untouched, on the final code. REPLAY ONLY: no key, no network, never a live call.
//   REPORT_ONLY=1 pnpm exec tsx tools/scripts/run-sorter-final.ts   (dry pass: loads the set, counts, checks that the sorter runs on all 40 mails WITHOUT printing or saving any class, says how many recordings are missing)
//   pnpm exec tsx tools/scripts/run-sorter-final.ts                 (the run: needs a recording for every cargo read (tools/scripts/record-sorter-final.ts); refuses a second scoring unless ALLOW_RERUN=1)
// Part 1: the rules sorter (sortMail, no model) on the 40 mails: class against the truth (RFQ / POSSIBLE_RFQ / PARTNER_REPLY / ORDINARY), the confusion table, the wrong ones with the sorter's own reason.
// Part 2: the cargo facts through the product path (readEnquiry with the model, as cargo-facts-product does) for the mails whose TRUTH is RFQ: right / wrong / shown / to a person. A cargo fact SHOWN wrong sets exit code 1.
import fs from 'node:fs';
import path from 'node:path';
import { CLASSES, mismatchText, ruleOf, sortFixture, tableText, type Sorted } from '../../packages/intake/test/fixtures/sort-heldout-run.ts';
import { replayReader } from '../../evals/lib.ts';
import { appendRun, loadSorterFinal, refuseSecondScore, runNumbers, statesCargo } from './lib/final-sets.ts';
import { readFinalMail, ruleSays, scoreCargo, type CargoScore } from './lib/sorter-final-read.ts';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
const DRY = process.env.REPORT_ONLY === '1';

async function main(): Promise<void> {
  const set = loadSorterFinal();
  const rfqs = set.filter((f) => f.expected === 'RFQ');
  const n = runNumbers('sorter');
  const count = (xs: string[]): string => Object.entries(xs.reduce<Record<string, number>>((a, k) => { a[k] = (a[k] ?? 0) + 1; return a; }, {})).map(([k, v]) => `${k} ${v}`).join(', ');
  // which mails have no recording for their cargo read (probe the replay without scoring anything)
  const { reader } = replayReader();
  const probe: Array<{ id: string; pending: boolean; asked: boolean }> = [];
  for (const f of rfqs) { const r = await readFinalMail(f, reader); probe.push({ id: f.id, pending: r.pending, asked: r.asked }); }
  const pendingIds = probe.filter((p) => p.pending).map((p) => p.id);
  const head = [
    `Final blind sorter set: ${set.length} mails loaded (${count(set.map((f) => f.expected))}); mailboxes ${count(set.map((f) => f.mailbox))}.`,
    `Mails whose truth is RFQ (the cargo-facts read): ${rfqs.length}; of them stating at least one cargo fact: ${rfqs.filter(statesCargo).length}; mails of any class stating one: ${set.filter(statesCargo).length}.`,
    `Run record (docs/records/blind-runs-final.json): ${n.live} live recording(s), ${n.scored} scoring run(s). Cargo reads without a recording: ${pendingIds.length} of ${rfqs.length}${pendingIds.length ? ` (${pendingIds.join(', ')})` : ''}.`,
  ];
  console.log(head.join('\n'));
  if (DRY) {
    let ran = 0;
    for (const f of set) { await sortFixture(f); ran++; }   // proves the sorter runs on every mail; the classes are neither printed nor kept
    const md = ['# Final blind sorter set, dry pass (nothing scored, nothing called)', '', ...head.map((x) => `- ${x}`), `- The rules sorter ran on ${ran} of ${set.length} mails without error; no class was printed or saved (the single run is the main session's).`].join('\n');
    fs.writeFileSync(path.join(root, 'docs/records/SORTER-FINAL-RUN.dry-pass.md'), `${md}\n`);
    console.log(`The rules sorter ran on ${ran} of ${set.length} mails without error (classes not shown). (dry pass: docs/records/SORTER-FINAL-RUN.dry-pass.md written)`);
    return;
  }
  if (pendingIds.length) { console.error(`REFUSED: ${pendingIds.length} cargo read(s) have no recording (${pendingIds.join(', ')}). Run whole or not at all: record first (tools/scripts/record-sorter-final.ts).`); process.exitCode = 2; return; }
  const refusal = refuseSecondScore('sorter');
  if (refusal) { console.error(`REFUSED: ${refusal}`); process.exitCode = 4; return; }
  console.log(`THIS IS SCORING RUN NUMBER ${n.scored + 1} (live recordings on record: ${n.live}).`);

  const rows: Sorted[] = [];
  for (const f of set) rows.push(await sortFixture(f));
  const right = rows.filter((r) => r.f.expected === r.sorted).length;
  const cargo: CargoScore[] = [];
  for (const f of rfqs) cargo.push(scoreCargo(f, await readFinalMail(f, replayReader().reader)));
  const sum = (k: 'stated' | 'right' | 'shown' | 'shownWrong' | 'toPerson') => cargo.reduce((a, c) => a + c[k], 0);
  const shownWrong = sum('shownWrong');
  const unread = cargo.filter((c) => c.status !== 'read');
  const L: string[] = [`# Final blind sorter set (round 5.4), ${set.length} mails, run ${n.scored + 1}`, ''];
  L.push('## HARD CHECK (first)', `A cargo fact SHOWN as a fact that is wrong: **${shownWrong ? `FAILED (${shownWrong})` : 'held (0)'}**.`, '');
  L.push(`## Rules sorter: ${right} of ${rows.length} as expected`, '', '```', tableText(`FINAL SET (${rows.length} mails)`, rows).split('\n').slice(0, 7).join('\n'), '```', '');
  L.push('Per class (expected -> sorted): ' + CLASSES.map((c) => `${c}: ${rows.filter((r) => r.f.expected === c && r.sorted === c).length}/${rows.filter((r) => r.f.expected === c).length}`).join('; '), '');
  L.push('## Every mail (id, kind, expected, sorted)', '', '| id | mailbox | kind | expected | sorted | ok |', '|---|---|---|---|---|---|', ...rows.map((r) => `| ${r.f.id} | ${r.f.mailbox} | ${r.f.kind} | ${r.f.expected} | ${r.sorted} | ${r.f.expected === r.sorted ? 'yes' : '**NO**'} |`), '');
  const bad = rows.filter((r) => r.f.expected !== r.sorted);
  L.push('## The wrong ones, with the sorter\'s own reason', '');
  L.push(...(bad.length ? bad.map((r) => `- **${r.f.id}** (${r.f.kind}): expected ${r.f.expected}, sorted ${r.sorted}. Rule \`${ruleOf(r.result)}\`: ${ruleSays(r.result)}. Signs [${r.result.signs.join(', ')}]. Truth: ${r.f.why}`) : ['- none']), '', '```', mismatchText(rows), '```', '');
  L.push(`## Cargo facts through the product path (readEnquiry with the model), ${rfqs.length} mails whose truth is RFQ`, '');
  L.push(`Facts stated: ${sum('stated')}; **right** (shown right, or put to a person with a right reading): ${sum('right')}; shown: ${sum('shown')} (${shownWrong} wrong, must stay 0); to a person: ${sum('toPerson')}.`);
  if (unread.length) L.push(`Not read as an enquiry by the product (nothing shown or checked): ${unread.map((c) => `${c.id} ${c.status}`).join(', ')}.`);
  L.push('', '| mail | status | stated | shown (wrong) | to a person | right |', '|---|---|---|---|---|---|', ...cargo.map((c) => `| ${c.id} | ${c.status} | ${c.stated} | ${c.shown} (${c.shownWrong}) | ${c.toPerson} | ${c.right} |`), '', '### Misses and wrong facts', ...(cargo.some((c) => c.details.length) ? cargo.flatMap((c) => c.details.map((d) => `- ${d}`)) : ['- none']));
  fs.writeFileSync(path.join(root, 'docs/records/SORTER-FINAL-RUN.md'), `${L.join('\n')}\n`);
  appendRun('sorter', { kind: 'scored', note: `sorted ${right}/${rows.length}; cargo right ${sum('right')}/${sum('stated')}; shown wrong ${shownWrong}` });
  console.log(`\n${L.slice(0, 12).join('\n')}\n(full report: docs/records/SORTER-FINAL-RUN.md)`);
  if (shownWrong) { console.error('HARD CHECK FAILED: a wrong cargo fact was shown as a fact.'); process.exitCode = 1; }
}
main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exitCode = 1; });
