// The rules of the WhatsApp customer line (round 4.3; decisions 5, 32, 33, 40, 67 to 69): pure functions, no database, no network.
import { describe, expect, it } from 'vitest';
import {
  ANSWER_SIGNS, followUpSentence, templateStateOf, graphMessage, mayUseTemplate, maySend, mayWriteFree, needDetailsSentence, parseButtonId, parseWebhook, quotationSentence, quoteButtonId, signBody, sortChat, stopOf, validSignature, waMessageHash, windowOf,
  QUOTE_BUTTONS, MemoryWaTransport,
} from '../src/whatsapp/index.ts';

const NOW = new Date('2026-12-08T12:00:00Z');
const h = (n: number) => new Date(NOW.getTime() - n * 3_600_000);

describe('the 24-hour window (from the customer\'s last message)', () => {
  it('is open for 24 hours after the customer last wrote, and closed after; never open when they never wrote', () => {
    expect(windowOf(h(3), NOW)).toMatchObject({ open: true, hoursLeft: 21 });
    expect(windowOf(h(23.99), NOW).open).toBe(true);
    expect(windowOf(h(24), NOW).open).toBe(false);
    expect(windowOf(h(30), NOW).open).toBe(false);
    expect(windowOf(null, NOW)).toEqual({ open: false, closesAt: null, hoursLeft: 0, minutesLeft: 0 });
  });
});

describe('STOP (STOP, UNSUBSCRIBE and the Arabic words; no confirmation is ever sent)', () => {
  it('the bare words are a stop, in any case, with punctuation', () => {
    for (const t of ['STOP', 'stop', ' Stop! ', 'UNSUBSCRIBE', 'إيقاف', 'إلغاء الاشتراك', 'الغاء الاشتراك']) expect(stopOf(t), t).toBe('stop');
  });
  it('a short message holding one with other words is applied and flagged (unsure); a long one or another meaning is not a stop', () => {
    expect(stopOf('please stop sending')).toBe('unsure');
    expect(stopOf('أرجو إيقاف الرسائل')).toBe('unsure');
    expect(stopOf('Is this a non-stop service to Jebel Ali, or does the vessel stop at Salalah on the way?')).toBeNull();
    expect(stopOf('Need a quote 2x40HC Shanghai to Doha')).toBeNull();
    expect(stopOf('')).toBeNull();
  });
});

describe('what may be sent: inside the window free text; outside it only an approved template, only with a recorded opt-in, never after STOP', () => {
  const open = { lastInboundAt: h(2), stoppedAt: null, optInAt: null };
  const closed = { lastInboundAt: h(30), stoppedAt: null, optInAt: null };
  const ok = { lineOn: true, templatesAllowed: true, template: 'ok' as const };
  it('inside the window a person may write freely', () => {
    expect(mayWriteFree(open, NOW, true)).toEqual({ ok: true, as: 'free' });
    expect(maySend(open, NOW, ok)).toEqual({ ok: true, as: 'free' });
  });
  it('outside the window: free text is refused; a template needs the opt-in, the approval and templates allowed on the line', () => {
    expect(mayWriteFree(closed, NOW, true)).toEqual({ ok: false, code: 'window_closed' });
    expect(maySend(closed, NOW, ok)).toEqual({ ok: false, code: 'no_opt_in' });
    const opted = { ...closed, optInAt: h(100) };
    expect(maySend(opted, NOW, ok)).toEqual({ ok: true, as: 'template' });
    expect(maySend(opted, NOW, { ...ok, template: 'not_approved' })).toEqual({ ok: false, code: 'template_not_approved' });
    expect(maySend(opted, NOW, { ...ok, template: 'held' })).toEqual({ ok: false, code: 'template_held' });
    expect(maySend(opted, NOW, { ...ok, templatesAllowed: false })).toEqual({ ok: false, code: 'templates_off' });
  });
  it('never after STOP: the template is refused with an opt-in recorded before the stop AND with one recorded after it (nothing lifts a STOP in round 4.3)', () => {
    const stopped = { lastInboundAt: h(30), stoppedAt: h(30), optInAt: h(100) };
    expect(mayUseTemplate(stopped, ok)).toEqual({ ok: false, code: 'stopped' });
    expect(mayUseTemplate({ ...stopped, optInAt: h(1) }, ok)).toEqual({ ok: false, code: 'stopped' });
  });
  it('the STOP message itself opens a window, but it is never answered; a message written after the stop may be', () => {
    expect(mayWriteFree({ lastInboundAt: h(1), stoppedAt: h(1), optInAt: null }, NOW, true)).toEqual({ ok: false, code: 'stopped' });
    expect(maySend({ lastInboundAt: h(1), stoppedAt: h(1), optInAt: null }, NOW, ok)).toEqual({ ok: false, code: 'stopped' });
    expect(mayWriteFree({ lastInboundAt: h(1), stoppedAt: h(5), optInAt: null }, NOW, true)).toEqual({ ok: true, as: 'free' });
  });
  it('a line switched off sends nothing', () => {
    expect(maySend(open, NOW, { ...ok, lineOn: false })).toEqual({ ok: false, code: 'line_off' });
    expect(mayWriteFree(open, NOW, false)).toEqual({ ok: false, code: 'line_off' });
  });
});

