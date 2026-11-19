import { describe, expect, it, vi } from 'vitest';
import { deliver, windowOpen, WINDOW_HOURS, type ChannelAdapter, type Out, type SendAuthority } from '../src/index.ts';

const H = 3_600_000;
const fakeAdapter = (kind: 'whatsapp' | 'telegram') => {
  const sent: Out[] = [];
  const a: ChannelAdapter = { kind, verify: () => ({ ok: true }), parse: () => [], async send(_to: string, out: Out, _auth: SendAuthority) { sent.push(out); return { ok: true, providerMessageId: 'p1' }; } };
  return { a, sent };
};
const text: Out = { kind: 'text', text: 'hello' };
const template = { name: 'marsa_update', language: 'en' };

describe('the 24-hour window', () => {
  const now = new Date('2026-11-19T12:00:00Z');
  it('is open for 24 hours after the person\'s last message, and closed after', () => {
    expect(WINDOW_HOURS).toBe(24);
    expect(windowOpen(new Date(now.getTime() - 1 * H), now)).toBe(true);
    expect(windowOpen(new Date(now.getTime() - 23.9 * H), now)).toBe(true);
    expect(windowOpen(new Date(now.getTime() - 24 * H), now)).toBe(false);
    expect(windowOpen(new Date(now.getTime() - 48 * H), now)).toBe(false);
    expect(windowOpen(null, now)).toBe(false);
  });
});

describe('WhatsApp sends free-form only inside the window', () => {
  it('inside: the message as written', async () => {
    const { a, sent } = fakeAdapter('whatsapp');
    const d = await deliver(a, '+97450000001', text, { inWindow: true, template });
    expect(d).toMatchObject({ sent: true, template: false });
    expect(sent).toEqual([text]);
  });
  it('outside, with a template configured: only the template goes, never the free text', async () => {
    const { a, sent } = fakeAdapter('whatsapp');
    const d = await deliver(a, '+97450000001', text, { inWindow: false, template, templateParams: ['hello'] });
    expect(d).toMatchObject({ sent: true, template: true });
    expect(sent).toEqual([{ kind: 'template', name: 'marsa_update', language: 'en', params: ['hello'] }]);
  });
  it('outside, with no template: nothing is sent, and the log says why', async () => {
    const { a, sent } = fakeAdapter('whatsapp');
    const log = vi.fn();
    expect(await deliver(a, '+97450000001', text, { inWindow: false, template: null }, log)).toEqual({ sent: false, reason: 'outside_window_no_template' });
    expect(sent).toEqual([]);
    expect(log.mock.calls[0]![0]).toMatch(/outside the 24-hour window and no template/);
  });
  it('a template itself may go outside the window', async () => {
    const { a, sent } = fakeAdapter('whatsapp');
    const t: Out = { kind: 'template', name: 'x', language: 'en', params: [] };
    expect((await deliver(a, '+1', t, { inWindow: false, template: null })).sent).toBe(true);
    expect(sent).toEqual([t]);
  });
  it('Telegram has no window', async () => {
    const { a, sent } = fakeAdapter('telegram');
    expect((await deliver(a, '424242', text, { inWindow: false, template: null })).sent).toBe(true);
    expect(sent).toEqual([text]);
  });
  it('a failed send is reported, not thrown', async () => {
    const a: ChannelAdapter = { kind: 'whatsapp', verify: () => ({ ok: true }), parse: () => [], send: async () => ({ ok: false, error: 'HTTP 500' }) };
    expect(await deliver(a, '+1', text, { inWindow: true, template: null })).toEqual({ sent: false, reason: 'send_failed', error: 'HTTP 500' });
  });
});
