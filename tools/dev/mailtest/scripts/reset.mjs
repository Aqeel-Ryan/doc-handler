// pnpm mailtest:reset — wipe all mail, keep accounts and passwords.
import process from 'node:process';
import { requireDocker, composeOrDie, docker, waitForImap, USERS, readCredentials, inServer, sleep } from './lib.mjs';
requireDocker();
composeOrDie(['stop']);
composeOrDie(['rm', '-f']);
for (const v of ['marsa-mailtest_mail-data', 'marsa-mailtest_mail-state']) {
  const r = docker(['volume', 'rm', v]);
  if (r.status !== 0 && !/No such volume/.test(r.stderr)) { console.error(r.stderr); process.exit(1); }
}
composeOrDie(['up', '-d']);
if (!(await waitForImap())) { console.error('Server did not come back. docker logs marsa-mailtest-server'); process.exit(1); }
const creds = readCredentials();
for (const u of USERS) {
  let ok = false;
  for (let i = 0; i < 30 && !ok; i++) { ok = inServer(['doveadm', 'auth', 'test', u, creds[u]]).status === 0; if (!ok) await sleep(1000); }
  if (!ok) { console.error(`${u} cannot sign in after reset`); process.exit(1); }
}
console.log('All mail wiped; accounts and passwords kept. Disconnect and reconnect the mailbox in MARSA (its saved position no longer matches).');
