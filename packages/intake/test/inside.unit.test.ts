import { describe, expect, it } from 'vitest';
import { classifyInside, hasForwardBlock, insideStanding, isForwardSubject, makeInsideCheck, parseForward, unwrapForwards, type AllotUser } from '../src/index.ts';
import { eml, mail } from './fixtures/ports.ts';

const users: AllotUser[] = [{ id: 'u-sara', email: 'sara@marsa.example', name: 'Sara Khan' }, { id: 'u-omar', email: 'omar@marsa.example', name: 'Omar Haddad' }];
const isInside = makeInsideCheck({ userEmails: users.map((u) => u.email), companyDomains: ['marsa.example'] });
const ctx = { isInsideAddress: isInside, commonMailbox: 'rfq@marsa.example', users };

const CUSTOMER_BODY = 'Dear team,\nPlease quote 2 x 40HC from Shanghai to Hamad.\nCargo: auto parts.\nRegards, Ahmed';
const inline = (note: string) => `${note}\n\n---------- Forwarded message ---------\nFrom: Ahmed Saleh <ahmed@argus.example>\nDate: Tue, 10 Nov 2026 at 09:15\nSubject: RFQ Shanghai to Hamad\nTo: omar@marsa.example\n\n${CUSTOMER_BODY}`;

describe('forward headers', () => {
  it('English "-- Forwarded message --" (Gmail)', () => {
    const f = parseForward(inline('Pls handle'))!;
    expect(f).toMatchObject({ from: 'ahmed@argus.example', fromName: 'Ahmed Saleh', subject: 'RFQ Shanghai to Hamad', note: 'Pls handle' });
    expect(f.body).toContain('Please quote 2 x 40HC');
  });
  it('Outlook block with no separator line', () => {
    const f = parseForward('FYI\n\nFrom: Ahmed Saleh <ahmed@argus.example>\nSent: Tuesday, November 10, 2026 9:15 AM\nTo: Omar\nSubject: Rates\n\nPlease quote ...')!;
    expect(f).toMatchObject({ from: 'ahmed@argus.example', subject: 'Rates', note: 'FYI' });
  });
  it('Arabic Outlook block', () => {
    const f = parseForward('للتنفيذ\n\nمن: أحمد صالح <ahmed@argus.example>\nتم الإرسال: الثلاثاء، 10 نوفمبر 2026 9:15 ص\nإلى: عمر\nالموضوع: عرض سعر شحن\n\nنريد عرض سعر لحاوية 40HC من شنغهاي إلى حمد')!;
    expect(f).toMatchObject({ from: 'ahmed@argus.example', subject: 'عرض سعر شحن', note: 'للتنفيذ' });
    expect(f.body).toContain('نريد عرض سعر');
  });
  it('French and German blocks', () => {
    expect(parseForward('Bonjour\n\nDe : Jean <jean@x.example>\nEnvoyé : mardi 10 novembre 2026\nÀ : Omar\nObjet : Demande de prix\n\ntexte')).toMatchObject({ from: 'jean@x.example', subject: 'Demande de prix' });
    expect(parseForward('Hallo\n\nVon: Hans <hans@x.example>\nGesendet: Dienstag, 10. November 2026\nAn: Omar\nBetreff: Preisanfrage\n\nText')).toMatchObject({ from: 'hans@x.example', subject: 'Preisanfrage' });
  });
  it('a mail with no forward block has none; a customer\'s own "From:" line is not one', () => {
    expect(hasForwardBlock('Please quote.\nFrom: Busan\nTo: Doha\n')).toBe(false);
  });
  it('forward subjects, including Arabic', () => {
    for (const s of ['Fwd: x', 'FW: x', 'TR: x', 'WG: x', 'إعادة توجيه: عرض سعر', 'محول: عرض']) expect(isForwardSubject(s), s).toBe(true);
    for (const s of ['Re: x', 'Quote', 'Forward looking']) expect(isForwardSubject(s), s).toBe(false);
  });
});

