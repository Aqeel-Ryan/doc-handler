#!/usr/bin/env node
// CI gate for SPEC §2: fails on any cross-module deep import, independent of ESLint config.
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
const MODULES = ['module-consistency', 'module-requirements', 'module-tracking', 'module-workflow', 'platform', 'agent', 'channels'];
const violations = [];

function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (['node_modules', '.next', 'dist'].includes(e.name)) continue;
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
  const isTest = file.includes(`${path.sep}test${path.sep}`);
  const src = fs.readFileSync(file, 'utf8');
  for (const m of src.matchAll(/(?:import|export)[^'"]*?from\s+['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)/g)) {
    const spec = m[1] ?? m[2];
    for (const mod of MODULES) {
      if (owner === mod && isTest) continue;
      if (spec.startsWith(`@marsa/${mod}/`)) violations.push(`${path.relative(root, file)}: deep import "${spec}"`);
      if (spec.startsWith('.')) {
        const target = path.relative(root, path.resolve(path.dirname(file), spec)).split(path.sep);
        if (target[0] === 'packages' && target[1] === mod && owner !== mod) {
          violations.push(`${path.relative(root, file)}: relative import into ${mod} ("${spec}")`);
        }
      }
    }
    if ((owner === 'kernel' || owner === 'platform') && /@marsa\/(module-|agent\b)|packages\/(module-|agent\/)/.test(spec)) violations.push(`${path.relative(root, file)}: ${owner} imports a module ("${spec}")`);
  }
}

for (const d of ['packages', 'apps', 'tools']) if (fs.existsSync(path.join(root, d))) walk(path.join(root, d));
if (violations.length) {
  console.error(`Module boundary violations (${violations.length}):\n  ${violations.join('\n  ')}`);
  process.exit(1);
}
console.log('module boundaries: ok');
