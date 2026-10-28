// pnpm mailtest:recreate-mailbox <user>
// Deletes the user's mailbox (account and all mail) and creates it again with the same password.
// The new mailbox gets a new UIDVALIDITY, which is what a real "mailbox was rebuilt" looks like to a client.
import process from 'node:process';
import { requireDocker, inServer, resolveAddress, passwordFor, sleep } from './lib.mjs';

requireDocker();
if (!process.argv[2]) { console.error('usage: pnpm mailtest:recreate-mailbox <user>   e.g. sales.a'); process.exit(2); }
const user = resolveAddress(process.argv[2]);
const pw = passwordFor(user);
const validity = () => {
  const r = inServer(['doveadm', 'mailbox', 'status', '-u', user, 'uidvalidity', 'INBOX']);
  return r.status === 0 ? r.stdout.match(/uidvalidity=(\d+)/)?.[1] ?? '' : '(none)';
};
const before = validity();
const del = inServer(['setup', 'email', 'del', '-y', user]);
if (del.status !== 0) { console.error(`Could not delete ${user}: ${del.stderr || del.stdout}`); process.exit(1); }
// Make sure the old mail is really gone (older versions keep the folder).
const [local, domain] = user.split('@');
inServer(['sh', '-c', `rm -rf "/var/mail/${domain}/${local}"`]);
await sleep(3000);
const add = inServer(['setup', 'email', 'add', user, pw]);
if (add.status !== 0) { console.error(`Could not create ${user} again: ${(add.stderr || add.stdout).replace(pw, '***')}`); process.exit(1); }
let ok = false;
for (let i = 0; i < 40 && !ok; i++) { ok = inServer(['doveadm', 'auth', 'test', user, pw]).status === 0; if (!ok) await sleep(1000); }
if (!ok) { console.error(`${user} cannot sign in again`); process.exit(1); }
// A mailbox exists on disk only after first use; touching INBOX through Dovecot creates it with a new UIDVALIDITY.
inServer(['doveadm', 'mailbox', 'create', '-u', user, 'INBOX']);
await sleep(500);
console.log(`Mailbox ${user} recreated. UIDVALIDITY ${before || '(none)'} -> ${validity()}`);
