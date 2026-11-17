import { describe, expect, it } from 'vitest';
import { deepLink, parseTgLinkArgs } from '../../../tools/scripts/tg-link-args';

// TELEGRAM T5: the arguments of `pnpm tg:link` and the deep link it prints.
describe('tg:link arguments', () => {
  const T = '0f8c1e52-47a1-4c2a-9e0b-2b1f6f0a9a11';
  it('--user, with or without = and the pnpm "--"', () => {
    expect(parseTgLinkArgs(['--user', 'Owner@Example.com'])).toEqual({ email: 'owner@example.com', tenantId: null });
    expect(parseTgLinkArgs(['--', '--user=a@b.co', `--tenant=${T}`])).toEqual({ email: 'a@b.co', tenantId: T });
  });
  it('refuses a missing, malformed or repeated argument', () => {
    expect(parseTgLinkArgs([])).toEqual({ error: '--user is required.' });
    expect(parseTgLinkArgs(['--user'])).toEqual({ error: '--user needs a value.' });
    expect(parseTgLinkArgs(['--user', 'nope'])).toMatchObject({ error: expect.stringContaining('not an email') });
    expect(parseTgLinkArgs(['--user', 'a@b.co', '--user', 'c@d.co'])).toEqual({ error: '--user given twice.' });
    expect(parseTgLinkArgs(['--user', 'a@b.co', '--tenant', 'x'])).toMatchObject({ error: expect.stringContaining('not a company id') });
    expect(parseTgLinkArgs(['--number', '+97455512345'])).toEqual({ error: 'Unknown argument "--number".' });
  });
  it('the deep link is t.me/<bot>?start=<token>, and the token fits Telegram’s 64 characters', () => {
    const token = 'a'.repeat(43);
    expect(deepLink('@marsa_demo_bot', token)).toBe(`https://t.me/marsa_demo_bot?start=${token}`);
    expect(token.length).toBeLessThanOrEqual(64);
  });
});
