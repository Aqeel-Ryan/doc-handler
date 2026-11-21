#!/usr/bin/env node
// Dependency gate (CI: .github/workflows/security.yml). Runs `pnpm audit --prod --json` and fails on any HIGH or CRITICAL advisory that is not listed in docs/records/AUDIT-ACCEPTED.json,
// so a new vulnerable dependency stops the build while the known, scheduled ones do not hide it. An accepted entry is a debt with a reason, not an approval. Also fails when an accepted
// entry no longer appears (it was fixed: remove it, so the list only ever shrinks).
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';

export function gate(advisories, accepted) {
  const bad = advisories.filter((a) => a.severity === 'high' || a.severity === 'critical');
  const known = new Set(accepted.map((a) => a.id));
  const present = new Set(bad.map((a) => a.github_advisory_id));
  return {
    unaccepted: bad.filter((a) => !known.has(a.github_advisory_id)).map((a) => `${a.severity} ${a.module_name}: ${a.title} (fixed in ${a.patched_versions}) ${a.github_advisory_id}`),
    stale: accepted.filter((a) => !present.has(a.id)).map((a) => `${a.package} ${a.id}`),
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  let out;
  try { out = execFileSync('pnpm', ['audit', '--prod', '--json'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }); }
  catch (e) { out = e.stdout; }   // pnpm audit exits 1 when it finds anything
  const advisories = Object.values(JSON.parse(out).advisories ?? {});
  const accepted = JSON.parse(fs.readFileSync(new URL('../../docs/records/AUDIT-ACCEPTED.json', import.meta.url), 'utf8')).accepted;
  const r = gate(advisories, accepted);
  for (const u of r.unaccepted) console.error(`audit-gate: NEW ${u}`);
  for (const s of r.stale) console.error(`audit-gate: fixed, remove from AUDIT-ACCEPTED.json: ${s}`);
  console.log(`audit-gate: ${advisories.length} advisories, ${accepted.length} accepted debts, ${r.unaccepted.length} new high/critical, ${r.stale.length} stale`);
  process.exit(r.unaccepted.length || r.stale.length ? 1 : 0);
}
