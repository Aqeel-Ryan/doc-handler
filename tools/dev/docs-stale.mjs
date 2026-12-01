#!/usr/bin/env node
// Which notes may be out of date because the code they cite changed after the note did.
//
// There is no hand-kept map. A note "owns" every existing apps/, packages/, services/ or tools/ path it names in
// backticks (the same paths check-docs.mjs verifies). For each living note whose status is `current`:
//   - default:        list it when any owned path was committed after the note was (oldest drift first)
//   - --since <ref>:  list it when an owned path changed in <ref>..HEAD and the note itself did not
// Output is information, not a failure, unless --strict is given (exit 1 when anything is listed).
// Test files are ignored, and so is drift under --min-days (default 1).
// Usage: pnpm docs:stale [--since origin/main] [--strict] [--all] [--min-days N]   (--all also lists stale-status notes)
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
const git = (...a) => execFileSync('git', a, { cwd: root, encoding: 'utf8', maxBuffer: 1 << 28 }).trim();
const args = process.argv.slice(2);
const since = args.includes('--since') ? args[args.indexOf('--since') + 1] : null;
const strict = args.includes('--strict');
const all = args.includes('--all');
const minDays = args.includes('--min-days') ? Number(args[args.indexOf('--min-days') + 1]) : 1; // same-day commits are noise
const isTest = (p) => /(^|\/)(test|tests|__tests__)(\/|$)|\.(test|spec)\.[a-z]+$/.test(p); // a changed test rarely makes a note wrong

const notes = git('ls-files', 'docs').split('\n').filter((f) => f.endsWith('.md') && !f.startsWith('docs/archive/') && !f.startsWith('docs/records/') && !f.startsWith('docs/design/built/') && !f.includes('/ui-cleanup/'));
const GENERATED = new Set(['docs/reference/DOCUMENT-FIELDS.md', 'docs/reference/ENVIRONMENT.md', 'docs/EVAL_REPORT.md', 'docs/plans/OCR-BAKEOFF.md']);

function owned(text) {
  const body = text.replace(/^---\n[\s\S]*?\n---\n/, '');
  const set = new Set();
  for (const m of body.matchAll(/`([^`\n]+)`/g)) {
    if (/[<*{…]/.test(m[1])) continue;
    for (const p of m[1].matchAll(/(?:^|[\s(=])((?:apps|packages|services|tools)\/[\w./@-]+)/g)) {
      const x = p[1].replace(/[.,;:)]+$/, '').replace(/\/$/, '');
      if (fs.existsSync(path.join(root, x)) && !x.includes('node_modules')) set.add(x);
    }
  }
  return [...set];
}
const when = (paths, ...extra) => Number(git('log', '-1', '--format=%ct', ...extra, '--', ...paths) || 0);
const day = (t) => new Date(t * 1000).toISOString().slice(0, 10);

const out = [];
for (const f of notes) {
  const text = fs.readFileSync(path.join(root, f), 'utf8');
  const status = text.match(/^status:\s*(\S+)/m)?.[1];
  if ((status !== 'current' && !all) || GENERATED.has(f)) continue;
  const paths = owned(text);
  if (!paths.length) continue;
  if (since) {
    const changed = git('diff', '--name-only', `${since}...HEAD`, '--', ...paths).split('\n').filter((x) => x && !isTest(x));
    if (!changed.length || git('diff', '--name-only', `${since}...HEAD`, '--', f)) continue;
    out.push({ f, note: when([f]), code: when(changed), why: changed.slice(0, 4), more: Math.max(0, changed.length - 4) });
  } else {
    const noteT = when([f]);
    const newer = paths.filter((p) => !isTest(p) && when([p]) - noteT >= minDays * 86400);
    if (!newer.length) continue;
    out.push({ f, note: noteT, code: Math.max(...newer.map((p) => when([p]))), why: newer.slice(0, 4), more: Math.max(0, newer.length - 4) });
  }
}
out.sort((a, b) => (b.code - b.note) - (a.code - a.note));
if (!out.length) { console.log(since ? `docs-stale: no note cites code changed since ${since}` : 'docs-stale: no note is older than the code it cites'); process.exit(0); }
console.log(since ? `Notes whose cited code changed since ${since} and that were not touched:` : 'Notes older than the code they cite (note edited, code changed later):');
for (const o of out) console.log(`  ${o.f}  note ${day(o.note)}, code ${day(o.code)} (${Math.round((o.code - o.note) / 86400)}d)  ${o.why.join(', ')}${o.more ? ` +${o.more} more` : ''}`);
console.log(`\n${out.length} note(s). Read each against the code, then fix the note or add a "known-issues" line; touching the note without checking it defeats the point.`);
if (strict) process.exit(1);
