// Golden baselines may only move DOWN with a written entry in docs/EVAL_REPORT.md that says why. This compares every fixtures/**/*baseline*.json against the same file at a base
// commit and fails when a score dropped and the diff of EVAL_REPORT.md does not add an entry for it.
//   node tools/dev/baseline-guard.mjs [base-ref]      base-ref defaults to BASELINE_BASE, then the merge-base with origin/main, then HEAD (so uncommitted work is checked locally)
// An entry is one line in EVAL_REPORT.md, in the section "Baseline changes (written by hand)":
//   - Baseline change 2026-11-22 `fixtures/golden/routing.baseline.json` hits.routed.supplier-invoice-scan 146 -> 145. Why: <at least 30 characters of reason>
// It must name the file and every score that dropped (its dotted path). Only entries ADDED since the base count, so an old entry excuses nothing new.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';

const SCORE_KEYS = new Set(['hits', 'hit', 'rules', 'model', 'modelAnswered', 'final']);
/** Numeric leaves that are scores (higher is better): a leaf named like a score, or anything under a `hits` object. Totals and case counts are not scores. */
export function scores(json, prefix = [], underHits = false, out = {}) {
  for (const [k, v] of Object.entries(json ?? {})) {
    const p = [...prefix, k];
    if (typeof v === 'number') { if (SCORE_KEYS.has(k) || underHits) out[p.join('.')] = v; }
    else if (v && typeof v === 'object') scores(v, p, underHits || k === 'hits', out);
  }
  return out;
}

/** Drops between a base and a current baseline: [{ path, from, to }]. A score that disappeared counts as a drop to nothing. */
export function drops(base, cur) {
  const a = scores(base), b = scores(cur);
  return Object.keys(a).filter((k) => !(k in b) || b[k] < a[k]).map((k) => ({ path: k, from: a[k], to: b[k] }));
}

/**
 * files: { [path]: { base: json|null, cur: json } }; added: the lines added to EVAL_REPORT.md since the base.
 * Returns the problems (empty = fine).
 */
export function check(files, added) {
  const problems = [];
  const entries = added.filter((l) => /Baseline change/.test(l));
  for (const [file, { base, cur }] of Object.entries(files)) {
    if (!base) continue;
    const d = drops(base, cur);
    if (!d.length) continue;
    const entry = entries.find((l) => l.includes(file) && /Why:\s*\S.{29,}/.test(l) && d.every((x) => l.includes(x.path)));
    if (!entry) problems.push(`${file}: ${d.map((x) => `${x.path} ${x.from} -> ${x.to ?? 'gone'}`).join(', ')} dropped with no entry in docs/EVAL_REPORT.md ("- Baseline change <date> \`${file}\` <each dropped path> a -> b. Why: <reason>")`);
  }
  return problems;
}

function git(...a) { return execFileSync('git', a, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }); }
function baseRef() {
  const known = (r) => { try { git('rev-parse', '--verify', `${r}^{commit}`); return true; } catch { return false; } };   // a new branch's "before" is all zeros: not a commit
  if (process.argv[2]) return process.argv[2];
  if (process.env.BASELINE_BASE && known(process.env.BASELINE_BASE)) return process.env.BASELINE_BASE;
  try { return git('merge-base', 'HEAD', 'origin/main').trim(); } catch { return 'HEAD'; }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const ref = baseRef();
  const names = git('ls-files', 'fixtures').split('\n').filter((f) => /baseline.*\.json$/.test(f));
  const files = {};
  for (const f of names) {
    let base = null;
    try { base = JSON.parse(git('show', `${ref}:${f}`)); } catch { /* new file */ }
    files[f] = { base, cur: JSON.parse(fs.readFileSync(f, 'utf8')) };
  }
  let diff = '';
  try { diff = git('diff', ref, '--', 'docs/EVAL_REPORT.md'); } catch { /* no report change */ }
  const added = diff.split('\n').filter((l) => l.startsWith('+') && !l.startsWith('+++')).map((l) => l.slice(1));
  const problems = check(files, added);
  for (const p of problems) console.error(`baseline-guard: ${p}`);
  console.log(`baseline-guard: ${names.length} baselines against ${ref.slice(0, 10)}, ${problems.length} unexplained drop(s)`);
  process.exit(problems.length ? 1 : 0);
}
