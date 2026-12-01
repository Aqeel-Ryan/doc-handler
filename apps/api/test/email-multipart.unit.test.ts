import { describe, expect, it } from 'vitest';
import { BOTH_DIVIDER, buildRfc822, renderEmailHtml, textOfHtml } from '@marsa/mail';
import { DIVIDER, EMAIL_KINDS, renderMsg, sampleVars } from '@marsa/module-workflow';

/**
 * An Arabic or two-language email is sent as text AND HTML, both made from the one approved text. English stays plain text. These tests read the MIME the way a mail program would.
 */
const decode = (b64: string) => Buffer.from(b64.replace(/\s+/g, ''), 'base64').toString('utf8').replace(/\r\n/g, '\n');
interface Part { type: string; text: string }
/** The parts of a multipart message, nested ones flattened in order (a program reads the alternative inside the mixed). */
function parts(raw: string): Part[] {
  const [head, ...rest] = raw.split('\r\n\r\n'); const body = rest.join('\r\n\r\n');
  const ct = /^Content-Type: (.*(?:\r\n[ \t].*)*)/mi.exec(head!)?.[1] ?? '';
  const boundary = /boundary="([^"]+)"/.exec(ct)?.[1];
  if (!boundary) return [{ type: ct.split(';')[0]!.trim(), text: decode(body) }];
  return body.split(`--${boundary}`).slice(1, -1).flatMap((p) => parts(p.replace(/^\r\n/, '').replace(/\r\n$/, '')));
}
const mail = (o: { html?: string; body: string; files?: boolean }) => new TextDecoder().decode(buildRfc822({ from: 'a@x.test', to: ['b@y.test'], cc: [], subject: 'S', body: o.body, html: o.html, attachments: o.files ? [{ filename: 'a.pdf', contentType: 'application/pdf', bytes: new Uint8Array([1, 2, 3]) }] : undefined }).bytes);

// an Arabic draft whose text is full of references that must stay in order: a job number, a booking, a B/L, containers, a date, a phone number, a port written in Latin letters
const arabic = renderMsg('document_request', EMAIL_KINDS.document_request!.defaults.ar!, { ...sampleVars('document_request', 'ar'), requested_documents: '  - الفاتورة التجارية\n  - قائمة التعبئة (رقم الحاوية MSKU1234565, TGHU3456786)' }).body
  + '\n\nالوصول المتوقع 2026-12-05 في Hamad Port، للاستفسار +97455512345 أو a&b <script>alert(1)</script>';

describe('the HTML part of an Arabic email', () => {
  const html = renderEmailHtml(arabic, 'ar');
  it('is right to left and says it is Arabic', () => {
    expect(html).toMatch(/^<!doctype html><html lang="ar" dir="rtl">/);
    expect(html).toMatch(/<div dir="rtl" lang="ar" style="text-align:right">/);
  });
  it('keeps every Latin run (job number, booking, B/L, containers, date, phone, port name) whole, in its own left-to-right island', () => {
    for (const ref of ['J-26-00777', 'BKG-SYN-77', 'SWB-SYN-3001', 'MSKU1234565', 'TGHU3456786', '2026-12-05', 'Hamad Port', '+97455512345', 'MSKU1234565']) expect(html, ref).toContain(`<bdi dir="ltr">${ref}</bdi>`);
    expect(html).not.toMatch(/<bdi dir="ltr">[^<]*[؀-ۿ]/);   // no Arabic letter is ever inside an island
  });
  it('shows the SAME text as the plain-text part: nothing added, nothing reworded, markup in the text is only text', () => {
    expect(textOfHtml(html)).toBe(arabic);
    expect(html).not.toContain('<script');
    expect(html).toContain('&amp;'); expect(html).toContain('&lt;');
    expect(html).toContain('</bdi> نحتاج');   // a single space between an island and the next word stays a space
    expect(html).toContain('&nbsp;&nbsp;- الفاتورة');   // the indent of a list line is kept
  });
  it('as sent: text/plain first, then text/html, in multipart/alternative, and the approved text is identical in both', () => {
    const raw = mail({ body: arabic, html });
    expect(raw).toMatch(/^Content-Type: multipart\/alternative; boundary=/m);
    const [text, h] = parts(raw);
    expect(text).toMatchObject({ type: 'text/plain' }); expect(h).toMatchObject({ type: 'text/html' });
    expect(text!.text).toBe(arabic);
    expect(textOfHtml(h!.text)).toBe(text!.text);
    expect(h!.text).toContain('dir="rtl"'); expect(h!.text).toContain('lang="ar"');
  });
  it('with an attachment: the text and its HTML are one alternative inside multipart/mixed, then the file', () => {
    const raw = mail({ body: arabic, html, files: true });
    expect(raw).toMatch(/^Content-Type: multipart\/mixed; boundary=/m);
    expect(parts(raw).map((p) => p.type)).toEqual(['text/plain', 'text/html', 'application/pdf']);
  });
  it('with no html given, the message is exactly the plain-text message it always was', () => {
    const raw = mail({ body: 'Hello' });
    expect(raw).toMatch(/^Content-Type: text\/plain; charset=UTF-8$/m);
    expect(raw).not.toMatch(/multipart/);
  });
});

describe('English and both languages', () => {
  it('English is left to right with no islands', () => {
    const t = 'Dear Argus,\n\nTo go ahead with J-26-00777 we need:\n  - Commercial invoice';
    const html = renderEmailHtml(t, 'en');
    expect(html).toMatch(/<html lang="en" dir="ltr">/); expect(html).toMatch(/<div dir="ltr" lang="en"/); expect(html).not.toContain('<bdi');
    expect(textOfHtml(html)).toBe(t);
  });
  it('both: the English block left to right, the divider, the Arabic block right to left; the text is still the approved text', () => {
    const t = `Dear Argus, job J-26-00777${DIVIDER}السيد أرغوس، الشحنة J-26-00777`;
    const html = renderEmailHtml(t, 'both');
    expect(html).toMatch(/<div dir="ltr" lang="en"[^>]*>Dear Argus, job J-26-00777<\/div>/);
    expect(html).toMatch(/<div dir="rtl" lang="ar"[^>]*>.*<bdi dir="ltr">J-26-00777<\/bdi><\/div>/);
    expect(textOfHtml(html)).toBe(t);
  });
  it('the divider here is the one the drafting code writes', () => { expect(BOTH_DIVIDER).toBe(DIVIDER); });
});
