// `pnpm evals`: replays every eval at NO live cost (cassettes and rules only), prints a table, records the scores in evals/SCOREBOARD.json for the current HEAD,
// and exits 1 when any eval scores lower than evals/BASELINE.json (the last accepted scores), misses a pinned limit, or cannot run.
//   pnpm evals             run, record, compare
//   pnpm evals --accept --reason "<why>"   run, and when nothing is under its limit write the scores and the reason as the new baseline (the only way the baseline changes)
// Env: EVALS_NO_GIT=1 skips the git calls (commit recorded as "unknown"). EVALS_BASELINE and EVALS_SCOREBOARD name other files (the gate's own tests); LLM_CASSETTE_DIR names another cassette folder.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { Eval, EvalResult } from './lib.ts';

// No key, no network: an eval is a replay.
process.env.LLM_MODE = 'replay';
process.env.ANTHROPIC_API_KEY = '';
const LOCAL = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);
const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
  const u = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
  if (!LOCAL.has(u.hostname)) throw new Error(`an eval never uses the network (${u.hostname})`);
  return realFetch(input, init);
}) as typeof fetch;

const root = path.resolve(import.meta.dirname, '..');
const files = { board: process.env.EVALS_SCOREBOARD || path.join(root, 'evals/SCOREBOARD.json'), base: process.env.EVALS_BASELINE || path.join(root, 'evals/BASELINE.json') };
const accept = process.argv.includes('--accept');
const reason = process.argv.includes('--reason') ? (process.argv[process.argv.indexOf('--reason') + 1] ?? '').trim() : '';
if (accept && reason.length < 5) { console.error('--accept needs --reason "<why the new scores are right>" (at least a few words): it is stored in BASELINE.json'); process.exit(2); }
interface Score { passed: number; total: number; score: number | null }
type Scores = Record<string, Score>;
interface Entry { commit: string; dirty: boolean; basedOn: string; at: string; scores: Scores }

function gitState(): { head: string; dirty: boolean } {
  if (process.env.EVALS_NO_GIT === '1') return { head: 'unknown', dirty: true };
  const git = (...a: string[]) => execFileSync('git', a, { cwd: root, encoding: 'utf8' }).trim();
  return { head: git('rev-parse', '--short', 'HEAD'), dirty: git('status', '--porcelain').length > 0 };
}

const mods = ['sorter', 'sorter-final', 'mail', 'mood', 'answer', 'partner', 'partner-final', 'vision', 'aqeel', 'cargo', 'whatsapp'];
const all: Eval[] = [];
for (const m of mods) all.push(...((await import(`./${m}.eval.ts`)) as { evals: Eval[] }).evals);

const t0 = Date.now();
const results: Array<{ e: Eval; r: EvalResult | null; error?: string }> = [];
for (const e of all) {
  try { results.push({ e, r: await e.run() }); } catch (err) { results.push({ e, r: null, error: (err as Error).message.slice(0, 200) }); }
}
const scores: Scores = {};
for (const { e, r } of results) if (r) scores[e.name] = { passed: r.passed, total: r.total, score: r.total ? r.passed / r.total : null };   // nothing replayable (all pending re-record): no score, nothing to compare

const baseline: { commit: string; reason?: string; scores: Scores } | null = fs.existsSync(files.base) ? JSON.parse(fs.readFileSync(files.base, 'utf8')) : null;
const problems: string[] = [];
for (const n of Object.keys(baseline?.scores ?? {})) if (!results.some((x) => x.e.name === n) && baseline!.scores[n]!.score !== null) problems.push(`${n}: is in the baseline and no longer runs`);
const rows = results.map(({ e, r, error }) => {
  const b = baseline?.scores[e.name];
  let status = 'ok';
  if (!r) { status = 'ERROR'; problems.push(`${e.name}: could not run (${error})`); }
  else {
    if (r.limit !== undefined && r.passed < r.limit) { status = 'BELOW LIMIT'; problems.push(`${e.name}: ${r.passed}/${r.total} is under its pinned limit ${r.limit}`); }
    const s = scores[e.name]!;
    if (b && b.score !== null && s.score === null) { status = 'LOST'; problems.push(`${e.name}: had ${b.passed}/${b.total} and now has no score (nothing replayable)`); }
    else if (b && b.score !== null && r.total < b.total) { status = 'SHRANK'; problems.push(`${e.name}: the number of cases fell from ${b.total} to ${r.total} (a recording or a case is missing)`); }
    else if (s.score === null) status = 'pending';   // allowed only where the baseline itself has no score (a pending re-record)
    else if (b && b.score !== null && s.score < b.score - 1e-9) { status = 'FELL'; problems.push(`${e.name}: score fell from ${b.passed}/${b.total} (${(b.score * 100).toFixed(1)}%) to ${r.passed}/${r.total} (${(s.score * 100).toFixed(1)}%)`); }
    else if (!b && baseline && status === 'ok') status = 'new';
  }
  return [e.name, e.task, r ? `${r.passed}/${r.total}` : '-', scores[e.name]?.score != null ? `${(scores[e.name]!.score! * 100).toFixed(1)}%` : '-', b?.score != null ? `${(b.score * 100).toFixed(1)}%` : '-', r?.limit !== undefined ? String(r.limit) : '', status, r?.note ?? ''];
});
if (!baseline && !accept) problems.push('evals/BASELINE.json does not exist: run "pnpm evals --accept" once to take the first scores as the baseline');

const head = ['eval', 'task', 'right', 'score', 'baseline', 'limit', 'status', 'note'];
const w = head.map((h, i) => Math.max(h.length, ...rows.map((r) => r[i]!.length)));
const line = (c: string[]) => c.map((x, i) => x.padEnd(w[i]!)).join('  ').trimEnd();
console.log([line(head), line(w.map((n) => '-'.repeat(n))), ...rows.map(line)].join('\n'));

const g = gitState();
const entry: Entry = { commit: g.dirty ? 'dirty' : g.head, dirty: g.dirty, basedOn: g.head, at: new Date().toISOString(), scores };
const board: { entries: Entry[] } = fs.existsSync(files.board) ? JSON.parse(fs.readFileSync(files.board, 'utf8')) : { entries: [] };
board.entries = [...board.entries.filter((x) => x.commit !== entry.commit), entry].sort((a, b) => (a.commit === 'dirty' ? 1 : b.commit === 'dirty' ? -1 : a.at.localeCompare(b.at)));
fs.writeFileSync(files.board, `${JSON.stringify(board, null, 1)}\n`);
console.log(`\nscoreboard: ${entry.dirty ? `dirty tree based on ${g.head}` : `commit ${g.head}`} (${((Date.now() - t0) / 1000).toFixed(1)}s, live calls: 0)`);

if (accept) {
  const hard = problems.filter((p) => !/BASELINE|score fell|number of cases fell|no score|no longer runs/.test(p));
  if (hard.length) { console.error(`\nNOT ACCEPTED:\n  ${hard.join('\n  ')}`); process.exit(1); }
  fs.writeFileSync(files.base, `${JSON.stringify({ commit: g.head, dirty: g.dirty, accepted_at: new Date().toISOString(), reason, scores }, null, 1)}\n`);
  console.log('baseline accepted: evals/BASELINE.json written');
  process.exit(0);
}
if (problems.length) { console.error(`\nEVALS FAILED:\n  ${problems.join('\n  ')}`); process.exit(1); }
console.log('EVALS OK');
