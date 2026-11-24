/* global setTimeout */
// pnpm mailtest:dev — the normal dev commands (API, worker, web), unchanged, with the local test CA trusted.
// Certificate and hostname checks in MARSA stay fully on: the CA is simply added to Node's trusted list for
// these processes (NODE_EXTRA_CA_CERTS). Any environment you pass in (e.g. MAIL_SYNC_SECONDS=20) is kept.
import fs from 'node:fs';
import process from 'node:process';
import { spawn } from 'node:child_process';
import { CA_FILE, REPO_ROOT } from './lib.mjs';

if (!fs.existsSync(CA_FILE)) { console.error('No test CA yet. Run: pnpm mailtest:up'); process.exit(1); }
// The test server does not check senders (no SPF, DKIM or DMARC), so MARSA would call every sender unverified. Scripts that play a real provider (tools/dev/sales-flow) stamp an
// Authentication-Results header with this server name, and MARSA is told to believe that name, exactly as it believes Gmail's or Outlook's own.
const env = { ...process.env, NODE_EXTRA_CA_CERTS: CA_FILE, TRUSTED_AUTH_SERVERS: process.env.TRUSTED_AUTH_SERVERS ?? 'mail.marsa.local' };
const procs = ['dev:api', 'dev:worker', 'dev:web'].map((script) => {
  const p = spawn('pnpm', [script], { cwd: REPO_ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
  const tag = script.replace('dev:', '').padEnd(6);
  for (const stream of [p.stdout, p.stderr]) stream.on('data', (d) => { for (const l of String(d).split('\n')) if (l.trim()) console.log(`[${tag}] ${l}`); });
  p.on('exit', (code) => { console.log(`[${tag}] exited (${code})`); stop(); });
  return p;
});
let stopping = false;
function stop() {
  if (stopping) return;
  stopping = true;
  for (const p of procs) p.kill('SIGTERM');
  setTimeout(() => process.exit(0), 1500);
}
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
console.log(`Starting API, worker and web with the test CA trusted (${CA_FILE}). Ctrl-C stops all three.`);