describe('the templates and the buttons (decisions 68 and 69)', () => {
  it('the template sentences are decision 69 word for word', () => {
    expect(quotationSentence('RFQ-2026-0042', 'Gulf Freight')).toBe('Quotation RFQ-2026-0042 from Gulf Freight is attached.');
    expect(needDetailsSentence('RFQ-2026-0042')).toBe('About your request RFQ-2026-0042: we need a few details to quote. Please reply here.');
    expect(followUpSentence('RFQ-2026-0042', '2026-12-31')).toBe('Your quotation RFQ-2026-0042 is valid until 31 Dec 2026. Reply here if you have questions.');   // K3: the readable date
    expect(QUOTE_BUTTONS.map((b) => b.title)).toEqual(['Accept', 'Ask a question']);
    for (const b of QUOTE_BUTTONS) expect(b.title.length).toBeLessThanOrEqual(20);
  });
  it('a button id names the quotation, its version and the hash prefix; anything else is not ours', () => {
    const id = quoteButtonId('3f0a1f3e-7a7a-4b4b-8c8c-111122223333', 2, 'abcdef0123456789abcdef', 'accept');
    expect(id).toBe('quote:3f0a1f3e-7a7a-4b4b-8c8c-111122223333:2:abcdef012345:accept');
    expect(parseButtonId(id)).toEqual({ quoteId: '3f0a1f3e-7a7a-4b4b-8c8c-111122223333', version: 2, hashPrefix: 'abcdef012345', which: 'accept' });
    for (const bad of ['quote:x:1:abc:accept', 'card:1', '', null, 'quote:3f0a1f3e-7a7a-4b4b-8c8c-111122223333:2:abcdef012345:pay']) expect(parseButtonId(bad)).toBeNull();
  });
  it('the WhatsApp hash covers the words, the template, the buttons and the PDF', () => {
    const base = { to: '', body: 'Quotation R from C is attached.', template: 'spot_quotation_attached', buttons: ['Accept', 'Ask a question'], pdfSha256: 'a'.repeat(64) };
    const h0 = waMessageHash(base);
    expect(waMessageHash({ ...base, body: base.body + ' ' })).not.toBe(h0);
    expect(waMessageHash({ ...base, pdfSha256: 'b'.repeat(64) })).not.toBe(h0);
    expect(waMessageHash({ ...base, buttons: ['Accept'] })).not.toBe(h0);
    expect(waMessageHash({ ...base, template: null })).not.toBe(h0);
  });
  it('the message Meta is given: interactive buttons with the PDF as the header inside the window; the template with its parameters and quick-reply payloads outside it; no read receipt shape exists', () => {
    const doc = { bytes: new Uint8Array([1]), filename: 'Quotation-R.pdf', mime: 'application/pdf' as const };
    const b = graphMessage({ kind: 'buttons', to: '97455501234', text: 'Q', document: doc, buttons: [{ id: 'quote:a', title: 'Accept' }, { id: 'quote:b', title: 'Ask a question' }] }, 'MEDIA1') as any;
    expect(b.type).toBe('interactive');
    expect(b.interactive.header).toEqual({ type: 'document', document: { id: 'MEDIA1', filename: 'Quotation-R.pdf' } });
    expect(b.interactive.action.buttons.map((x: any) => x.reply.id)).toEqual(['quote:a', 'quote:b']);
    const t = graphMessage({ kind: 'template', to: '9745', name: 'spot_quotation_attached', language: 'en', params: ['R', 'C'], document: doc, buttonPayloads: ['quote:a', 'quote:b'] }, 'MEDIA1') as any;
    expect(t.template.name).toBe('spot_quotation_attached');
    expect(t.template.components.filter((c: any) => c.type === 'button').map((c: any) => c.parameters[0].payload)).toEqual(['quote:a', 'quote:b']);
    expect(JSON.stringify([b, t])).not.toMatch(/"status"\s*:\s*"read"|typing/);
  });
  it('the in-test fake keeps what it was given and answers a message id', async () => {
    const f = new MemoryWaTransport();
    expect((await f.send({ phoneNumberId: '123456', token: 't' }, { kind: 'text', to: '9745', text: 'hi' })).wamid).toMatch(/^wamid\./);
    expect(f.sent).toHaveLength(1);
  });
});

