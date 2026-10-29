// pnpm mailtest:seed --ref <shipment reference> [--ref2 <another reference>] [--to sales.a] [--stable-ids]
// Delivers a small, realistic set of messages into the connected mailbox (default sales.a@marsa.local).
// All attachments are tiny synthetic PDFs / one tiny image, marked TEST, with no real data. MARSA reads
// attachments like any upload and may call the live model for them, so the set is deliberately small
// (3 PDFs: two identical, one more for the second reference — and 1 inline image).
// --stable-ids gives every message the same Message-ID each time (used to test that a rebuilt mailbox is not
// read twice); without it every run makes new, unique messages.
import process from 'node:process';
import { Buffer } from 'node:buffer';
import { parseArgs, resolveAddress } from './lib.mjs';
import { sendMail } from './send.mjs';

/** A one-page PDF with fixed content (so the same call always gives the same bytes). */
export function testPdf(lines) {
  const esc = (s) => s.replace(/[\\()]/g, '\\$&');
  const text = lines.map((l, i) => `BT /F1 12 Tf 56 ${760 - i * 18} Td (${esc(l)}) Tj ET`).join('\n');
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${Buffer.byteLength(text)} >>\nstream\n${text}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let out = '%PDF-1.4\n';
  const offsets = [];
  objs.forEach((o, i) => { offsets.push(Buffer.byteLength(out)); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = Buffer.byteLength(out);
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

// 1x1 transparent PNG
const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

const a = parseArgs(process.argv.slice(2));
const ref = typeof a.ref === 'string' ? a.ref : null;
const ref2 = typeof a.ref2 === 'string' ? a.ref2 : null;
const to = typeof a.to === 'string' ? a.to : 'sales.a';
if (!ref) { console.error('usage: pnpm mailtest:seed --ref <shipment reference> [--ref2 <another reference>] [--to sales.a] [--stable-ids]'); process.exit(2); }

const doc1 = testPdf(['TEST DOCUMENT - SYNTHETIC - NO REAL DATA', `Reference: ${ref}`, 'Booking confirmation (test only)']);
const sent = [];
const stable = a['stable-ids'] === true;
const slug = (t) => t.toLowerCase().replace(/[^a-z0-9]+/g, '-');
const send = async (label, m) => {
  const messageId = stable ? `<mailtest.seed.${slug(ref)}.${slug(label)}@${resolveAddress(m.from).split('@')[1]}>` : undefined;
  const id = await sendMail({ to, messageId, ...m });
  sent.push([label, m.subject, id]);
  return id;
};

// 1. A mail with the first reference in its subject and a small test PDF.
const first = await send('first reference + PDF', {
  from: 'shipper', subject: `Booking confirmation ${ref}`, text: `TEST MAIL. Booking confirmation for ${ref} attached. Synthetic data only.`,
  attachments: [{ filename: `TEST-booking-${ref}.pdf`, content: doc1, contentType: 'application/pdf' }],
});
// 2. A reply chain to it (no reference typed in the replies: they link because they answer a linked mail).
const r1 = await send('reply 1 (chain)', { from: 'customer', subject: `Re: Booking confirmation ${ref}`, text: 'TEST MAIL. Thanks, received. Please confirm the sailing date.', inReplyTo: first, references: [first] });
await send('reply 2 (chain)', { from: 'shipper', subject: `Re: Booking confirmation ${ref}`, text: 'TEST MAIL. Sailing date confirmed (test).', inReplyTo: r1, references: [first, r1] });
// 3. sales.b in Cc, first reference only.
await send('sales.b in Cc, first reference', { from: 'customer', cc: 'sales.b', subject: `Please include sales.b: ${ref}`, text: 'TEST MAIL. Copying sales.b on this shipment.' });
// 4. The second reference, without sales.b.
if (ref2) {
  await send('second reference, no sales.b', {
    from: 'agent', subject: `Delivery order ${ref2}`, text: `TEST MAIL. Delivery order for ${ref2} attached. Synthetic data only.`,
    attachments: [{ filename: `TEST-delivery-order-${ref2}.pdf`, content: testPdf(['TEST DOCUMENT - SYNTHETIC - NO REAL DATA', `Reference: ${ref2}`, 'Delivery order (test only)']), contentType: 'application/pdf' }],
  });
}
// 5. No reference at all.
await send('no reference', { from: 'customer', subject: 'Quick question about next month', text: 'TEST MAIL. No shipment reference in this one.' });
// 6. The same attachment sent twice (identical bytes to mail 1).
await send('same attachment again', {
  from: 'shipper', subject: `Re-sending the booking confirmation ${ref}`, text: 'TEST MAIL. Sending the same file again.',
  attachments: [{ filename: `TEST-booking-${ref}.pdf`, content: doc1, contentType: 'application/pdf' }],
});
// 7. One tiny inline image.
await send('inline image', {
  from: 'agent', subject: `Our logo for ${ref}`, text: `TEST MAIL. Logo for ${ref}.`, html: `<p>TEST MAIL. Logo for ${ref}.</p><img src="cid:logo@mailtest" width="1" height="1" alt="">`,
  attachments: [{ filename: 'logo.png', content: PIXEL, contentType: 'image/png', cid: 'logo@mailtest', contentDisposition: 'inline' }],
});

console.log(`Delivered ${sent.length} messages to ${to}:`);
for (const [label, subject] of sent) console.log(`  - ${label}: ${subject}`);
if (!ref2) console.log('(No --ref2 given, so the "second reference" mail was skipped.)');
