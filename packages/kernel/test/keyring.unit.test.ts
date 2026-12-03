import { createCipheriv, randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { activeKey, allKeys, keyIdOf, loadKeyring, needsReencrypt, open, seal, UNVERSIONED } from '../src/keyring.ts';

const k = () => randomBytes(32).toString('base64');
const A = k(), B = k(), C = k();

/** The two record formats that existed before key ids. */
function legacyMfa(plain: string, key: string) {
  const iv = randomBytes(12); const c = createCipheriv('aes-256-gcm', Buffer.from(key, 'base64'), iv);
  const ct = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return [iv, c.getAuthTag(), ct].map((b) => b.toString('base64')).join('.');
}
const legacyMail = (plain: string, key: string) => `v1.${legacyMfa(plain, key)}`;

describe('the key ring', () => {
  it('seals with the active key and the record names it', () => {
    const env = { MFA_KEY: A };
    const s = seal('MFA', 'secret-1', env);
    expect(s.startsWith('v2.default.')).toBe(true);
    expect(keyIdOf(s)).toBe('default');
    expect(open('MFA', s, env)).toEqual({ plaintext: 'secret-1', keyId: 'default', usedKey: 'default', bound: false });
  });

  it('several keys are active together: old records open, new ones use the active key, the first listed is active by default', () => {
    const before = seal('MAIL', '{"a":1}', { MAIL_TOKEN_KEY: A });
    const env = { MAIL_TOKEN_KEY: A, MAIL_TOKEN_KEYS: `2027a=${B}` };
    expect(loadKeyring('MAIL', env).active).toBe('2027a');
    expect(open('MAIL', before, env).plaintext).toBe('{"a":1}');
    const after = seal('MAIL', '{"a":2}', env);
    expect(keyIdOf(after)).toBe('2027a');
    expect(needsReencrypt('MAIL', before, env)).toBe(true);
    expect(needsReencrypt('MAIL', after, env)).toBe(false);
    // the active key can be pinned back, e.g. to roll a rotation back
    expect(keyIdOf(seal('MAIL', 'x', { ...env, MAIL_TOKEN_KEY_ACTIVE: 'default' }))).toBe('default');
    expect(allKeys('MAIL', env)).toHaveLength(2);
    expect(activeKey('MAIL', env)!.equals(Buffer.from(B, 'base64'))).toBe(true);
  });

  it('records from before key ids still open (both formats) and are reported as needing the job', () => {
    const env = { MFA_KEY: B, MFA_KEYS: `x=${A}`, MAIL_TOKEN_KEY: C };
    const m = legacyMfa('totp-secret', A);
    expect(keyIdOf(m)).toBe(UNVERSIONED);
    expect(open('MFA', m, env)).toMatchObject({ plaintext: 'totp-secret', keyId: UNVERSIONED, usedKey: 'x' });
    const t = legacyMail('{"t":1}', C);
    expect(open('MAIL', t, env)).toMatchObject({ plaintext: '{"t":1}', keyId: UNVERSIONED, usedKey: 'default' });
    expect(needsReencrypt('MFA', m, env)).toBe(true);
  });

  it('a dropped key, a changed record, a wrong key and another purpose all fail, and the error carries no key or value', () => {
    const s = seal('MFA', 'top-secret-value', { MFA_KEY: A });
    expect(() => open('MFA', s, { MFA_KEY: B })).toThrow(/key "default" does not open/);
    expect(() => open('MFA', s, { MFA_KEYS: `other=${B}` })).toThrow(/sealed with key "default", which is not loaded/);
    const parts = s.split('.'); parts[4] = Buffer.from('tampered-bytes').toString('base64');
    expect(() => open('MFA', parts.join('.'), { MFA_KEY: A })).toThrow(/does not open/);
    // the purpose is bound in: the same key used as the mail key does not open an MFA record by relabelling it
    expect(() => open('MAIL', s, { MAIL_TOKEN_KEY: A })).toThrow();
    for (const e of [() => open('MFA', s, { MFA_KEY: B })]) { try { e(); } catch (err) { expect(String(err)).not.toContain(A); expect(String(err)).not.toContain('top-secret-value'); } }
    expect(() => open('MFA', 'not a record', { MFA_KEY: A })).toThrow(/unreadable/);
  });

  it('refuses malformed configuration, naming the variable and never the value', () => {
    expect(() => loadKeyring('MFA', { MFA_KEY: 'short' })).toThrow(/MFA_KEY: every key/);
    expect(() => loadKeyring('MFA', { MFA_KEYS: `bad id=${A}` })).toThrow(/MFA_KEYS: each entry/);
    expect(() => loadKeyring('MFA', { MFA_KEYS: `a=${A},a=${B}` })).toThrow(/listed twice/);
    expect(() => loadKeyring('MFA', { MFA_KEYS: `default=${B}`, MFA_KEY: A })).toThrow(/different key/);
    expect(() => loadKeyring('MFA', { MFA_KEY: A, MFA_KEY_ACTIVE: 'nope' })).toThrow(/not among the loaded keys/);
    expect(() => seal('MFA', 'x', {})).toThrow(/MFA_KEY is not set/);
    expect(activeKey('MFA', {})).toBeNull();
  });
});
