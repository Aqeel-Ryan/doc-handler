import { describe, expect, it } from 'vitest';
import { messageHash } from '../src/send/hash.ts';

// What the Send route checks (the hash the page read) covers the recipients, the subject, the text and the file: Send all presses the SAME Send for every draft, so each draft is held to all four (decision 45).
const base = { to_addrs: ['a@x.test'], cc_addrs: [] as string[], subject: 'Rate request', body: 'Please quote.', attachment_sha256: null as string | null };
describe('what a Send checks is what the person read', () => {
  it('[answered:send_hash_covers_all] a change to any recipient, the subject, the text or the file changes the hash, so the Send is refused until it is read again', () => {
    const h = messageHash(base);
    expect(messageHash({ ...base })).toBe(h);
    expect(messageHash({ ...base, to_addrs: ['b@x.test'] })).not.toBe(h);
    expect(messageHash({ ...base, cc_addrs: ['c@x.test'] })).not.toBe(h);
    expect(messageHash({ ...base, subject: 'Rate request 2' })).not.toBe(h);
    expect(messageHash({ ...base, body: 'Please quote again.' })).not.toBe(h);
    expect(messageHash({ ...base, attachment_sha256: 'f'.repeat(64) })).not.toBe(h);
  });
});
