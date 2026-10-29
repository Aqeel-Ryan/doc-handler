// pnpm mailtest:status
import fs from 'node:fs';
import { dockerRunning, containerState, portOpen, PORTS, USERS, inServer, CA_FILE, CRED_FILE, docker } from './lib.mjs';

if (!dockerRunning()) { console.log('Docker: not running (start Docker Desktop)'); process.exit(0); }
console.log('Docker: running');
const state = containerState();
console.log(`Mail server container: ${state}`);
const web = docker(['inspect', '-f', '{{.State.Status}}', 'marsa-mailtest-webmail']);
console.log(`Webmail container: ${web.status === 0 ? web.stdout.trim() : 'absent'}`);
for (const [name, port] of Object.entries(PORTS)) console.log(`  ${name.padEnd(10)} 127.0.0.1:${port}  ${(await portOpen(port)) ? 'open' : 'closed'}`);
console.log(`Certificates: ${fs.existsSync(CA_FILE) ? 'made' : 'not made yet'}   Credentials file: ${fs.existsSync(CRED_FILE) ? 'present' : 'not made yet'}`);
if (state === 'running') {
  for (const u of USERS) {
    const r = inServer(['doveadm', 'mailbox', 'status', '-u', u, 'messages unseen uidvalidity', 'INBOX']);
    console.log(`  ${u.padEnd(24)} ${r.status === 0 ? r.stdout.trim().replace(/\s+/g, ' ') : '(no mailbox yet)'}`);
  }
}
