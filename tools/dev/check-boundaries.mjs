#!/usr/bin/env node
// CI gate: nothing imports the old repo or an @marsa/* package; kernel and db import no app; the web app imports no server package.
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
const violations = [];
function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (['node_modules', '.next', 'dist', '.results', '.report', '.logs'].includes(e.name)) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p);
    else if (/\.(ts|tsx|mts|mjs)$/.test(e.name)) check(p);
  }
}
function ownerOf(file) {
  const rel = path.relative(root, file).split(path.sep);
  return rel[0] === 'packages' ? rel[1] : rel[0] === 'apps' ? `app:${rel[1]}` : rel[0];
}
function check(file) {
  const owner = ownerOf(file);
  const src = fs.readFileSync(file, 'utf8');
  for (const m of src.matchAll(/(?:import|export)[^'"]*?from\s+['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)/g)) {
    const spec = m[1] ?? m[2];
    if (/NewGenOS|^@marsa\//.test(spec)) violations.push(`${path.relative(root, file)}: imports the old system ("${spec}")`);
    if ((owner === 'kernel' || owner === 'db') && /^@spot\/(api|web|worker|access|mail)/.test(spec)) violations.push(`${path.relative(root, file)}: ${owner} imports "${spec}"`);
    if (owner === 'app:web' && /^@spot\/(db|access|mail|kernel|signals)/.test(spec) && !/\/test\//.test(file)) violations.push(`${path.relative(root, file)}: the web app talks to the API only, not "${spec}"`);
  }
}
for (const d of ['packages', 'apps', 'tools', 'e2e']) if (fs.existsSync(path.join(root, d))) walk(path.join(root, d));
if (violations.length) { console.error(`Boundary violations (${violations.length}):\n  ${violations.join('\n  ')}`); process.exit(1); }
console.log('boundaries: ok');
