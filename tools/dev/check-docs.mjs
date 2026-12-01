#!/usr/bin/env node
// Docs gate: fails when a note says something the repository can show is false.
// Wired into `pnpm lint`. Plan and reasons: docs/guides/docs-gate.md.
//
// Checks (A = every living note outside docs/archive, B = records are only dated snapshots, so they skip 4-8):
//   1 frontmatter     type, status, summary present, in that order; status valid; archive/ <=> archived
//   2 wikilinks       every [[target]] resolves from the vault root
//   3 reachability    every note outside docs/archive is linked from docs/README.md
//   4 code paths      every `apps|packages|services|tools/...` path in backticks exists
//   5 commands        every `pnpm <script>` in backticks or a code block names a real script
//   6 env vars        every `UPPER_SNAKE` in backticks exists in code or .env.example; every .env.example name is documented
//   7 decisions       every D-nn cited in a living note or in code exists in docs/reference/DECISIONS.md
//   8 migrations      every migration number or file a living note names exists
//   9 generated       docs/reference/ENVIRONMENT.md equals what `pnpm docs:env` writes from .env.example
//
// A false positive is a recorded decision, not a skipped check: add it to tools/dev/check-docs.allow.json with a reason.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { buildEnvDoc, ENV_DOC } from './env-doc.mjs';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
const git = (...a) => execFileSync('git', a, { cwd: root, encoding: 'utf8', maxBuffer: 1 << 28 }).split('\n').filter(Boolean);
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
const exists = (f) => fs.existsSync(path.join(root, f));

const allow = JSON.parse(read('tools/dev/check-docs.allow.json'));
const allowed = (check, what) => (allow[check] ?? []).some((e) => e.value === what);
const problems = [];
const used = new Set();
function fail(check, file, line, msg, key) {
  if (key !== undefined && allowed(check, key)) { used.add(`${check}:${key}`); return; }
  problems.push(`${file}${line ? `:${line}` : ''}: [${check}] ${msg}`);
}

const tracked = git('ls-files', '--cached', '--others', '--exclude-standard').filter(exists);
const notes = tracked.filter((f) => f.endsWith('.md') && !f.includes('node_modules/'));
const docNotes = notes.filter((f) => f.startsWith('docs/'));
const living = docNotes.filter((f) => !f.startsWith('docs/archive/') && !f.startsWith('docs/design/built/'));
const prose = living.filter((f) => !f.startsWith('docs/records/')); // checks 4-8
const noteIds = new Set(notes.map((f) => f.slice(0, -3)));

const lineOf = (text, idx) => text.slice(0, idx).split('\n').length;
function strip(text) { // frontmatter off, same line count
  const m = text.match(/^---\n[\s\S]*?\n---\n/);
  return m ? '\n'.repeat(m[0].split('\n').length - 1) + text.slice(m[0].length) : text;
}

// 1 frontmatter -------------------------------------------------------------
const ORDER = ['type', 'status', 'summary', 'known-issues', 'aliases', 'tags'];
const STATUS = ['current', 'stale', 'archived'];
for (const f of docNotes.filter((n) => !n.startsWith('docs/design/built/') && !n.includes('/ui-cleanup/'))) {
  const t = read(f);
  const m = t.match(/^---\n([\s\S]*?)\n---\n/);
  if (!m) { fail('frontmatter', f, 1, 'no frontmatter', f); continue; }
  const keys = [...m[1].matchAll(/^([a-z-]+):/gm)].map((x) => x[1]);
  for (const k of ['type', 'status', 'summary']) if (!keys.includes(k)) fail('frontmatter', f, 1, `missing "${k}"`, `${f}:${k}`);
  const idx = keys.filter((k) => ORDER.includes(k)).map((k) => ORDER.indexOf(k));
  if (idx.some((v, i) => i && v < idx[i - 1])) fail('frontmatter', f, 1, `keys out of order (want ${ORDER.join(', ')})`, `${f}:order`);
  const status = m[1].match(/^status:\s*(\S+)/m)?.[1];
  if (status && !STATUS.includes(status)) fail('frontmatter', f, 1, `status "${status}" is not ${STATUS.join(' / ')}`, `${f}:status`);
  if (f.startsWith('docs/archive/') !== (status === 'archived')) fail('frontmatter', f, 1, 'archived <=> lives in docs/archive/', `${f}:archive`);
}

