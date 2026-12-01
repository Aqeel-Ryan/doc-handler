/* global setTimeout, clearTimeout */
// Shared helpers for the mail test module. Nothing here imports from the MARSA app.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import net from 'node:net';
import tls from 'node:tls';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { execFileSync, spawnSync } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';

export { sleep };
export const MODULE_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const REPO_ROOT = path.resolve(MODULE_DIR, '..', '..');
export const GEN = path.join(MODULE_DIR, '.generated');
export const CERT_DIR = path.join(GEN, 'certs');
export const CA_FILE = path.join(CERT_DIR, 'ca.crt');
export const CRED_FILE = path.join(GEN, 'credentials.env');
export const DMS_CONFIG = path.join(GEN, 'dms-config');
export const COMPOSE_FILE = path.join(MODULE_DIR, 'docker-compose.mailtest.yml');
export const SERVER = 'marsa-mailtest-server';

/** Host ports (all bound to 127.0.0.1). */
export const PORTS = { imaps: 993, imap: 143, smtps: 465, submission: 587, webmail: 8025 };

export const USERS = [
  'owner@marsa.local', 'sales.a@marsa.local', 'sales.b@marsa.local',
  'customer@client.test', 'shipper@shipper.test', 'agent@forwarder.test',
  // Three freight partners for the Sales flow test: each answers a rate request from its own address.
  'rates@gulfbridge.test', 'rates@jebelcrest.test', 'rates@najdmeridian.test',
  // One mailbox per department that sends mail, for the department flow tests (Documentation and Operations share one, as they do in the app).
  'ops@marsa.local', 'customs@marsa.local', 'transport@marsa.local', 'accounts@marsa.local',
  // A haulier and a supplier that answer Transport and Accounts.
  'dispatch@haulier.test', 'billing@supplier.test',
  // More customers, so each run of the Sales flow test has a customer MARSA has not met (the same customer asking the same thing twice is flagged a duplicate).
  'customer2@client.test', 'customer3@client.test', 'customer4@client.test', 'customer5@client.test', 'customer6@client.test', 'customer7@client.test', 'customer8@client.test',
];

/** "sales.a" -> sales.a@marsa.local, "customer" -> customer@client.test; full addresses pass through. */
export function resolveAddress(name) {
  const n = String(name ?? '').trim().toLowerCase();
  if (n.includes('@')) return n;
  const hit = USERS.find((u) => u.split('@')[0] === n);
  if (!hit) throw new Error(`Unknown mailbox "${name}". Known: ${USERS.join(', ')}`);
  return hit;
}

// Docker Desktop puts its CLI here; a non-login shell may not have it on PATH.
const dockerBin = path.join(os.homedir(), '.docker', 'bin');
if (!process.env.PATH?.split(path.delimiter).includes(dockerBin)) process.env.PATH = `${process.env.PATH}${path.delimiter}${dockerBin}`;

export function docker(args, opts = {}) {
  return spawnSync('docker', args, { encoding: 'utf8', ...opts });
}
export function compose(args, opts = {}) {
  return spawnSync('docker', ['compose', '-p', 'marsa-mailtest', '-f', COMPOSE_FILE, ...args], { encoding: 'utf8', cwd: MODULE_DIR, ...opts });
}
export function composeOrDie(args) {
  const r = compose(args, { stdio: 'inherit' });
  if (r.status !== 0) { console.error(`docker compose ${args.join(' ')} failed`); process.exit(r.status ?? 1); }
}
export function dockerRunning() {
  const r = docker(['info', '--format', '{{.ServerVersion}}']);
  return r.status === 0;
}
export function requireDocker() {
  if (!dockerRunning()) { console.error('Docker is not running. Start Docker Desktop, wait for it to say "running", then try again.'); process.exit(1); }
}
export function containerState() {
  const r = docker(['inspect', '-f', '{{.State.Status}}', SERVER]);
  return r.status === 0 ? r.stdout.trim() : 'absent';
}
/** Run a command inside the mail server container. */
export function inServer(args, opts = {}) {
  return docker(['exec', ...(opts.stdin ? ['-i'] : []), SERVER, ...args], { encoding: 'utf8', input: opts.stdin });
}

export function readCredentials() {
  if (!fs.existsSync(CRED_FILE)) throw new Error('No credentials yet. Run: pnpm mailtest:up');
  const out = {};
  for (const line of fs.readFileSync(CRED_FILE, 'utf8').split('\n')) {
    const m = line.match(/^([^#=\s]+@[^=\s]+)=(.+)$/);
    if (m) out[m[1]] = m[2];
  }
  return out;
}
export function passwordFor(addr) {
  const p = readCredentials()[addr];
  if (!p) throw new Error(`No password for ${addr}`);
  return p;
}

/** Wait until the IMAPS port answers with a greeting over verified TLS. */
export async function waitForImap(timeoutMs = 180_000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const ok = await new Promise((resolve) => {
      const ca = fs.readFileSync(CA_FILE);
      const s = tls.connect({ host: '127.0.0.1', port: PORTS.imaps, ca, minVersion: 'TLSv1.2' });
      const t = setTimeout(() => { s.destroy(); resolve(false); }, 4000);
      s.once('data', (d) => { clearTimeout(t); s.destroy(); resolve(/^\* OK/.test(d.toString())); });
      s.once('error', () => { clearTimeout(t); resolve(false); });
    });
    if (ok) return true;
    await sleep(2000);
  }
  return false;
}

export function portOpen(port, host = '127.0.0.1') {
  return new Promise((resolve) => {
    const s = net.connect({ host, port });
    const t = setTimeout(() => { s.destroy(); resolve(false); }, 1500);
    s.once('connect', () => { clearTimeout(t); s.destroy(); resolve(true); });
    s.once('error', () => { clearTimeout(t); resolve(false); });
  });
}

export function randomPassword() {
  return crypto.randomBytes(15).toString('base64url');
}

/** Minimal "--key value" parser. Repeated keys become arrays; a flag with no value is true. */
export function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) { out._.push(a); continue; }
    const key = a.slice(2);
    const next = argv[i + 1];
    const val = next === undefined || next.startsWith('--') ? true : (i++, next);
    out[key] = key in out ? [].concat(out[key], val) : val;
  }
  return out;
}
export function many(v) { return v === undefined ? [] : [].concat(v); }

export function openssl(args, input) {
  return execFileSync('openssl', args, { encoding: 'utf8', input, stdio: ['pipe', 'pipe', 'pipe'] });
}
