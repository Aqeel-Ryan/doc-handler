// Writes the .eml fixtures used by packages/mail tests (fake people, fake companies; run once):
//   pnpm exec tsx fixtures/mail/make-fixtures.ts
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = path.dirname(fileURLToPath(import.meta.url));
const pdf = fs.readFileSync(path.join(dir, '../../test-corpus/documents/05_packing_list.pdf')).toString('base64').replace(/.{76}/g, '$&\r\n');
// 1x1 PNG (a "logo"): an image under the small-image limit.
const tinyPng = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

function eml(o: { id: string; from: string; to: string; cc?: string; subject: string; body: string; inReplyTo?: string; auth?: string; attach?: Array<{ name: string; type: string; b64: string; inline?: boolean }> }) {
  const b = 'BOUNDARY-MARSA-TEST';
  const head = [
    o.auth ? `Authentication-Results: mx.example.test; ${o.auth}` : null,
    `Message-ID: ${o.id}`, o.inReplyTo ? `In-Reply-To: ${o.inReplyTo}` : null, o.inReplyTo ? `References: ${o.inReplyTo}` : null,
    'Date: Tue, 20 Oct 2026 09:15:00 +0300', `From: ${o.from}`, `To: ${o.to}`, o.cc ? `Cc: ${o.cc}` : null,
    `Subject: ${o.subject}`, 'MIME-Version: 1.0', `Content-Type: multipart/mixed; boundary="${b}"`,
  ].filter(Boolean).join('\r\n');
  const parts = [`--${b}\r\nContent-Type: text/plain; charset=utf-8\r\n\r\n${o.body}\r\n`];
  for (const a of o.attach ?? []) {
    parts.push(`--${b}\r\nContent-Type: ${a.type}; name="${a.name}"\r\nContent-Disposition: ${a.inline ? 'inline' : 'attachment'}; filename="${a.name}"\r\n${a.inline ? 'Content-ID: <logo@example.test>\r\n' : ''}Content-Transfer-Encoding: base64\r\n\r\n${a.b64}\r\n`);
  }
  return `${head}\r\n\r\n${parts.join('')}--${b}--\r\n`;
}

const write = (name: string, s: string) => fs.writeFileSync(path.join(dir, name), s);

// {{REF}} is replaced by the test with the shipment reference it creates.
write('reference-in-subject.eml', eml({
  id: '<ref-1@forwarder.example.test>', from: '"Sales A" <Sales.A@Marsa.Local>', to: 'Agent Abroad <ops@agent.example.test>', cc: 'SALES.B@marsa.local, outsider@gmail.example.test',
  subject: 'RE: Packing list for {{REF}}', body: 'Please find the packing list attached.\r\nRegards',
  attach: [{ name: 'packing-list.pdf', type: 'application/pdf', b64: pdf }, { name: 'logo.png', type: 'image/png', b64: tinyPng, inline: true }, { name: 'notes.docx', type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', b64: 'UEsDBA==' }],
}));
write('reply-to-linked.eml', eml({
  id: '<reply-2@agent.example.test>', from: 'ops@agent.example.test', to: 'sales.a@marsa.local', subject: 'Re: documents', body: 'See below, no reference in this one.',
  inReplyTo: '<ref-1@forwarder.example.test>',
}));
write('no-match.eml', eml({ id: '<nomatch-3@example.test>', from: 'someone@example.test', to: 'sales.a@marsa.local', subject: 'Lunch?', body: 'Nothing about shipments.' }));
write('spoofed-from.eml', eml({
  id: '<spoof-4@example.test>', from: 'owner@marsa.local', to: 'ops@agent.example.test', subject: 'Invoice for {{REF}}', body: 'x',
  auth: 'spf=fail smtp.mailfrom=marsa.local; dkim=none; dmarc=fail header.from=marsa.local',
}));
write('container-in-body.eml', eml({
  id: '<cont-5@carrier.example.test>', from: 'notices@carrier.example.test', to: 'sales.b@marsa.local', subject: 'Arrival notice',
  body: 'Container MSKU 447188 0 has arrived.\r\n', attach: [{ name: 'an.pdf', type: 'application/pdf', b64: pdf }],
}));
console.log('fixtures written');
