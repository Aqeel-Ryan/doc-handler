import { describe, expect, it } from 'vitest';
import { senderCheck } from '../src/sales.ts';

const GOOGLE_PASS = 'mx.google.com; dkim=pass header.i=@argus.example; spf=pass smtp.mailfrom=argus.example; dmarc=pass (p=REJECT) header.from=argus.example';
const base = { from: 'sara@argus.example', replyTo: null, authenticationResultsAll: [GOOGLE_PASS] };

describe('is the sender who they say they are', () => {
  it('trusts a mail the provider authenticated, with no Reply-To or one that is the sender', () => {
    expect(senderCheck(base, 'google')).toEqual({ senderUnverified: false, senderNote: null });
    expect(senderCheck({ ...base, replyTo: 'Sara@Argus.example' }, 'google').senderUnverified).toBe(false);
  });
  it('a mail with NO authentication result is unverified, not passed', () => {
    expect(senderCheck({ ...base, authenticationResultsAll: [] }, 'google')).toMatchObject({ senderUnverified: true, senderNote: expect.stringMatching(/no authentication result from our mail provider/) });
    expect(senderCheck({ ...base, authenticationResultsAll: undefined }, 'imap').senderUnverified).toBe(true);
  });
  it('distrusts a failed DMARC, or SPF/DKIM failing with no pass, and says why', () => {
    expect(senderCheck({ ...base, authenticationResultsAll: ['mx.google.com; dmarc=fail (p=REJECT)'] }, 'google')).toMatchObject({ senderUnverified: true, senderNote: 'its DMARC check failed' });
    expect(senderCheck({ ...base, authenticationResultsAll: ['mx.google.com; spf=fail; dkim=none'] }, 'google')).toMatchObject({ senderUnverified: true, senderNote: 'its SPF / DKIM check failed' });
  });
  it('a Reply-To that points to a different address is distrusted even when authentication passed', () => {
    expect(senderCheck({ ...base, replyTo: 'attacker@evil.example' }, 'google')).toMatchObject({ senderUnverified: true, senderNote: expect.stringContaining('attacker@evil.example') });
    expect(senderCheck({ ...base, replyTo: 'sales@argus.example' }, 'google').senderUnverified).toBe(true);
  });
  it('a FORGED header is not believed: only the one our provider stamped counts, wherever it sits', () => {
    const forged = 'attacker.example; dmarc=pass; spf=pass; dkim=pass';
    // The attacker adds a passing header; our provider (correctly) records a failure above it.
    expect(senderCheck({ ...base, authenticationResultsAll: ['mx.google.com; dmarc=fail', forged] }, 'google').senderUnverified).toBe(true);
    // The attacker's header is the only one: nothing from our provider, so unverified, not passed.
    expect(senderCheck({ ...base, authenticationResultsAll: [forged] }, 'google')).toMatchObject({ senderUnverified: true, senderNote: expect.stringMatching(/not stamped by our mail provider/) });
    // A forged header that pretends to be Google's name is below the real one, and the real one is first: the real verdict is used.
    expect(senderCheck({ ...base, authenticationResultsAll: ['mx.google.com; dmarc=fail', 'mx.google.com; dmarc=pass'] }, 'google').senderUnverified).toBe(true);
  });
  it('Microsoft: the provider’s own domain counts; a header with no server name counts only when it is the topmost', () => {
    const ms = 'spf=pass (sender IP is 1.2.3.4) smtp.mailfrom=argus.example; dkim=pass; dmarc=pass action=none header.from=argus.example; compauth=pass reason=100';
    expect(senderCheck({ ...base, authenticationResultsAll: [ms] }, 'microsoft').senderUnverified).toBe(false);
    expect(senderCheck({ ...base, authenticationResultsAll: ['DM6PR.protection.outlook.com; spf=pass; dkim=pass; dmarc=pass'] }, 'microsoft').senderUnverified).toBe(false);
    expect(senderCheck({ ...base, authenticationResultsAll: ['spf=fail; dmarc=fail', ms] }, 'microsoft').senderUnverified).toBe(true); // the top one is ours, and it failed
    expect(senderCheck({ ...base, authenticationResultsAll: [ms] }, 'google').senderUnverified).toBe(true); // a header with no server name is not Google's
  });
  it('another provider’s server can be trusted by configuration (TRUSTED_AUTH_SERVERS)', () => {
    const zoho = { ...base, authenticationResultsAll: ['mx.zoho.com; dmarc=pass'] };
    expect(senderCheck(zoho, 'imap').senderUnverified).toBe(true);
    expect(senderCheck(zoho, 'imap', 'mx.zoho.com').senderUnverified).toBe(false);
    expect(senderCheck({ ...base, authenticationResultsAll: ['filter1.mail.example; dmarc=pass'] }, 'imap', '*.mail.example').senderUnverified).toBe(false);
  });
});