describe('the signature of Meta\'s webhook (X-Hub-Signature-256)', () => {
  const body = Buffer.from('{"object":"whatsapp_business_account","entry":[]}');
  it('only the HMAC-SHA256 of the exact raw body with the app secret passes', () => {
    expect(validSignature(body, signBody(body, 'app-secret'), 'app-secret')).toBe(true);
    expect(validSignature(body, signBody(body, 'other'), 'app-secret')).toBe(false);
    expect(validSignature(Buffer.from(`${body.toString()} `), signBody(body, 'app-secret'), 'app-secret')).toBe(false);
    expect(validSignature(body, undefined, 'app-secret')).toBe(false);
    expect(validSignature(body, 'sha1=abc', 'app-secret')).toBe(false);
    expect(validSignature(body, signBody(body, 'app-secret'), '')).toBe(false);
  });
});

describe('the webhook body, read update by update', () => {
  const msg = (m: Record<string, unknown>, pid = '1234567') => ({ object: 'whatsapp_business_account', entry: [{ id: 'w', changes: [{ field: 'messages', value: { metadata: { phone_number_id: pid }, contacts: [{ wa_id: '97455501234', profile: { name: 'Profile Person' } }], messages: [m] } }] }] });
  it('a text, a tapped button, a voice note and a document', () => {
    const t = parseWebhook(msg({ from: '97455501234', id: 'wamid.1', timestamp: '1765195200', type: 'text', text: { body: 'Need a quote' } }), '1234567');
    expect(t.events[0]).toMatchObject({ type: 'message', from: '97455501234', profileName: 'Profile Person', wamid: 'wamid.1', kind: 'text', text: 'Need a quote' });
    const b = parseWebhook(msg({ from: '97455501234', id: 'wamid.2', timestamp: '1765195200', type: 'interactive', context: { id: 'wamid.ours' }, interactive: { type: 'button_reply', button_reply: { id: 'quote:x', title: 'Accept' } } }), '1234567');
    expect(b.events[0]).toMatchObject({ kind: 'interactive', buttonId: 'quote:x', replyTo: 'wamid.ours' });
    const v = parseWebhook(msg({ from: '97455501234', id: 'wamid.3', timestamp: '1765195200', type: 'audio', audio: { id: 'm1', mime_type: 'audio/ogg; codecs=opus', voice: true } }), '1234567');
    expect(v.events[0]).toMatchObject({ kind: 'voice', media: { id: 'm1', mime: 'audio/ogg', size: null } });
    const d = parseWebhook(msg({ from: '97455501234', id: 'wamid.4', timestamp: '1765195200', type: 'document', document: { id: 'm2', mime_type: 'application/pdf', caption: 'see attached', filename: 'x.pdf' } }), '1234567');
    expect(d.events[0]).toMatchObject({ kind: 'document', text: 'see attached' });
  });
  it('another number\'s update is ignored; a broken update is skipped without losing the others; not a WhatsApp body: nothing', () => {
    expect(parseWebhook(msg({ from: '9745', id: 'wamid.1', timestamp: '1765195200', type: 'text', text: { body: 'x' } }, '999999'), '1234567').events).toEqual([]);
    const two = { object: 'whatsapp_business_account', entry: [{ changes: [{ field: 'messages', value: { metadata: { phone_number_id: '1234567' }, messages: [{ id: 'bad' }, { from: '97455501234', id: 'wamid.9', timestamp: '1765195200', type: 'text', text: { body: 'ok' } }] } }] }] };
    const p = parseWebhook(two, '1234567');
    expect(p.events).toHaveLength(1);
    expect(p.skipped).toBe(1);
    expect(parseWebhook({ hello: 1 }, '1234567').events).toEqual([]);
  });
  it('a re-classification and a quality rating are read as Meta reports them (K1)', () => {
    const ev = (field: string, value: Record<string, unknown>) => parseWebhook({ object: 'whatsapp_business_account', entry: [{ changes: [{ field, value: { message_template_name: 'spot_quotation_follow_up', message_template_language: 'en', ...value } }] }] }, '1234567').events;
    expect(ev('template_category_update', { previous_category: 'UTILITY', new_category: 'MARKETING' })).toEqual([{ type: 'template', name: 'spot_quotation_follow_up', language: 'en', category: 'marketing' }]);
    expect(ev('message_template_quality_update', { previous_quality_score: 'GREEN', new_quality_score: 'RED' })).toEqual([{ type: 'template', name: 'spot_quotation_follow_up', language: 'en', quality: 'red' }]);
  });
  it('statuses of our messages, and the template status updates', () => {
    const s = parseWebhook({ object: 'whatsapp_business_account', entry: [{ changes: [{ field: 'messages', value: { metadata: { phone_number_id: '1234567' }, statuses: [{ id: 'wamid.o', status: 'read', timestamp: '1765195200' }] } }, { field: 'message_template_status_update', value: { event: 'APPROVED', message_template_name: 'spot_quotation_attached', message_template_language: 'en' } }] }] }, '1234567');
    expect(s.events).toEqual([{ type: 'status', phoneNumberId: '1234567', wamid: 'wamid.o', status: 'read', at: new Date(1765195200000), error: null }, { type: 'template', name: 'spot_quotation_attached', language: 'en', status: 'approved' }]);
  });
});

