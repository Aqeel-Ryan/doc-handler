import { describe, expect, it } from 'vitest';
import { MAX_MAIL_ATTACHMENTS, MAX_MAIL_BYTES, parseEml } from '../src/parse.ts';

/** MARSA-SEC-009: a message that is too big or too crowded is refused before it is held in memory. */
const part = (i: number) => ['--B', `Content-Type: text/plain; name="f${i}.txt"`, `Content-Disposition: attachment; filename="f${i}.txt"`, '', 'x'].join('\r\n');
const eml = (n: number) => ['From: a@b.test', 'To: c@d.test', 'Subject: s', 'MIME-Version: 1.0', 'Content-Type: multipart/mixed; boundary="B"', '', ...Array.from({ length: n }, (_, i) => part(i)), '--B--', ''].join('\r\n');
describe('parseEml limits', () => {
  it('reads an ordinary message', async () => { expect((await parseEml(Buffer.from(eml(3)))).attachments).toHaveLength(3); });
  it('refuses more than the attachment limit', async () => { await expect(parseEml(Buffer.from(eml(MAX_MAIL_ATTACHMENTS + 1)))).rejects.toThrow(); });
  it('refuses a message over the size limit without parsing it', async () => { await expect(parseEml(new Uint8Array(MAX_MAIL_BYTES + 1))).rejects.toThrow(/too large/); });
});
