// Connects each department account to its own mailbox on the local mail test server and allows it to send, so the department flows can send real messages.
//   node tools/dev/dept-flow/setup.mjs
import { openSession, passwordFor } from '../sales-flow/harness.mjs';

const MAP = [['operations@marsa.local', 'dept.operations', 'ops@marsa.local'], ['customs@marsa.local', 'dept.customs', 'customs@marsa.local'], ['transport@marsa.local', 'dept.transport', 'transport@marsa.local'], ['accounts@marsa.local', 'dept.accounts', 'accounts@marsa.local']];
for (const [email, key, box] of MAP) {
  const s = await openSession({ email, key });
  let mb = ((await s.api('GET', '/mailboxes')).body ?? []).find((m) => m.address === box);
  if (!mb || mb.status !== 'connected') {
    const r = await s.api('POST', '/mail/imap/connect', { email: box, preset: null, imap_host: '127.0.0.1', imap_port: 993, imap_security: 'tls', smtp_host: '127.0.0.1', smtp_port: 587, smtp_security: 'starttls', username: box, password: passwordFor(box), save_sent_copy: true });
    console.log(key, 'connect', r.status, JSON.stringify(r.body).slice(0, 160));
    mb = ((await s.api('GET', '/mailboxes')).body ?? []).find((m) => m.address === box);
  }
  if (mb) { await s.api('POST', '/mail/start', { include_days: 14 }); if (!mb.send_allowed) { const r = await s.api('POST', `/mailboxes/${mb.id}/allow-send`, {}); console.log(key, 'allow-send', r.status); } }
  console.log(`${key}: ${mb ? `${box} ${mb.status}` : 'NOT CONNECTED'}`);
  await s.close();
}