describe('the sorter of a chat, by rules (decision 32; a Possible RFQ only when the rules are unsure: decision 40)', () => {
  const none = { replyToRfq: null, referencedRfq: null, openRfqs: [], knownContact: false, enquiry: 'none' as const, dismissed: false, answerSign: false };
  it('the reply context, then a reference, then the number\'s one open RFQ join that RFQ', () => {
    expect(sortChat({ ...none, replyToRfq: 'r1', referencedRfq: 'r2' })).toEqual({ verdict: 'join', rfqId: 'r1', rule: 'reply_to_ours' });
    expect(sortChat({ ...none, referencedRfq: 'r2', openRfqs: ['r3'] })).toEqual({ verdict: 'join', rfqId: 'r2', rule: 'reference' });
    expect(sortChat({ ...none, openRfqs: ['r3'], enquiry: 'clear' })).toEqual({ verdict: 'join', rfqId: 'r3', rule: 'open_rfq' });
    expect(sortChat({ ...none, openRfqs: ['r3'], answerSign: true })).toEqual({ verdict: 'join', rfqId: 'r3', rule: 'open_rfq' });
    // a greeting from a number with one open RFQ is an ordinary chat (W3 review 4.3): it carries no answer or shipping sign
    expect(sortChat({ ...none, openRfqs: ['r3'], knownContact: true })).toMatchObject({ verdict: 'ordinary' });
    expect(ANSWER_SIGNS.test('Happy Eid to you and your team!')).toBe(false);
    for (const t of ['Yes, go ahead', 'Can you do better on the price?', 'نعم موافق', 'كم السعر؟']) expect(ANSWER_SIGNS.test(t), t).toBe(true);
  });
  it('an enquiry from a known contact, or a clear one, is an RFQ; an unsure one from an unknown number is a Possible RFQ; no sign at all is an ordinary chat', () => {
    expect(sortChat({ ...none, knownContact: true, enquiry: 'sign' })).toMatchObject({ verdict: 'new_rfq', rule: 'known_contact_enquiry' });
    expect(sortChat({ ...none, enquiry: 'clear' })).toMatchObject({ verdict: 'new_rfq', rule: 'clear_enquiry' });
    expect(sortChat({ ...none, enquiry: 'sign' })).toMatchObject({ verdict: 'possible' });
    expect(sortChat({ ...none, enquiry: 'sign', dismissed: true })).toMatchObject({ verdict: 'ordinary', rule: 'dismissed' });
    expect(sortChat({ ...none, knownContact: true })).toMatchObject({ verdict: 'ordinary', rule: 'no_sign' });
    expect(sortChat({ ...none, openRfqs: ['a', 'b'], enquiry: 'none' })).toMatchObject({ verdict: 'ordinary' });
  });
});

