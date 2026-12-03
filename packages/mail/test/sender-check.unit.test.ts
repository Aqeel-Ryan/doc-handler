import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parseEml, senderCheck, trustedAuthentication } from '../src/index.ts';

/** The sender check: only an Authentication-Results stamped by the mailbox provider's own server counts. Synthetic headers only. */
const GOOGLE_PASS = 'mx.google.com; dkim=pass header.i=@customer.example; spf=pass smtp.mailfrom=buyer@customer.example; dmarc=pass (p=REJECT) header.from=customer.example';
const MS_COMPAUTH = 'spf=pass (sender IP is 203.0.113.9) smtp.mailfrom=customer.example; dkim=none (message not signed) header.d=none; dmarc=none action=none header.from=customer.example; compauth=pass reason=100';
const FORGED = 'evil.example; spf=pass; dkim=pass; dmarc=pass header.from=customer.example';

describe('trustedAuthentication', () => {
  it('Google: a pass stamped by mx.google.com is verified', () => {
    expect(trustedAuthentication([GOOGLE_PASS], 'google')).toEqual({ verified: true, note: null });
  });

  it('Microsoft: compauth=pass stamped by an outlook.com server is verified', () => {
    expect(trustedAuthentication([`mail-eur01.protection.outlook.com; ${MS_COMPAUTH}`], 'microsoft').verified).toBe(true);
    expect(trustedAuthentication([`DB8EUR05FT012.eop-eur05.prod.protection.outlook.com 1; ${MS_COMPAUTH}`], 'microsoft').verified).toBe(true);
  });

  it('Microsoft: Exchange Online sometimes stamps no server name; the topmost header (ours) is accepted', () => {
    expect(trustedAuthentication([MS_COMPAUTH], 'microsoft').verified).toBe(true);
  });

  it('a forged header from an unknown authserv-id is ignored, even when it says pass', () => {
    const r = trustedAuthentication([FORGED], 'google');
    expect(r.verified).toBe(false);
    expect(r.note).toMatch(/not stamped by our mail provider/);
  });

  it('a forged header added BELOW the provider\'s own failing header cannot rescue the mail', () => {
    const r = trustedAuthentication(['mx.google.com; spf=fail; dkim=none; dmarc=fail header.from=customer.example', FORGED], 'google');
    expect(r).toEqual({ verified: false, note: 'its DMARC check failed' });
  });

  it('a forged header ABOVE the provider\'s own header is skipped, and the provider\'s own one decides', () => {
    expect(trustedAuthentication([FORGED, GOOGLE_PASS], 'google').verified).toBe(true);
    expect(trustedAuthentication([FORGED, 'mx.google.com; spf=fail; dmarc=fail'], 'google').verified).toBe(false);
  });

  it('a Google server name is not believed for a Microsoft mailbox, and the reverse', () => {
    expect(trustedAuthentication([GOOGLE_PASS], 'microsoft').verified).toBe(false);
    expect(trustedAuthentication([`mx.protection.outlook.com; ${MS_COMPAUTH}`], 'google').verified).toBe(false);
  });

  it('no stamped header at all is unverified, not passed', () => {
    for (const h of [undefined, []]) {
      const r = trustedAuthentication(h, 'google');
      expect(r.verified).toBe(false);
      expect(r.note).toMatch(/no authentication result/);
    }
    // IMAP has no provider server name of its own: nothing is believed unless the operator adds one
    expect(trustedAuthentication(['mx.imap-host.example; dmarc=pass'], 'imap').verified).toBe(false);
  });

  it('TRUSTED_AUTH_SERVERS adds servers (exact names and *.suffix), for any provider', () => {
    expect(trustedAuthentication(['mail.zoho-test.example; dmarc=pass'], 'imap', 'mail.zoho-test.example').verified).toBe(true);
    expect(trustedAuthentication(['in1.relay.example.net; dkim=pass'], 'imap', 'mx.other.example, *.relay.example.net').verified).toBe(true);
    expect(trustedAuthentication(['relay.example.net.evil.example; dkim=pass'], 'imap', '*.relay.example.net').verified).toBe(false);
  });

  it('a failing or inconclusive verdict from the provider is not verified', () => {
    expect(trustedAuthentication(['mx.google.com; spf=fail; dkim=none'], 'google').verified).toBe(false);
    expect(trustedAuthentication(['mx.google.com; spf=none; dkim=none'], 'google').note).toMatch(/did not pass/);
    expect(trustedAuthentication([`x.protection.outlook.com; compauth=fail reason=000`], 'microsoft').verified).toBe(false);
  });
});

describe('senderCheck', () => {
  const base = { from: 'buyer@customer.example', replyTo: null as string | null, authenticationResultsAll: [GOOGLE_PASS] };

  it('verified and no Reply-To: the sender is believed', () => {
    expect(senderCheck(base, 'google')).toEqual({ senderUnverified: false, senderNote: null });
  });

  it('a Reply-To equal to From is fine', () => {
    expect(senderCheck({ ...base, replyTo: 'Buyer@Customer.example' }, 'google').senderUnverified).toBe(false);
  });

  it('a Reply-To different from From is unverified, whatever the authentication says', () => {
    const r = senderCheck({ ...base, replyTo: 'someone@else.example' }, 'google');
    expect(r.senderUnverified).toBe(true);
    expect(r.senderNote).toMatch(/Reply-To \(someone@else\.example\)/);
  });

  it('no stamped header is unverified', () => {
    expect(senderCheck({ ...base, authenticationResultsAll: [] }, 'google').senderUnverified).toBe(true);
    expect(senderCheck({ ...base, authenticationResultsAll: undefined }, 'imap').senderUnverified).toBe(true);
  });

  it('a forged header is unverified', () => {
    expect(senderCheck({ ...base, authenticationResultsAll: [FORGED] }, 'google').senderUnverified).toBe(true);
  });

  it('works on a parsed mail: the headers come from the message, topmost first', async () => {
    const eml = (extra: string) => Buffer.from(['Authentication-Results: ' + GOOGLE_PASS, extra, 'From: Buyer <buyer@customer.example>', 'To: rfq@us.example', 'Subject: RFQ', 'Message-ID: <1@customer.example>', '', 'Need a quote.', ''].filter((l) => l !== null).join('\r\n'));
    const plain = await parseEml(eml('X-Test: 1'));
    expect(senderCheck(plain, 'google').senderUnverified).toBe(false);
    const redirected = await parseEml(eml('Reply-To: other@else.example'));
    expect(redirected.replyTo).toBe('other@else.example');
    expect(senderCheck(redirected, 'google').senderUnverified).toBe(true);
    const spoofed = await parseEml(new Uint8Array(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'spoofed-from.eml'))));
    expect(senderCheck(spoofed, 'google').senderUnverified).toBe(true);
  });
});
