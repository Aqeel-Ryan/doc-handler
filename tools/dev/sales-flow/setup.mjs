// Gets the app ready for the Sales flow test, once: Sales A's mailbox connected to the local mail server and allowed to send (sends go to the real recipient: the partner and customer mailboxes of the
// local mail test server), and three freight partners on the Ningbo to Hamad lane that answer from their own test mailboxes.
import { openSession, passwordFor } from './harness.mjs';

const s = await openSession({ email: 'sales@marsa.local', key: 'dept.sales' });
const me = await s.api('GET', '/me');
console.log('signed in as', me.body.user.email, me.body.user.role, me.body.departments);

// 1. The mailbox
const have = (await s.api('GET', '/mailboxes')).body ?? [];
let box = have.find((m) => m.address === 'sales.a@marsa.local' && m.status === 'connected');
if (!box) {
  const r = await s.api('POST', '/mail/imap/connect', { email: 'sales.a@marsa.local', preset: null, imap_host: '127.0.0.1', imap_port: 993, imap_security: 'tls', smtp_host: '127.0.0.1', smtp_port: 587, smtp_security: 'starttls', username: 'sales.a@marsa.local', password: passwordFor('sales.a@marsa.local'), save_sent_copy: true });
  console.log('connect:', r.status, JSON.stringify(r.body).slice(0, 300));
  box = ((await s.api('GET', '/mailboxes')).body ?? []).find((m) => m.address === 'sales.a@marsa.local');
}
console.log('mailbox:', box ? `${box.id} ${box.status} send_allowed=${box.send_allowed}` : 'NOT CONNECTED');

// Start reading (the last 14 days, so mail already in the mailbox counts)
if (box) console.log('start:', JSON.stringify((await s.api('POST', '/mail/start', { include_days: 14 })).body));
// 2. Allow sending (Sandbox on: it goes to the Owner's mailbox)
if (box && !box.send_allowed) { const r = await s.api('POST', `/mailboxes/${box.id}/allow-send`, {}); console.log('allow-send:', r.status, JSON.stringify(r.body).slice(0, 200)); }

// 3. Three freight partners on Ningbo -> Hamad, each answering from its own test mailbox
const csv = [
  'partner,email,kind,country,origin_country,origin_port,destination_country,destination_port,mode',
  'Doha Gulfbridge Shipping,rates@gulfbridge.test,overseas_agent,QA,CN,Ningbo,QA,Hamad,FCL',
  'Jebel Crest Freight,rates@jebelcrest.test,shipping_line,AE,CN,Ningbo,QA,Hamad,FCL',
  'Najd Meridian Logistics,rates@najdmeridian.test,overseas_agent,SA,CN,Ningbo,QA,Hamad,FCL',
  '',
].join('\n');
const imp = await s.api('POST', '/partners/import', { csv });
console.log('partners:', imp.status, JSON.stringify(imp.body).slice(0, 300));
await s.close();