describe('unwrapping a forward: the customer is the innermost outside sender', () => {
  it('an inline forward', async () => {
    const m = mail({ subject: 'Fwd: RFQ Shanghai to Hamad', text: inline('Pls handle') });
    const u = await unwrapForwards(m, isInside);
    expect(u.status).toBe('found');
    expect(u.outside).toMatchObject({ from: 'ahmed@argus.example', fromName: 'Ahmed Saleh', via: 'inline' });
    expect(u.chain[0]!.body).toBe('Pls handle');
    expect(u.outside!.body).toContain('Please quote 2 x 40HC');
  });
  it('an attached .eml', async () => {
    const orig = eml({ from: 'ahmed@argus.example', fromName: 'Ahmed Saleh', subject: 'RFQ Shanghai to Hamad', body: CUSTOMER_BODY, messageId: '<cust-1@argus.example>' });
    const m = mail({ subject: 'FW: RFQ', text: 'See attached', attachments: [{ filename: 'RFQ.eml', mime: 'message/rfc822', bytes: orig }] });
    const u = await unwrapForwards(m, isInside);
    expect(u.status).toBe('found');
    expect(u.outside).toMatchObject({ from: 'ahmed@argus.example', via: 'attached', messageId: '<cust-1@argus.example>' });
    expect(u.outside!.body).toContain('Cargo: auto parts');
  });
  it('an attachment that is not a mail is skipped, never fatal', async () => {
    const m = mail({ subject: 'x', text: 'hi', attachments: [{ filename: 'bad.eml', mime: 'message/rfc822', bytes: new Uint8Array([1, 2, 3]) }] });
    const u = await unwrapForwards(m, isInside);
    expect(u.status).toBe('no_outside_sender');
  });
  it('a forward of a forward: the innermost outside sender wins', async () => {
    const text = `Pls see\n\n---------- Forwarded message ---------\nFrom: Omar Haddad <omar@marsa.example>\nSubject: Fwd: RFQ Shanghai to Hamad\nTo: sara@marsa.example\n\nCan you take this?\n\n---------- Forwarded message ---------\nFrom: Ahmed Saleh <ahmed@argus.example>\nSubject: RFQ Shanghai to Hamad\nTo: omar@marsa.example\n\n${CUSTOMER_BODY}`;
    const u = await unwrapForwards(mail({ subject: 'Fwd: Fwd: RFQ', text }), isInside);
    expect(u.depth).toBe(2);
    expect(u.chain.map((c) => c.from)).toEqual(['sara@marsa.example', 'omar@marsa.example', 'ahmed@argus.example']);
    expect(u.outside).toMatchObject({ from: 'ahmed@argus.example' });
    expect(u.chain[1]!.body).toBe('Can you take this?');
  });
  it('a forward attached inside an attached mail', async () => {
    const inner = eml({ from: 'ahmed@argus.example', subject: 'RFQ', body: CUSTOMER_BODY });
    const middle = eml({ from: 'omar@marsa.example', subject: 'Fwd: RFQ', body: 'take this', attach: [{ filename: 'orig.eml', mime: 'message/rfc822', data: inner }] });
    const u = await unwrapForwards(mail({ subject: 'Fwd: Fwd: RFQ', text: 'see', attachments: [{ filename: 'm.eml', mime: 'message/rfc822', bytes: middle }] }), isInside);
    expect(u.outside).toMatchObject({ from: 'ahmed@argus.example' });
    expect(u.depth).toBe(2);
  });
  it('an Arabic Outlook forward block', async () => {
    const text = 'للتنفيذ\n\nمن: أحمد صالح <ahmed@argus.example>\nتم الإرسال: الثلاثاء، 10 نوفمبر 2026 9:15 ص\nإلى: عمر\nالموضوع: عرض سعر شحن\n\nنريد عرض سعر لحاوية 40HC من شنغهاي إلى حمد';
    const u = await unwrapForwards(mail({ subject: 'إعادة توجيه: عرض سعر شحن', text }), isInside);
    expect(u.outside).toMatchObject({ from: 'ahmed@argus.example', fromName: 'أحمد صالح', subject: 'عرض سعر شحن' });
  });
  it('NO outside sender found is an explicit result', async () => {
    const text = 'FYI\n\n---------- Forwarded message ---------\nFrom: Omar Haddad <omar@marsa.example>\nSubject: note\nTo: sara@marsa.example\n\nInternal note only';
    const u = await unwrapForwards(mail({ subject: 'Fwd: note', text }), isInside);
    expect(u).toMatchObject({ status: 'no_outside_sender', outside: null });
    const bare = await unwrapForwards(mail({ subject: 'FW: something', text: 'no block, nothing attached' }), isInside);
    expect(bare).toMatchObject({ status: 'no_outside_sender', depth: 0 });
  });
  it('a public webmail sender inside the forward is outside, even when the domain is listed', async () => {
    const check = makeInsideCheck({ userEmails: [], companyDomains: ['marsa.example', 'gmail.com'] });
    const text = inline('x').replace('ahmed@argus.example', 'ahmed.s@gmail.com');
    const u = await unwrapForwards(mail({ subject: 'Fwd: x', text }), check);
    expect(u.outside).toMatchObject({ from: 'ahmed.s@gmail.com' });
  });
});

