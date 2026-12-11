import { describe, expect, it } from 'vitest';
import { buildMailItem, htmlToText, mergeHeaders, parseHeaderText, parseRawHeaders } from '../src/index.ts';
import { GOOGLE_PASS, mime } from './sync-kit.ts';

const FORGED = 'evil.example; spf=pass; dkim=pass; dmarc=pass header.from=customer.example';
const MS_PASS = 'mail-eur01.protection.outlook.com; spf=pass smtp.mailfrom=customer.example; dkim=none; dmarc=none action=none header.from=customer.example; compauth=pass reason=100';
const build = (raw: string, provider: 'google' | 'microsoft' | 'imap' = 'google', more: Partial<Parameters<typeof buildMailItem>[0]> = {}) =>
  buildMailItem({ mailboxId: 'mb-1', provider, providerId: 'p-1', raw: Buffer.from(raw), ...more });

describe('the item built from a mail', () => {
  it('carries the fields a handler needs', async () => {
    const it1 = await build(mime({ id: 'a1@x.example', fromName: 'Sara Al Noor', from: 'Sara@Customer.Example', subject: 'RFQ 40HC', extra: ['In-Reply-To: <p0@x.example>', 'References: <r0@x.example> <p0@x.example>', 'Cc: ops@customer.example'] }), 'google', { threadKey: 'thr-1', receivedAt: new Date('2026-12-01T06:00:00Z') });
    expect(it1).toMatchObject({
      mailboxId: 'mb-1', providerId: 'p-1', messageId: '<a1@x.example>', inReplyTo: '<p0@x.example>', references: ['<r0@x.example>', '<p0@x.example>'], threadKey: 'thr-1',
      from: { address: 'sara@customer.example', name: 'Sara Al Noor' }, replyTo: null, to: ['person@example.test'], cc: ['ops@customer.example'], subject: 'RFQ 40HC',
    });
    expect(it1.receivedAt).toEqual(new Date('2026-12-01T06:00:00Z'));
    expect(it1.text).toContain('1x40HC Jebel Ali');
  });

  it('IMAP has no thread id: the root of the references, else the mail itself', async () => {
    expect((await build(mime({ id: 'm2@x.example', extra: ['References: <root@x.example> <m1@x.example>'] }), 'imap')).threadKey).toBe('<root@x.example>');
    expect((await build(mime({ id: 'm3@x.example' }), 'imap')).threadKey).toBe('<m3@x.example>');
  });

  it('HTML-only mail becomes plain text', async () => {
    const m = await build(mime({ html: '<html><head><style>p{color:red}</style></head><body><p>Hello&nbsp;Sara</p><p>2 &amp; 3 &lt;pallets&gt;</p><script>alert(1)</script><br>Thanks</body></html>' }));
    expect(m.text).toBe('Hello Sara\n2 & 3 <pallets>\n\nThanks');
    expect(htmlToText('<table><tr><td>Destination</td><td><span>CN</span>, <b>Ning</b>bo</td></tr></table>')).toBe('Destination CN, Ningbo');
    expect(htmlToText('<div>a</div><div>b &#65; &#x42;</div>')).toBe('a\nb A B');
  });

  it('lists every header, lower-cased, with repeated ones in order', async () => {
    const m = await build(mime({ auth: [GOOGLE_PASS, FORGED], extra: ['X-Custom: one', 'X-Custom: two'] }));
    expect(m.rawHeaders['authentication-results']).toEqual([GOOGLE_PASS, FORGED]);
    expect(m.rawHeaders['x-custom']).toEqual(['one', 'two']);
    expect(m.rawHeaders['subject']).toEqual(['Rate request']);
  });

  it('unfolds long headers', () => {
    const h = parseRawHeaders(Buffer.from('Subject: a\r\n  b\r\nX-Y: 1\r\n\r\nbody: not a header'));
    expect(h).toEqual({ subject: ['a b'], 'x-y': ['1'] });
    expect(parseHeaderText('A: 1\r\nB: 2')).toEqual({ a: ['1'], b: ['2'] });
    expect(mergeHeaders({ a: ['1'] }, { a: ['9'], b: ['2'] })).toEqual({ a: ['1'], b: ['2'] });
  });
});

describe('the sender check on the item', () => {
  it('a pass stamped by the provider is verified', async () => {
    expect((await build(mime({ auth: [GOOGLE_PASS] }), 'google')).senderCheck).toEqual({ verified: true, note: null });
  });
  it('Microsoft: compauth=pass from an outlook server is verified', async () => {
    expect((await build(mime({ auth: [MS_PASS] }), 'microsoft')).senderCheck.verified).toBe(true);
  });
  it('a forged header the sender wrote is ignored', async () => {
    const r = (await build(mime({ auth: [FORGED] }), 'google')).senderCheck;
    expect(r.verified).toBe(false);
    expect(r.note).toMatch(/not stamped by our mail provider/);
  });
  it('a mail with no authentication result at all is unverified', async () => {
    expect((await build(mime(), 'google')).senderCheck).toMatchObject({ verified: false, note: expect.stringMatching(/no authentication result/) });
  });
  it('a Reply-To that differs from From is unverified, even with a provider pass', async () => {
    const r = (await build(mime({ auth: [GOOGLE_PASS], replyTo: 'other@elsewhere.example' }), 'google')).senderCheck;
    expect(r.verified).toBe(false);
    expect(r.note).toMatch(/Reply-To \(other@elsewhere.example\)/);
  });
  it('Graph headers decide for Microsoft: the provider-stamped one on top, the MIME copy behind', async () => {
    const m = await build(mime({ auth: [FORGED] }), 'microsoft', { providerHeaders: { 'authentication-results': [MS_PASS], 'x-ms-exchange-organization-authas': ['Anonymous'] } });
    expect(m.senderCheck.verified).toBe(true);
    expect(m.rawHeaders['authentication-results']).toEqual([MS_PASS]);
    expect(m.rawHeaders['x-ms-exchange-organization-authas']).toEqual(['Anonymous']);
    expect(m.rawHeaders['subject']).toBeDefined();   // headers only the MIME has are still there
  });
});

describe('attachments', () => {
  const eml = Buffer.from(mime({ subject: 'Forwarded enquiry' }));
  const msg = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 1, 2, 3, 4]);
  const pdf = Buffer.from('%PDF-1.4 test');

  it('lists a .eml and a .msg attachment with their bytes available on demand', async () => {
    const m = await build(mime({ attach: [
      { name: 'enquiry.eml', type: 'message/rfc822', data: eml },
      { name: 'enquiry.msg', type: 'application/vnd.ms-outlook', data: msg },
      { name: 'packing.pdf', type: 'application/pdf', data: pdf },
    ] }));
    expect(m.attachments.map((a) => [a.filename, a.mime, a.size])).toEqual([
      ['enquiry.eml', 'message/rfc822', eml.length], ['enquiry.msg', 'application/vnd.ms-outlook', msg.length], ['packing.pdf', 'application/pdf', pdf.length],
    ]);
    expect(m.attachments.every((a) => !a.inline)).toBe(true);
    expect(Buffer.from(await m.attachments[0]!.bytes()).equals(eml)).toBe(true);
    expect(Buffer.from(await m.attachments[1]!.bytes()).equals(msg)).toBe(true);
  });

  it('a mail that is too large to read is refused, not half read', async () => {
    await expect(buildMailItem({ mailboxId: 'm', provider: 'imap', providerId: 'p', raw: new Uint8Array(41 * 1024 * 1024) })).rejects.toThrow(/too large/);
  });
});
