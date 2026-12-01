import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { buildRfc822, contentHash, fromAuthenticationFailed, hashMessageId, normaliseAddress, parseEml, parseMailFile } from '../src/index.ts';

const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../fixtures/mail');
const fixture = (name: string) => new Uint8Array(fs.readFileSync(path.join(dir, name)));

describe('normaliseAddress', () => {
  it('drops the display name and lowercases', () => {
    expect(normaliseAddress('"Sales A" <Sales.A@Marsa.Local>')).toBe('sales.a@marsa.local');
    expect(normaliseAddress(' mailto:Ops@Agent.Example.Test ')).toBe('ops@agent.example.test');
  });
  it('keeps plus-tags and dots', () => {
    expect(normaliseAddress('sara+ops@x.test')).toBe('sara+ops@x.test');
    expect(normaliseAddress('s.ara@x.test')).toBe('s.ara@x.test');
  });
  it('is null for anything that is not an address', () => {
    for (const v of [null, undefined, '', 'not an address', 'a@b', 'two@@x.test']) expect(normaliseAddress(v)).toBeNull();
  });
});

describe('parseEml', () => {
  it('reads headers, normalised recipients and attachments', async () => {
    const m = await parseEml(fixture('reference-in-subject.eml'));
    expect(m.messageId).toBe('<ref-1@forwarder.example.test>');
    expect(m.from).toBe('sales.a@marsa.local');
    expect(m.to).toEqual(['ops@agent.example.test']);
    expect(m.cc).toEqual(['sales.b@marsa.local', 'outsider@gmail.example.test']);
    expect(m.subject).toContain('Packing list for');
    expect(m.attachments.map((a) => [a.filename, a.inline])).toEqual([['packing-list.pdf', false], ['logo.png', true], ['notes.docx', false]]);
    expect(m.attachments[0]!.mimeType).toBe('application/pdf');
  });

  it('reads the reply chain', async () => {
    const m = await parseEml(fixture('reply-to-linked.eml'));
    expect(m.inReplyTo).toEqual(['<ref-1@forwarder.example.test>']);
    expect(m.references).toEqual(['<ref-1@forwarder.example.test>']);
  });

  it('parseMailFile picks .eml by name', async () => {
    expect((await parseMailFile('x.eml', fixture('no-match.eml'))).messageId).toBeTruthy();
  });
});

describe('fromAuthenticationFailed', () => {
  it('trusts DMARC when present', () => {
    expect(fromAuthenticationFailed('mx; spf=pass; dkim=pass; dmarc=fail')).toBe(true);
    expect(fromAuthenticationFailed('mx; spf=fail; dkim=none; dmarc=pass')).toBe(false);
  });
  it('without DMARC: fails only when neither SPF nor DKIM passes and one fails', () => {
    expect(fromAuthenticationFailed('mx; spf=fail; dkim=none')).toBe(true);
    expect(fromAuthenticationFailed('mx; spf=fail; dkim=pass')).toBe(false);
    expect(fromAuthenticationFailed('mx; spf=none; dkim=none')).toBe(false);
  });
  it('no header is not a failure', () => {
    expect(fromAuthenticationFailed(null)).toBe(false);
  });
  it('flags the spoofed fixture', async () => {
    expect(fromAuthenticationFailed((await parseEml(fixture('spoofed-from.eml'))).authenticationResults)).toBe(true);
  });
});

describe('outgoing mail', () => {
  const view = { from: 'a@x.test', to: ['b@y.test'], cc: [], subject: 'S', body: 'B', attachments: [], delivered_to: ['o@x.test'], delivered_subject: 'S' };

  it('any edit changes the content hash', () => {
    const h = contentHash(view);
    expect(contentHash({ ...view })).toBe(h);
    expect(contentHash({ ...view, body: 'B!' })).not.toBe(h);
    expect(contentHash({ ...view, delivered_to: ['b@y.test'] })).not.toBe(h);
  });

  it('builds a message that parses back to what was sent', async () => {
    const m = buildRfc822({ from: 'a@x.test', to: ['b@y.test'], cc: ['c@y.test'], subject: 'Packing list — MRS-1', body: 'Line 1\nLine 2' });
    const back = await parseEml(m.bytes);
    expect(back.messageId).toBe(m.messageId);
    expect(back.to).toEqual(['b@y.test']);
    expect(back.cc).toEqual(['c@y.test']);
    expect(back.subject).toBe('Packing list — MRS-1');
    expect(back.bodyText.replace(/\r\n/g, '\n').trim()).toBe('Line 1\nLine 2');
  });

  it('hashes Message-IDs case-insensitively', () => {
    expect(hashMessageId(' <ABC@x.test> ')).toBe(hashMessageId('<abc@x.test>'));
  });
});

describe('the sender display name', () => {
  it('is kept beside the address, so the customer is named by a person, not by the domain', async () => {
    const raw = new TextEncoder().encode('From: "Sara Al Noor" <sara@client.test>\r\nTo: sales@x.test\r\nSubject: Hi\r\nMessage-ID: <a@client.test>\r\n\r\nHello\r\n');
    const m = await parseEml(raw);
    expect(m.from).toBe('sara@client.test');
    expect(m.fromName).toBe('Sara Al Noor');
    const bare = await parseEml(new TextEncoder().encode('From: sara@client.test\r\nTo: sales@x.test\r\nSubject: Hi\r\n\r\nHello\r\n'));
    expect(bare.fromName).toBeNull();
  });
});
