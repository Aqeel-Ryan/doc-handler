import { describe, expect, it } from 'vitest';
import { checkLines, maskNumber, parseLinkArgs as parse, pickAccount, type AccountMatch } from '../../../tools/scripts/wa-link-args';

// pnpm wa:link (tools/scripts/wa-link.ts): the pure parts, without a database. The script passes in @marsa/channels'
// e164() (tested in packages/channels); this copy of its rule keeps the web app's typecheck off the package sources.
const e164 = (raw: string) => {
  const digits = raw.replace(/[\s().-]/g, '').replace(/^\+/, '');
  return /^[1-9]\d{6,14}$/.test(digits) ? `+${digits}` : null;
};
const parseLinkArgs = (argv: string[]) => parse(argv, e164);

describe('wa:link arguments', () => {
  it('reads --user and --number, lower-cases the email and normalises the number to E.164', () => {
    expect(parseLinkArgs(['--user', 'Owner@Example.COM', '--number', '+973 1234 5678'])).toEqual({ email: 'owner@example.com', number: '+97312345678', tenantId: null });
    expect(parseLinkArgs(['--', '--user=owner@example.com', '--number=+1 (555) 010-0199'])).toEqual({ email: 'owner@example.com', number: '+15550100199', tenantId: null });
  });

  it('keeps --tenant only as a company id', () => {
    const t = '00000000-0000-4000-8000-000000000001';
    expect(parseLinkArgs(['--user', 'a@b.co', '--number', '+97312345678', '--tenant', t])).toEqual({ email: 'a@b.co', number: '+97312345678', tenantId: t });
    expect(parseLinkArgs(['--user', 'a@b.co', '--number', '+97312345678', '--tenant', 'demo'])).toEqual({ error: '"demo" is not a company id.' });
  });

  it('refuses a missing, repeated or unknown argument', () => {
    expect(parseLinkArgs(['--number', '+97312345678'])).toEqual({ error: '--user is required.' });
    expect(parseLinkArgs(['--user', 'a@b.co'])).toEqual({ error: '--number is required.' });
    expect(parseLinkArgs(['--user', '--number', '+97312345678'])).toEqual({ error: '--user needs a value.' });
    expect(parseLinkArgs(['--user', 'a@b.co', '--user', 'c@d.co', '--number', '+97312345678'])).toEqual({ error: '--user given twice.' });
    expect(parseLinkArgs(['--user', 'a@b.co', '--number', '+97312345678', '--verified'])).toEqual({ error: 'Unknown argument "--verified".' });
    expect(parseLinkArgs(['--user', 'not-an-email', '--number', '+97312345678'])).toEqual({ error: '"not-an-email" is not an email address.' });
  });

  it('refuses a number without its country code, and one that is not E.164', () => {
    expect(parseLinkArgs(['--user', 'a@b.co', '--number', '0501234567'])).toMatchObject({ error: expect.stringContaining('has no country code') });
    expect(parseLinkArgs(['--user', 'a@b.co', '--number', '97312345678'])).toMatchObject({ error: expect.stringContaining('has no country code') });
    expect(parseLinkArgs(['--user', 'a@b.co', '--number', '+0123456789'])).toMatchObject({ error: expect.stringContaining('not a phone number in E.164 form') });
    expect(parseLinkArgs(['--user', 'a@b.co', '--number', '+12345'])).toMatchObject({ error: expect.stringContaining('not a phone number in E.164 form') });
    expect(parseLinkArgs(['--user', 'a@b.co', '--number', '+9731234567890123'])).toMatchObject({ error: expect.stringContaining('not a phone number in E.164 form') });
  });
});

describe('wa:link picks the account from the email', () => {
  const A = '00000000-0000-4000-8000-00000000000a';
  const B = '00000000-0000-4000-8000-00000000000b';
  const m = (tenantId: string, status = 'active'): AccountMatch => ({ tenantId, userId: `u-${tenantId.slice(-1)}-${status}`, status });

  it('one active account: that one, whatever company it is in', () => {
    expect(pickAccount([m(B)], 'a@b.co', null)).toEqual(m(B));
    expect(pickAccount([m(A, 'disabled'), m(B)], 'a@b.co', null)).toEqual(m(B));
  });

  it('no account, or only an inactive one: a clear line', () => {
    expect(pickAccount([], 'a@b.co', null)).toEqual({ error: 'No account with the email a@b.co.' });
    expect(pickAccount([m(A, 'disabled')], 'a@b.co', null)).toEqual({ error: 'The account for a@b.co is not active (disabled). Only active staff can be linked.' });
  });

  it('active in two companies: asks for --tenant, and --tenant picks', () => {
    const both = [m(A), m(B)];
    expect(pickAccount(both, 'a@b.co', null)).toEqual({ error: `a@b.co has an active account in 2 companies (${A}, ${B}). Pick one with --tenant <company id>.` });
    expect(pickAccount(both, 'a@b.co', A)).toEqual(m(A));
    expect(pickAccount([m(A)], 'a@b.co', B)).toEqual({ error: `No account with the email a@b.co in company ${B}.` });
  });
});

describe('wa:link checks', () => {
  const all = { registered: true, reachable: true, samePerson: true, agentOn: true };

  it('passes when the webhook path finds the number for this person', () => {
    const r = checkLines(all);
    expect(r.ok).toBe(true);
    expect(r.lines.every((l) => l.startsWith('pass'))).toBe(true);
  });

  it('the agent switch off is a warning, not a failure', () => {
    const r = checkLines({ ...all, agentOn: false });
    expect(r.ok).toBe(true);
    expect(r.lines[3]).toMatch(/^warn {2}the agent prototype is off/);
  });

  it.each(['registered', 'reachable', 'samePerson'] as const)('fails when %s does not hold', (k) => {
    const r = checkLines({ ...all, [k]: false });
    expect(r.ok).toBe(false);
    expect(r.lines.filter((l) => l.startsWith('FAIL'))).toHaveLength(1);
  });

  it('shows only the last 4 digits', () => {
    expect(maskNumber('+97312345678')).toBe('+•••••••5678');
    expect(maskNumber('+1234')).toBe('+1234');
  });
});
