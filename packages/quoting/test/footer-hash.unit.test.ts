// The content hash covers the footer snapshot (decision 36): what is reviewed is what is sent. A draft without a footer hashes exactly as it did before the footer existed.
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { messageHash } from '../src/send/hash.ts';

const base = { to_addrs: ['A@x.test'], cc_addrs: [], subject: 'S', body: 'Body', attachment_sha256: null };
const footer = { footer_user_id: 'u1', footer_version: 3, footer_text: 'Sara\nAcme', footer_html: '<div>Sara</div>', footer_logo_key: 'footers/t/u1/k.png', footer_logo_sha256: 'a'.repeat(64) };

describe('messageHash and the footer', () => {
  it('no footer: exactly the hash a draft always had (the old formula, byte for byte)', () => {
    const old = createHash('sha256').update(JSON.stringify([['a@x.test'], [], 'S', 'Body', null])).digest('hex');
    expect(messageHash(base)).toBe(old);
    expect(messageHash({ ...base, footer_version: null, footer_text: null })).toBe(old);
  });
  it('a footer changes the hash, and so does every part of it: the text, the HTML, the logo\'s key, the logo\'s bytes (sha256), the version and whose it is', () => {
    const h = messageHash({ ...base, ...footer });
    expect(h).not.toBe(messageHash(base));
    for (const change of [{ footer_text: 'Sara\nAcme 2' }, { footer_html: '<div>Sara!</div>' }, { footer_logo_key: 'footers/t/u1/other.png' }, { footer_logo_sha256: 'b'.repeat(64) }, { footer_version: 4 }, { footer_user_id: 'u2' }, { footer_logo_key: null, footer_logo_sha256: null }]) {
      expect(messageHash({ ...base, ...footer, ...change }), JSON.stringify(change)).not.toBe(h);
    }
    expect(messageHash({ ...base, ...footer })).toBe(h);   // and the same footer is the same hash
  });
});
