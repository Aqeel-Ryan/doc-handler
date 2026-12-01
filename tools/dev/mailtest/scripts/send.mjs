// pnpm mailtest:send --from customer --to sales.a --subject "Hello" --body "Text" [--cc sales.b] [--attach file]... [--in-reply-to <id>]
// Sends through the test server's submission port with the sender's own password. Names without @ are
// the test mailboxes (owner, sales.a, sales.b, customer, shipper, agent). Verification is on: the local CA is trusted.
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import nodemailer from 'nodemailer';
import { CA_FILE, PORTS, resolveAddress, passwordFor, parseArgs, many } from './lib.mjs';

/** Sends one message. Returns the Message-ID used. */
export async function sendMail({ from, to, cc, subject, text, html, attachments = [], inReplyTo, references, messageId, headers, fromName }) {
  const sender = resolveAddress(from);
  const transport = nodemailer.createTransport({
    host: '127.0.0.1', port: PORTS.submission, secure: false, requireTLS: true,
    auth: { user: sender, pass: passwordFor(sender) },
    tls: { ca: fs.readFileSync(CA_FILE), minVersion: 'TLSv1.2', rejectUnauthorized: true },
  });
  const domain = sender.split('@')[1];
  const id = messageId ?? `<mailtest.${Date.now().toString(36)}.${Math.random().toString(36).slice(2, 8)}@${domain}>`;
  const info = await transport.sendMail({
    from: fromName ? { name: fromName, address: sender } : sender,
    to: many(to).map(resolveAddress),
    cc: many(cc).map(resolveAddress),
    subject, text, html, attachments, headers,
    messageId: id,
    inReplyTo,
    references: references ?? (inReplyTo ? [inReplyTo] : undefined),
  });
  transport.close();
  if (!info.accepted.length) throw new Error('The server accepted no recipient');
  return id;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const a = parseArgs(process.argv.slice(2));
  if (!a.from || !a.to || a.subject === undefined) {
    console.error('usage: pnpm mailtest:send --from <name> --to <name> [--cc <name>] --subject "…" [--body "…"] [--attach <file>]… [--in-reply-to "<id>"]');
    process.exit(2);
  }
  const attachments = many(a.attach).map((f) => ({ filename: path.basename(f), path: path.resolve(f) }));
  const id = await sendMail({ from: a.from, to: many(a.to).flatMap((t) => String(t).split(',')), cc: many(a.cc).flatMap((t) => String(t).split(',')), subject: a.subject, text: a.body === true ? '' : (a.body ?? ''), attachments, inReplyTo: a['in-reply-to'], messageId: a['message-id'] });
  console.log(`Sent ${id}`);
}