describe('classifying a mail from inside', () => {
  it('forward: by subject, inline block, attached mail', async () => {
    const a = await classifyInside(mail({ subject: 'Fwd: RFQ', text: inline('allot: omar') }), ctx);
    expect(a).toMatchObject({ shape: 'forward', requester: { address: 'sara@marsa.example', name: 'Sara Khan' }, customer: { address: 'ahmed@argus.example', name: 'Ahmed Saleh' }, noOutsideSender: false });
    expect(a.allot).toMatchObject({ status: 'matched', userId: 'u-omar' });
    if (a.shape === 'forward') expect(a.original.body).toContain('Cargo: auto parts');
    const b = await classifyInside(mail({ subject: 'Hello', text: inline('see below') }), ctx);
    expect(b.shape).toBe('forward');
    const c = await classifyInside(mail({ subject: 'RFQ', text: 'see attached', attachments: [{ filename: 'x.eml', mime: 'message/rfc822', bytes: eml({ from: 'ahmed@argus.example', subject: 'RFQ', body: CUSTOMER_BODY }) }] }), ctx);
    expect(c).toMatchObject({ shape: 'forward', customer: { address: 'ahmed@argus.example' } });
  });
  it('a forward with no outside sender holds for a person: customer null', async () => {
    const c = await classifyInside(mail({ subject: 'Fwd: note', text: 'FYI only' }), ctx);
    expect(c).toMatchObject({ shape: 'forward', customer: null, noOutsideSender: true });
  });
  it('a plain request', async () => {
    const c = await classifyInside(mail({ subject: 'Quote', text: 'Please quote ABC Trading, 2 x 40HC Shanghai to Hamad, contact Ahmed', to: ['rfq@marsa.example', 'omar@marsa.example'] }), ctx);
    expect(c.shape).toBe('plain_request');
    expect(c.allot).toMatchObject({ status: 'matched', userId: 'u-omar' }); // coordinator in To beside the common mailbox
  });
  it('a reply with quoted history is not a forward', async () => {
    const c = await classifyInside(mail({ subject: 'Re: rates', text: 'Please quote 1 x 40HC Busan to Hamad\n\nFrom: Ahmed <ahmed@argus.example>\nSent: Tuesday\nTo: Sara\nSubject: rates\n\nold' }), ctx);
    expect(c.shape).toBe('plain_request');
  });
  it('anything else from inside is "other"', async () => {
    const c = await classifyInside(mail({ subject: 'Lunch', text: 'Lunch on Thursday?' }), ctx);
    expect(c.shape).toBe('other');
  });
  it('the sender check: an inside address that fails it is not read; outsiders are outsiders; webmail is never inside', () => {
    expect(insideStanding(mail(), isInside)).toBe('inside');
    expect(insideStanding(mail({ senderCheck: { verified: false, note: 'spf fail' } }), isInside)).toBe('inside_unverified');
    expect(insideStanding(mail({ from: { address: 'x@other.example', name: null } }), isInside)).toBe('outside');
    expect(insideStanding(mail({ from: { address: 'x@gmail.com', name: null } }), makeInsideCheck({ userEmails: [], companyDomains: ['gmail.com'] }))).toBe('outside');
  });
});
