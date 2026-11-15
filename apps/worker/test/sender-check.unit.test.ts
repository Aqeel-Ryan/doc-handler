import { describe, expect, it } from 'vitest';
import { senderCheck } from '../src/sales.ts';

describe('is the sender who they say they are', () => {
  const base = { from: 'sara@argus.example', replyTo: null, authenticationResults: null };
  it('trusts a mail with no complaints, and one whose Reply-To is the sender', () => {
    expect(senderCheck(base)).toEqual({ senderUnverified: false, senderNote: null });
    expect(senderCheck({ ...base, replyTo: 'Sara@Argus.example' })).toEqual({ senderUnverified: false, senderNote: null });
    expect(senderCheck({ ...base, authenticationResults: 'mx.google.com; spf=pass smtp.mailfrom=argus.example; dkim=pass; dmarc=pass' }).senderUnverified).toBe(false);
  });
  it('distrusts a failed DMARC, or SPF/DKIM failing with no pass, and says why', () => {
    expect(senderCheck({ ...base, authenticationResults: 'mx.google.com; dmarc=fail (p=REJECT)' })).toMatchObject({ senderUnverified: true, senderNote: expect.stringMatching(/SPF \/ DKIM \/ DMARC/) });
    expect(senderCheck({ ...base, authenticationResults: 'spf=fail; dkim=none' }).senderUnverified).toBe(true);
  });
  it('distrusts a Reply-To that points to a different address, the usual sign of a spoofed or redirected mail', () => {
    expect(senderCheck({ ...base, replyTo: 'attacker@evil.example' })).toMatchObject({ senderUnverified: true, senderNote: expect.stringContaining('attacker@evil.example') });
    expect(senderCheck({ ...base, replyTo: 'sales@argus.example' }).senderUnverified).toBe(true); // even the same company: confirm before changing anything
  });
});
