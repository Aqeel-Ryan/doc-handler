import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parseEml, REPLY_TEXT_MAX, replyText, stripQuoted } from '../src/index.ts';

describe('quoted history is cut from a reply', () => {
  it('cuts the quoted history, and keeps at most REPLY_TEXT_MAX characters plus the subject', async () => {
    const mail = await parseEml(new Uint8Array(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'will-send-later.eml'))));
    const t = replyText(mail);
    expect(t).toContain('We will send the corrected packing list tomorrow');
    expect(t).not.toContain('wrote:');
    expect(t).not.toContain('Please send a corrected document');
    expect(replyText({ subject: 's', bodyText: 'x'.repeat(10_000) }).length).toBeLessThanOrEqual(REPLY_TEXT_MAX + 20);
  });

  it('stripQuoted stops at the usual markers', () => {
    expect(stripQuoted('Fine.\n-----Original Message-----\nFrom: a@b.test\nold text')).toBe('Fine.');
    expect(stripQuoted('Fine.\n> old\n> older')).toBe('Fine.');
    expect(stripQuoted('Yes.\r\nOn Mon, 5 Oct 2026, Sara <s@x.test> wrote:\r\n> hi')).toBe('Yes.');
    expect(stripQuoted('Ok\n\n\n\nbye\nSent from my phone\nmore')).toBe('Ok\n\nbye');
  });
});
