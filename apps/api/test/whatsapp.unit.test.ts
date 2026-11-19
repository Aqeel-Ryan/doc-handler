import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { looksLikeCode, normaliseCode, showCode } from '@marsa/access';
import { parseButton, parseText } from '../src/modules/whatsapp/commands.ts';
import { incomingMessages, payloadFor, validSignature, waConfig } from '../src/modules/whatsapp/client.ts';
import { codeIn } from '../src/modules/whatsapp/handle.ts';

describe('what a person types', () => {
  it('greetings and the card numbers', () => {
    for (const t of ['hi', 'Hello!', '/start', 'menu', '?']) expect(parseText(t)).toEqual({ kind: 'help' });
    expect(parseText('1')).toEqual({ kind: 'shipments' });
    expect(parseText('2')).toEqual({ kind: 'jobs' });
    expect(parseText('3')).toEqual({ kind: 'review' });
  });
  it('status, with or without a slash, and a bare reference', () => {
    expect(parseText('/status MRS-4448')).toEqual({ kind: 'status', arg: 'MRS-4448' });
    expect(parseText('status of mrs-4448')).toEqual({ kind: 'status', arg: 'mrs-4448' });
    expect(parseText('status')).toEqual({ kind: 'shipments' });
    expect(parseText('JOB-2026-0001')).toEqual({ kind: 'status', arg: 'JOB-2026-0001' });
  });
  it('free questions are not guessed at', () => {
    expect(parseText('where is my container going and when')).toEqual({ kind: 'unknown' });
    expect(parseText('')).toEqual({ kind: 'unknown' });
    expect(parseText('x'.repeat(500))).toEqual({ kind: 'unknown' });
  });
  it('buttons carry a command and a valid id only', () => {
    const id = '3f2b8c1e-5d4a-4b7e-9a10-1c2d3e4f5a6b';
    expect(parseButton(`open:shipment:${id}`)).toEqual({ kind: 'open', target: 'shipment', id });
    expect(parseButton(`values:${id}`)).toEqual({ kind: 'values', id });
    expect(parseButton(`status:${id}`)).toEqual({ kind: 'summary', id });
    expect(parseButton('status')).toEqual({ kind: 'shipments' });
    expect(parseButton('open:shipment:not-an-id')).toEqual({ kind: 'unknown' });
    expect(parseButton('drop table')).toEqual({ kind: 'unknown' });
  });
});

describe('link codes', () => {
  it('are read however they are typed', () => {
    expect(normaliseCode('abcd-efgh')).toBe('ABCDEFGH');
    expect(looksLikeCode('abcd efgh')).toBe(true);
    expect(looksLikeCode('ABCD-EFG0')).toBe(false); // 0 is never in a code
    expect(showCode('ABCDEFGH')).toBe('ABCD-EFGH');
    expect(codeIn('link ABCD-EFGH')).toBe('ABCDEFGH');
    expect(codeIn('/start abcdefgh')).toBe('ABCDEFGH');
    expect(codeIn('ABCD-EFGH')).toBe('ABCDEFGH');
    expect(codeIn('status MRS-4448')).toBeNull();
    expect(codeIn('hello')).toBeNull();
  });
});

describe('Meta webhook', () => {
  const secret = 's3cret';
  const body = Buffer.from('{"a":1}');
  const sign = (b: Buffer, s = secret) => `sha256=${createHmac('sha256', s).update(b).digest('hex')}`;
  it('accepts only a body signed with the app secret', () => {
    expect(validSignature(body, sign(body), secret)).toBe(true);
    expect(validSignature(body, sign(body, 'other'), secret)).toBe(false);
    expect(validSignature(Buffer.from('{"a":2}'), sign(body), secret)).toBe(false);
    expect(validSignature(body, undefined, secret)).toBe(false);
    expect(validSignature(undefined, sign(body), secret)).toBe(false);
    expect(validSignature(body, 'sha256=zz', secret)).toBe(false);
  });
  it('reads text and button taps, skips receipts', () => {
    const payload = { entry: [{ changes: [{ value: { metadata: { phone_number_id: 'PN' }, statuses: [{ id: 'x' }], messages: [
      { id: 'w1', from: '97450000001', type: 'text', text: { body: 'hi' } },
      { id: 'w2', from: '97450000001', type: 'interactive', interactive: { type: 'button_reply', button_reply: { id: 'jobs', title: 'My jobs' } } },
      { id: 'w3', from: '97450000001', type: 'image' },
    ] } }] }] };
    expect(incomingMessages(payload)).toEqual([
      { id: 'w1', from: '97450000001', text: 'hi', phoneNumberId: 'PN' },
      { id: 'w2', from: '97450000001', buttonId: 'jobs', phoneNumberId: 'PN' },
    ]);
    expect(incomingMessages(null)).toEqual([]);
    expect(incomingMessages({ entry: 'x' })).toEqual([]);
  });
  it('reads a choice from a list', () => {
    const payload = { entry: [{ changes: [{ value: { messages: [{ id: 'w9', from: '97450000001', type: 'interactive', interactive: { type: 'list_reply', list_reply: { id: 'status', title: '1. Status' } } }] } }] }] };
    expect(incomingMessages(payload)).toEqual([{ id: 'w9', from: '97450000001', buttonId: 'status', phoneNumberId: null }]);
  });
  it('is not configured unless all four settings are there', () => {
    expect(waConfig({ WA_TOKEN: 't' } as NodeJS.ProcessEnv)).toBeNull();
    expect(waConfig({ WA_PHONE_NUMBER_ID: 'p', WA_TOKEN: 't', WA_VERIFY_TOKEN: 'v', WA_APP_SECRET: 's' } as NodeJS.ProcessEnv)).toMatchObject({ phoneNumberId: 'p', version: 'v21.0' });
  });
});

describe('what is sent', () => {
  it('reply buttons: at most 3, titles within 20 characters', () => {
    const p = payloadFor('1', { kind: 'buttons', text: 'x', buttons: ['a', 'b', 'c', 'd'].map((id) => ({ id, title: 'A very long button title indeed' })) }) as any;
    expect(p.interactive.action.buttons).toHaveLength(3);
    expect(p.interactive.action.buttons[0].reply.title.length).toBeLessThanOrEqual(20);
  });
  it('a list: at most 10 rows, titles within 24 characters', () => {
    const p = payloadFor('1', { kind: 'list', text: 'x', button: 'Open shipments', rows: Array.from({ length: 12 }, (_, i) => ({ id: `status:${i}`, title: 'JOB-2026-0004 with a long name', description: 'd' })) }) as any;
    expect(p.interactive.type).toBe('list');
    expect(p.interactive.action.sections[0].rows).toHaveLength(10);
    expect(p.interactive.action.sections[0].rows[0].title.length).toBeLessThanOrEqual(24);
  });
  it('a link button needs a public https address; otherwise the link goes in the text', () => {
    const l = (url: string) => payloadFor('1', { kind: 'link', text: 'The shipment on the web.', label: 'Open shipment', url }) as any;
    expect(l('https://app.marsa.example/shipments/1').interactive.action.name).toBe('cta_url');
    for (const u of ['http://localhost:3000/shipments/1', 'http://app.example/x', 'https://marsa.local/x']) {
      const p = l(u);
      expect(p.type).toBe('text');
      expect(p.text.body).toContain(u);
    }
  });
});
