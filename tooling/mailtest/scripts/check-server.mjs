/* global setTimeout */
// Checks the test server itself (not MARSA): TLS is verified, authentication is required, mail is delivered
// between domains, Sent behaves normally. Prints PASS/FAIL lines. Never prints a password.
import fs from 'node:fs';
import net from 'node:net';
import tls from 'node:tls';
import process from 'node:process';
import nodemailer from 'nodemailer';
import { CA_FILE, PORTS, USERS, passwordFor, inServer, sleep } from './lib.mjs';
import { sendMail } from './send.mjs';

const results = [];
const check = (name, ok, detail = '') => { results.push([name, ok, detail]); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`); };
const ca = fs.readFileSync(CA_FILE);

/** Opens TLS, reads the greeting; resolves { socket, error }. */
function tlsOpen(opts) {
  return new Promise((resolve) => {
    const s = tls.connect({ host: '127.0.0.1', port: PORTS.imaps, minVersion: 'TLSv1.2', ...opts });
    s.once('secureConnect', () => resolve({ socket: s }));
    s.once('error', (e) => resolve({ error: e.code ?? e.message }));
  });
}
function talk(socket, lines) {
  return new Promise((resolve) => {
    let buf = '';
    socket.on('data', (d) => { buf += d.toString(); });
    (async () => {
      for (const l of lines) {
        socket.write(`${l}\r\n`);
        const tag = l.split(' ')[0];
        // Dovecot delays a failed login by about 2 s, so wait for the tagged reply.
        for (let i = 0; i < 50 && !new RegExp(`^${tag} (OK|NO|BAD)`, 'm').test(buf); i++) await sleep(100);
      }
      socket.end();
      setTimeout(() => resolve(buf), 200);
    })();
  });
}

// TLS
let r = await tlsOpen({ ca });
check('IMAPS 993 certificate verifies with the test CA for 127.0.0.1', !!r.socket); r.socket?.destroy();
r = await tlsOpen({ ca, servername: 'localhost', checkServerIdentity: (_h, c) => tls.checkServerIdentity('localhost', c) });
check('… and for the name localhost', !!r.socket); r.socket?.destroy();
r = await tlsOpen({ ca, servername: 'wrong.example', checkServerIdentity: (_h, c) => tls.checkServerIdentity('wrong.example', c) });
check('a wrong hostname is refused', !!r.error, r.error); r.socket?.destroy();
r = await tlsOpen({});
check('without the test CA the certificate is refused', !!r.error, r.error); r.socket?.destroy();

// IMAP STARTTLS port and plaintext login refused
const plain = net.connect({ host: '127.0.0.1', port: PORTS.imap });
await new Promise((res) => plain.once('connect', res));
const out = await talk(plain, ['a1 CAPABILITY', 'a2 LOGIN owner@marsa.local wrong']);
check('IMAP 143 offers STARTTLS and refuses plaintext LOGIN', /STARTTLS/.test(out) && /LOGINDISABLED/.test(out) && !/a2 OK/.test(out));

// Authentication enabled
const owner = 'owner@marsa.local';
const bad = await tlsOpen({ ca });
const outBad = await talk(bad.socket, [`a1 LOGIN ${owner} not-the-password`]);
check('IMAP wrong password is rejected', /a1 NO/.test(outBad) && /AUTHENTICATIONFAILED/i.test(outBad));
const good = await tlsOpen({ ca });
const outGood = await talk(good.socket, [`a1 LOGIN ${owner} ${passwordFor(owner)}`, 'a2 LIST "" "*" RETURN (SPECIAL-USE)', 'a3 LOGOUT']);
check('IMAP right password is accepted', /a1 OK/.test(outGood));
const sentLine = outGood.match(/\* LIST \([^)]*\\Sent[^)]*\)[^\r]*/)?.[0] ?? '';
check('Sent folder is listed with the \\Sent special-use flag', !!sentLine, sentLine);

// SMTP authentication required and TLS required
const noAuth = nodemailer.createTransport({ host: '127.0.0.1', port: PORTS.submission, secure: false, requireTLS: true, tls: { ca } });
let err = null; try { await noAuth.sendMail({ from: owner, to: 'sales.a@marsa.local', subject: 'x', text: 'x' }); } catch (e) { err = e.responseCode ?? e.code; }
check('SMTP submission without signing in is refused', !!err, String(err));
const noTls = nodemailer.createTransport({ host: '127.0.0.1', port: PORTS.submission, secure: false, ignoreTLS: true, auth: { user: owner, pass: passwordFor(owner) } });
err = null; try { await noTls.sendMail({ from: owner, to: 'sales.a@marsa.local', subject: 'x', text: 'x' }); } catch (e) { err = e.responseCode ?? e.code; }
check('SMTP submission without TLS is refused', !!err, String(err));
const wrong = nodemailer.createTransport({ host: '127.0.0.1', port: PORTS.submission, secure: false, requireTLS: true, tls: { ca }, auth: { user: owner, pass: 'nope' } });
err = null; try { await wrong.sendMail({ from: owner, to: 'sales.a@marsa.local', subject: 'x', text: 'x' }); } catch (e) { err = e.responseCode ?? e.code; }
check('SMTP wrong password is refused', err === 535 || err === 'EAUTH', String(err));
const implicit = nodemailer.createTransport({ host: '127.0.0.1', port: PORTS.smtps, secure: true, tls: { ca }, auth: { user: owner, pass: passwordFor(owner) } });
check('SMTP 465 (TLS from the first byte) signs in', await implicit.verify().then(() => true, () => false));

// Delivery across domains and users
const stamp = `delivery-check-${Date.now()}`;
const targets = ['owner', 'sales.a', 'sales.b', 'customer', 'shipper', 'agent'];
await sendMail({ from: 'shipper', to: targets.map((t) => (t === 'shipper' ? 'shipper' : t)), subject: stamp, text: 'delivery check' });
await sleep(2500);
for (const t of targets) {
  const addr = USERS.find((u) => u.startsWith(`${t}@`));
  const f = inServer(['doveadm', 'search', '-u', addr, 'mailbox', 'INBOX', 'subject', stamp]);
  check(`mail from shipper@shipper.test arrived in ${addr}`, f.status === 0 && f.stdout.trim().length > 0);
}
process.exit(results.some((x) => !x[1]) ? 1 : 0);
