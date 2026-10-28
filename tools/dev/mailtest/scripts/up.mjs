// pnpm mailtest:up — certificates, passwords, containers, accounts. Safe to run again.
import fs from 'node:fs';
import process from 'node:process';
import { execFileSync } from 'node:child_process';
import {
  GEN, CRED_FILE, DMS_CONFIG, MODULE_DIR, USERS, PORTS, requireDocker, composeOrDie, inServer,
  waitForImap, randomPassword, readCredentials, sleep, docker,
} from './lib.mjs';
import { ensureCerts } from './certs.mjs';

requireDocker();

if (!fs.existsSync(`${MODULE_DIR}/node_modules/nodemailer`)) {
  console.log('Installing the module\'s own dependencies (tools/dev/mailtest/node_modules)…');
  execFileSync('pnpm', ['install', '--ignore-workspace', '--frozen-lockfile'], { cwd: MODULE_DIR, stdio: 'inherit' });
}

if (ensureCerts()) console.log('Made a local test certificate authority and a server certificate (tools/dev/mailtest/.generated/certs).');

fs.mkdirSync(DMS_CONFIG, { recursive: true });
const accountsFile = `${DMS_CONFIG}/postfix-accounts.cf`;
if (!fs.existsSync(accountsFile)) fs.writeFileSync(accountsFile, '');

// Passwords are made once and kept; `pnpm mailtest:credentials` prints them in your own terminal.
const existing = fs.existsSync(CRED_FILE) ? readCredentials() : {};
const creds = { ...existing };
for (const u of USERS) creds[u] ??= randomPassword();
fs.mkdirSync(GEN, { recursive: true, mode: 0o700 });
fs.writeFileSync(CRED_FILE, `# MARSA local mail test accounts. Test-only secrets; never commit.\n${USERS.map((u) => `${u}=${creds[u]}`).join('\n')}\n`, { mode: 0o600 });

// The mail server will not start without at least one account, so the accounts file is written first.
// Password hashes come from Dovecot itself (SHA512-CRYPT), using the same image the server runs.
const IMAGE = 'docker.io/mailserver/docker-mailserver:15.1.0';
const listed = new Set(fs.readFileSync(accountsFile, 'utf8').split('\n').map((l) => l.split('|')[0]).filter(Boolean));
const missing = USERS.filter((u) => !listed.has(u));
if (missing.length) {
  console.log('Preparing accounts (first run pulls the mail server image, a few minutes)…');
  const script = missing.map((u) => `printf '%s|%s\\n' '${u}' "$(doveadm pw -s SHA512-CRYPT -p '${creds[u]}')"`).join('\n');
  const r = docker(['run', '--rm', '-i', '--entrypoint', 'sh', IMAGE, '-s'], { input: script });
  if (r.status !== 0 || r.stdout.split('\n').filter(Boolean).length !== missing.length) { console.error(`Could not make password hashes: ${(r.stderr || '').replace(/\S*/g, (w) => (Object.values(creds).includes(w) ? '***' : w))}`); process.exit(1); }
  fs.appendFileSync(accountsFile, r.stdout);
}

console.log('Starting the mail server and the webmail…');
composeOrDie(['up', '-d']);

console.log('Waiting for IMAP over TLS on 127.0.0.1:993…');
if (!(await waitForImap())) {
  console.error('The mail server did not answer in time. Look at: docker logs marsa-mailtest-server');
  process.exit(1);
}

// New accounts are picked up by the server within a few seconds; wait until each one can sign in.
for (const u of USERS) {
  let ok = false;
  for (let i = 0; i < 30 && !ok; i++) {
    ok = inServer(['doveadm', 'auth', 'test', u, creds[u]]).status === 0;
    if (!ok) await sleep(1000);
  }
  if (!ok) { console.error(`${u} cannot sign in yet. Look at: docker logs marsa-mailtest-server`); process.exit(1); }
}

console.log(`
Mail test server is up (everything on 127.0.0.1 only).
  IMAP  127.0.0.1:${PORTS.imaps} (SSL/TLS)   or ${PORTS.imap} (STARTTLS)
  SMTP  127.0.0.1:${PORTS.smtps} (SSL/TLS)   or ${PORTS.submission} (STARTTLS)
  Webmail  http://127.0.0.1:${PORTS.webmail}
Passwords: pnpm mailtest:credentials   Next: pnpm mailtest:dev   Guide: tools/dev/mailtest/GUIDE.md`);
