import { describe, expect, it } from 'vitest';
import { verify } from '@node-rs/argon2';
import { AuthError, assertSafeAuthConfig, checkPassword, delaySeconds, hashPassword, MIN_PASSWORD, normaliseEmail, sameHash, sha256, subjectOf } from '../src/index.ts';

describe('password rules', () => {
  it('needs at least 10 characters and at most 200', () => {
    expect(MIN_PASSWORD).toBe(10);
    expect(() => checkPassword('123456789')).toThrow(AuthError);
    expect(() => checkPassword('1234567890')).not.toThrow();
    expect(() => checkPassword('x'.repeat(200))).not.toThrow();
    expect(() => checkPassword('x'.repeat(201))).toThrow(/too long/);
    try { checkPassword('short'); } catch (e) { expect((e as AuthError).code).toBe('weak_password'); }
  });
  it('hashes with Argon2id and the old parameters (19 MiB, 2 passes, 1 lane)', async () => {
    const h = await hashPassword('a password of length');
    expect(h).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
    expect(await verify(h, 'a password of length')).toBe(true);
    expect(await verify(h, 'another password!')).toBe(false);
  });
  it('small helpers', () => {
    expect(normaliseEmail('  A@B.Co ')).toBe('a@b.co');
    expect(sha256('x')).toHaveLength(64);
    expect(sameHash('abc', 'abc')).toBe(true);
    expect(sameHash('abc', 'abd')).toBe(false);
    expect(sameHash('abc', 'ab')).toBe(false);
    expect(subjectOf(' A@b.co ')).toBe(subjectOf('a@b.co'));
  });
  it('sign-in waits: three free tries, then the wait doubles, never above 15 minutes', () => {
    expect(delaySeconds(3)).toBe(0);
    expect(delaySeconds(4)).toBe(4);
    expect(delaySeconds(5)).toBe(8);
    expect(delaySeconds(30)).toBe(900);
  });
  it('a production start refuses a development shortcut', () => {
    expect(() => assertSafeAuthConfig({ NODE_ENV: 'development', COOKIE_INSECURE_DEV: '1' })).not.toThrow();
    expect(() => assertSafeAuthConfig({ NODE_ENV: 'production', COOKIE_INSECURE_DEV: '1' })).toThrow(/COOKIE_INSECURE_DEV/);
    expect(() => assertSafeAuthConfig({ NODE_ENV: 'production' })).toThrow(/WEB_ORIGIN/);
  });
});
