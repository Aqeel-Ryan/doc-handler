// Free, from the saved answers: the wrong COVERAGE readings of the whole flow, by direction. `pnpm exec tsx tools/scripts/coverage-errors.ts [--set=fresh|heldout]`
import fs from 'node:fs';
import { CASES as FRESH } from '../../fixtures/partner-fresh/index.ts';
import { CASES as HELD } from '../../fixtures/partner-heldout/index.ts';

const set = process.argv.includes('--set=heldout') ? 'heldout' : 'fresh';
const cases = (set === 'fresh' ? FRESH : HELD) as Array<{ id: string; truth: { coverage?: { from: string | null; to: string | null; covers_to: string | null } | null; stopShort?: boolean } }>;
const t = JSON.parse(fs.readFileSync(`fixtures/partner-${set}/field-table.json`, 'utf8')) as { perCase: Record<string, { flow: { coverage: { read: { from: string | null; to: string | null; covers_to: string | null; limited?: boolean } | null; truth: unknown; verdict: string } } }> };
const rows: Array<{ id: string; kind: string; truth: string; read: string }> = [];
const show = (c: unknown) => (c ? JSON.stringify(c) : 'not stated');
for (const c of cases) {
  const f = t.perCase[c.id]?.flow.coverage;
  if (!f || f.verdict !== 'wrong') continue;
  const truthC = c.truth.coverage ?? null, read = f.read;
  const stop = !!c.truth.stopShort;
  const readPlace = read?.covers_to ?? null, truthPlace = truthC?.covers_to ?? null;
  let kind: string;
  if (stop && (!read || (!readPlace && !read.limited))) kind = 'A: read as reaching the destination (or not stated) when it STOPS SHORT';
  else if (!stop && readPlace && truthPlace && readPlace.toLowerCase() !== truthPlace.toLowerCase()) kind = 'C: wrong place (both name a place, they differ)';
  else if (!stop && readPlace && !truthPlace) kind = 'B: read as stopping/ending somewhere when the partner says nothing about where it ends';
  else if (stop && readPlace && truthPlace && readPlace.toLowerCase() !== truthPlace.toLowerCase()) kind = 'C: wrong place (both name a place, they differ)';
  else if (truthPlace && !readPlace) kind = 'D: right direction, the place was dropped (read without the delivery place)';
  else kind = 'E: only the kind of place differs (port / airport / door / null) with the same place';
  rows.push({ id: c.id, kind, truth: show(truthC), read: show(read) });
}
const by = new Map<string, number>(); for (const r of rows) by.set(r.kind, (by.get(r.kind) ?? 0) + 1);
const md = [
  `# Wrong coverage readings of the whole flow, by direction (set "${set}", ${rows.length} wrong of ${cases.length})`,
  '', 'Generated free from the saved answers: `pnpm exec tsx tools/scripts/coverage-errors.ts --set=' + set + '`.', '',
  '| direction | count |', '|---|---|', ...[...by].sort().map(([k, n]) => `| ${k} | ${n} |`), '',
  '| case | truth | read |', '|---|---|---|', ...rows.map((r) => `| ${r.id} (${r.kind.slice(0, 1)}) | \`${r.truth}\` | \`${r.read}\` |`), '',
  'What this means for the safeguard: direction A is the dangerous one (a rate that stops short is taken as reaching), B and C send a person to the review with a wrong place, D and E lose detail but not the meaning. The coverage confirmation on every chosen quote exists for A.',
].join('\n');
fs.writeFileSync(`docs/records/PARTNER-${set.toUpperCase()}-COVERAGE-ERRORS.md`, `${md}\n`);
console.log(md);
