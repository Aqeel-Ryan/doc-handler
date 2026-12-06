// The held-out test of the sorter: prints, for one set of fixture mails, the table of EXPECTED class (rows) against SORTED class (columns), the common and the personal mailbox shown separately and per language,
// and every mismatch with the rule that fired. No model, no database, no network: the real sorter (`sortMail`) with the fixture's own context.
//   pnpm exec tsx tools/scripts/sort-heldout-report.ts a        set A (used to fix the rules)
//   pnpm exec tsx tools/scripts/sort-heldout-report.ts b        set B (run ONCE, untouched; see docs/records/SORTER-HELDOUT.md)
// Set B misses are listed apart: every expected RFQ sorted ORDINARY, and every expected ORDINARY sorted RFQ.
import { mismatchText, ruleOf, runSet, tableText } from '../../packages/intake/test/fixtures/sort-heldout-run.ts';

const which = process.argv[2];
if (which !== 'a' && which !== 'b' && which !== 'c' && which !== 'd') { console.error('Say which set: a, b, c or d.'); process.exit(2); }
const rows = await runSet(which);
console.log(tableText(`SET ${which.toUpperCase()} (${rows.length} mails)`, rows));
console.log('\nEVERY MISMATCH (id, mailbox, language, kind, expected, sorted, the rule that fired):');
console.log(mismatchText(rows));
const missed = rows.filter((r) => r.f.expected === 'RFQ' && r.sorted === 'ORDINARY');
const false_ = rows.filter((r) => r.f.expected === 'ORDINARY' && r.sorted === 'RFQ');
console.log(`\nRFQs SORTED AS ORDINARY: ${missed.length}`);
for (const r of missed) console.log(`  ${r.f.id} ${r.f.mailbox} ${r.f.language} ${r.f.kind}: ${r.result.rule === 'body_words' ? 'no rule matched' : ruleOf(r.result)}`);
console.log(`ORDINARY SORTED AS RFQ: ${false_.length}`);
for (const r of false_) console.log(`  ${r.f.id} ${r.f.mailbox} ${r.f.language} ${r.f.kind}: ${ruleOf(r.result)} signs [${r.result.signs.join(', ')}]`);
