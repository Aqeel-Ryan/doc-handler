import { describe, expect, it } from 'vitest';
import { base32, fromBase32, hotp, newTotpSecret, otpauthUri, totpStep, verifyTotp } from '../src/totp.ts';

// RFC 4226 appendix D (secret "12345678901234567890") and RFC 6238 appendix B (SHA-1, 8 digits -> last 6 here).
const RFC_SECRET = Buffer.from('12345678901234567890');
describe('hotp / totp', () => {
  it('matches the RFC 4226 test vectors', () => {
    const want = ['755224', '287082', '359152', '969429', '338314', '254676', '287922', '162583', '399871', '520489'];
    want.forEach((w, i) => expect(hotp(RFC_SECRET, i)).toBe(w));
  });
  it('matches the RFC 6238 SHA-1 vectors', () => {
    // 8-digit values 94287082 (t=59), 07081804 (t=1111111109), 14050471 (t=1111111111), 89005924 (t=1234567890): last six digits
    for (const [t, six] of [[59, '287082'], [1111111109, '081804'], [1111111111, '050471'], [1234567890, '005924']] as const) {
      expect(hotp(RFC_SECRET, Math.floor(t / 30))).toBe(six);
    }
  });
  it('base32 round-trips', () => {
    const s = newTotpSecret();
    expect(s).toMatch(/^[A-Z2-7]{32}$/);
    expect(base32(fromBase32(s))).toBe(s);
    expect(fromBase32('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ').toString()).toBe('12345678901234567890');
  });
  const secret = base32(RFC_SECRET);
  const at = new Date(59_000);
  it('accepts the current code and one step either side, refuses further', () => {
    expect(verifyTotp(secret, '287082', at)).toBe(1);
    expect(verifyTotp(secret, hotp(RFC_SECRET, 0), at)).toBe(0);
    expect(verifyTotp(secret, hotp(RFC_SECRET, 2), at)).toBe(2);
    expect(verifyTotp(secret, hotp(RFC_SECRET, 3), at)).toBeNull();
  });
  it('a step cannot be used twice', () => {
    expect(verifyTotp(secret, '287082', at, 0)).toBe(1);
    expect(verifyTotp(secret, '287082', at, 1)).toBeNull();
  });
  it('refuses malformed codes', () => {
    for (const bad of ['', '12345', '1234567', 'abcdef', '28708 2x']) expect(verifyTotp(secret, bad, at)).toBeNull();
    expect(verifyTotp(secret, '287 082', at)).toBe(1);
  });
  it('builds an authenticator link', () => {
    expect(otpauthUri('ABC', 'a@b.co')).toBe('otpauth://totp/MARSA:a%40b.co?secret=ABC&issuer=MARSA&algorithm=SHA1&digits=6&period=30');
    expect(totpStep(new Date(60_000))).toBe(2);
  });
});