describe('a template is sendable only when approved, utility and not red, and not held (WHATSAPP-TEMPLATES K1)', () => {
  const t = (o: Partial<{ status: string; category: string | null; quality: string; held: boolean }>) => templateStateOf({ status: 'approved', category: 'utility', quality: 'green', held: false, ...o });
  it('approved + utility + not red = ok; anything else is not sent', () => {
    expect(t({})).toBe('ok');
    expect(t({ quality: 'unknown' })).toBe('ok');
    expect(t({ category: null })).toBe('not_approved');   // never assumed to be utility
    expect(t({ status: 'pending' })).toBe('not_approved');
    expect(t({ category: 'marketing' })).toBe('held');   // re-classified
    expect(t({ quality: 'red' })).toBe('held');
    expect(t({ held: true })).toBe('held');
    expect(templateStateOf(undefined)).toBe('not_approved');
  });
});

import { mediaContentType, mediaKindOf } from '../src/whatsapp/index.ts';
describe('a file is judged by its bytes (W3 review 4.3)', () => {
  const ftyp = (brand: string) => new Uint8Array(Buffer.concat([Buffer.from([0, 0, 0, 0x20]), Buffer.from(`ftyp${brand}`), Buffer.alloc(20)]));
  it('an MP4 video brand is a file served as a download; an M4A audio brand is played', () => {
    expect(mediaKindOf(ftyp('isom'))).toBe('file');
    expect(mediaContentType(ftyp('isom'))).toBeNull();
    expect(mediaKindOf(ftyp('mp42'))).toBe('file');
    expect(mediaKindOf(ftyp('M4A '))).toBe('audio');
    expect(mediaContentType(ftyp('M4A '))).toBe('audio/mp4');
    expect(mediaKindOf(new Uint8Array(Buffer.from('OggS\0\0\0')))).toBe('audio');
    expect(mediaContentType(new Uint8Array(Buffer.from('<svg xmlns="x"/>')))).toBeNull();
  });
});

describe('a failed status as Meta sends it (round 4.5, found against the Meta stand-in)', () => {
  it('Meta\'s error code is a number: it is kept with the title (131047 Re-engagement message), as is a code given as text', () => {
    const body = (code: unknown) => ({ object: 'whatsapp_business_account', entry: [{ changes: [{ field: 'messages', value: { metadata: { phone_number_id: '5550001' }, statuses: [{ id: 'wamid.x', status: 'failed', timestamp: '1765180800', errors: [{ code, title: 'Re-engagement message' }] }] } }] }] });
    expect(parseWebhook(body(131047), '5550001').events[0]).toMatchObject({ type: 'status', status: 'failed', error: '131047 Re-engagement message' });
    expect(parseWebhook(body('131047'), '5550001').events[0]).toMatchObject({ error: '131047 Re-engagement message' });
    expect(parseWebhook(body(1.5), '5550001').events[0]).toMatchObject({ error: 'Re-engagement message' });
  });
});