// 2 wikilinks ---------------------------------------------------------------
const links = new Map(); // note -> Set(target)
for (const f of notes.filter((n) => !n.includes('node_modules/'))) {
  if (!f.startsWith('docs/') && f !== 'README.md') continue;
  const text = read(f);
  const set = new Set();
  for (const m of text.matchAll(/\[\[([^\]|#\\]+)(?:#[^\]|\\]*)?(?:\\?\|[^\]]*)?\]\]/g)) {
    const target = m[1].trim();
    set.add(target);
    if (target === 'README' && f !== 'README.md' && !f.endsWith('/README.md')) { /* root README is the only bare one */ }
    if (!noteIds.has(target) && !exists(target) && !exists(`${target}.md`)) fail('wikilinks', f, lineOf(text, m.index), `[[${target}]] does not resolve from the vault root`, target);
  }
  links.set(f, set);
}

// 3 reachability ------------------------------------------------------------
const indexLinks = links.get('docs/README.md') ?? new Set();
for (const f of living) {
  if (f === 'docs/README.md') continue;
  const id = f.slice(0, -3);
  const reached = indexLinks.has(id) || (f.endsWith('/README.md') && indexLinks.has(id));
  if (!reached) fail('reachability', f, 1, 'not linked from docs/README.md', f);
}

// 4-8 need code facts -------------------------------------------------------
const pkgJson = tracked.filter((f) => f.endsWith('package.json') && !f.includes('node_modules/'));
const scripts = new Set();
for (const p of pkgJson) { try { for (const s of Object.keys(JSON.parse(read(p)).scripts ?? {})) scripts.add(s); } catch { /* skip */ } }
const PNPM_BUILTIN = new Set(['exec', 'install', 'i', 'add', 'remove', 'rm', 'up', 'update', 'run', 'dlx', 'audit', 'store', 'why', 'ls', 'list', 'outdated', 'rebuild', 'prune', 'fetch', 'link', 'unlink', 'patch', 'import', 'init', 'env', 'config', 'root', 'bin', 'approve-builds', 'deploy', 'publish', 'pack', 'create', 'self-update', 'setup', 'start', 'test', 'dedupe', 'licenses', 'doctor', 'cache']);

const codeFiles = tracked.filter((f) => !f.startsWith('docs/') && !/\.(png|jpe?g|webp|gif|ico|pdf|sqlite|woff2?|jsonl?|lock|svg|zip|gz|tgz)$/.test(f) && f !== 'pnpm-lock.yaml' && !f.startsWith('test-corpus') && !f.startsWith('fixtures/') && !f.startsWith('graphify-out/') && !f.startsWith('.claude/'));
const codeText = new Map();
let codeBlob = '';
for (const f of codeFiles) { try { const t = read(f); if (t.length < 2_000_000) { codeText.set(f, t); codeBlob += `\n${t}`; } } catch { /* binary */ } }

const decisions = new Set([...read('docs/reference/DECISIONS.md').matchAll(/^(?:#{2,4}\s+|\s*[-*]\s+\*\*)(D-\d+)/gm)].map((m) => m[1]));
const migrations = tracked.filter((f) => /^packages\/db\/migrations\/\d{4}_.+\.sql$/.test(f)).map((f) => path.basename(f));
const migNums = new Set(migrations.map((m) => m.slice(0, 4)));
const migNames = new Set(migrations.map((m) => m.replace(/\.sql$/, '').replace(/\.rollback$/, '')));
const envExample = exists('.env.example') ? read('.env.example') : '';
const envNames = new Set([...envExample.matchAll(/^\s*#?\s*([A-Z][A-Z0-9_]{2,})=/gm)].map((m) => m[1]));
const documentedEnv = new Set();

for (const f of prose) {
  const text = strip(read(f));
  // inline code spans and fenced blocks
  const spans = [];
  for (const m of text.matchAll(/```[^\n]*\n([\s\S]*?)```/g)) spans.push({ s: m[1], at: m.index, block: true });
  const noBlocks = text.replace(/```[^\n]*\n[\s\S]*?```/g, (x) => ' '.repeat(x.length).replace(/ /g, (_, i) => (x[i] === '\n' ? '\n' : ' ')));
  for (const m of noBlocks.matchAll(/`([^`\n]+)`/g)) spans.push({ s: m[1], at: m.index, block: false });

  for (const { s, at, block } of spans) {
    const line = lineOf(text, at);
    if (!block) {
      // 4 code paths
      for (const m of s.matchAll(/(?:^|[\s(=])((?:apps|packages|services|tools)\/[\w./@-]+)/g)) {
        let p = m[1].replace(/[.,;:)]+$/, '');
        if (/[<*{]/.test(s) || s.includes('…')) continue;
        if (!exists(p) && !exists(p.replace(/\/$/, ''))) fail('code-paths', f, line, `\`${p}\` does not exist`, p);
      }
      // 6 env vars (inline only)
      if (/^[A-Z][A-Z0-9]*(_[A-Z0-9]+)+$/.test(s.trim())) {
        const v = s.trim();
        documentedEnv.add(v);
        if (!envNames.has(v) && !new RegExp(`\\b${v}\\b`).test(codeBlob)) fail('env-vars', f, line, `\`${v}\` is not in .env.example or in any code`, v);
      }
    }
    // 5 commands
    for (const m of s.matchAll(/(?:^|[\s;&|(`$])pnpm\s+((?:(?:-F|--filter)\s+\S+\s+|-r\s+|--recursive\s+)*)(?:run\s+)?([a-z][\w:.-]*)/g)) {
      const name = m[2];
      if (PNPM_BUILTIN.has(name) && !(m[0].includes(' run '))) continue;
      if (!scripts.has(name)) fail('commands', f, line, `\`pnpm ${name}\` is not a script in any package.json`, name);
    }
  }
  // 7 decisions
  for (const m of noBlocks.matchAll(/\bD-(\d{1,3})\b/g)) {
    const id = `D-${m[1].padStart(2, '0')}`;
    if (!decisions.has(id) && !decisions.has(`D-${m[1]}`)) fail('decisions', f, lineOf(text, m.index), `${m[0]} is not in DECISIONS.md`, m[0]);
  }
  // 8 migrations
  for (const m of text.matchAll(/\bmigrations?\s+(\d{4})(?:\s*(?:to|-|–|and|,)\s*(\d{4}))?|\b(0\d{3}_[a-z0-9_]+)\b/gi)) {
    const line = lineOf(text, m.index);
    if (m[3]) { if (!migNames.has(m[3])) fail('migrations', f, line, `migration file ${m[3]} does not exist`, m[3]); continue; }
    for (const n of [m[1], m[2]].filter(Boolean)) if (!migNums.has(n)) fail('migrations', f, line, `migration ${n} does not exist`, n);
  }
}
// 6 reverse: every .env.example name is documented somewhere in a living note
const livingBlob = living.map(read).join('\n');
for (const v of envNames) {
  if (!new RegExp(`\\b${v}\\b`).test(livingBlob)) fail('env-vars', '.env.example', 0, `${v} is not documented in any living note`, `undocumented:${v}`);
}
// 7 code comments citing D-numbers
for (const [f, t] of codeText) {
  if (!/\.(ts|tsx|mjs|mts|sql|yml|yaml)$/.test(f) || f.startsWith('packages/db/migrations/')) continue;
  // only comments: a test may use a made-up declaration number that looks like a D-number
  t.split('\n').forEach((ln, i) => {
    const c = ln.match(/(?:\/\/|--|^\s*\*|^\s*\/\*|#\s)(.*)$/);
    if (!c) return;
    for (const m of c[1].matchAll(/\bD-(\d{1,3})\b/g)) {
      const id = `D-${m[1].padStart(2, '0')}`;
      if (!decisions.has(id) && !decisions.has(`D-${m[1]}`)) fail('decisions', f, i + 1, `${m[0]} is cited in code but is not in DECISIONS.md`, `${f}:${m[0]}`);
    }
  });
}

// 9 generated env note
if (!exists(ENV_DOC) || read(ENV_DOC) !== buildEnvDoc()) fail('generated', ENV_DOC, 0, 'differs from .env.example: run `pnpm docs:env`', ENV_DOC);

// allowlist hygiene: an entry that no longer matches anything, or has no reason, is itself a failure
for (const [check, entries] of Object.entries(allow)) {
  for (const e of entries) {
    if (!e.reason || e.reason.length < 8) problems.push(`tools/dev/check-docs.allow.json: [allowlist] ${check}:${e.value} has no reason`);
    if (!used.has(`${check}:${e.value}`)) problems.push(`tools/dev/check-docs.allow.json: [allowlist] ${check}:${e.value} no longer matches anything; remove it`);
  }
}

if (problems.length) {
  console.error(`check-docs: ${problems.length} problem(s)\n${problems.join('\n')}`);
  process.exit(1);
}
console.log(`check-docs: ${living.length} living notes OK`);
