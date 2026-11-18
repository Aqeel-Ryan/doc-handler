/**
 * Acceptance (CH2, V-CH2): the Meta webhook bodies in fixtures/agent-cases/whatsapp/webhooks, parsed by the real
 * parser. A reply carries the id of the message it quotes; forwarded documents and photos are files; a list row
 * answers like a button; delivery statuses are no messages.
 */
import { describe, expect, it } from 'vitest';
import { parseWebhook } from '../src/index.ts';
import { webhook } from '../../../fixtures/agent-cases/whatsapp/webhooks.ts';

const base = { waId: '97455510000001', profileName: 'Owner Sample', wamid: 'wamid.parse.1', timestamp: '1794816000' };
const one = (name: string, vars: Record<string, string> = {}) => {
  const msgs = parseWebhook(webhook(name, { ...base, ...vars }));
  expect(msgs).toHaveLength(1);
  return msgs[0]!;
};

describe('parsing the Meta webhook templates', () => {
  it('a button reply quotes the card it answers (context.id → replyTo)', () => {
    const m = one('button-reply', { buttonId: 'd:00000000-0000-4000-8000-000000000001:send', buttonTitle: 'Check and send', contextId: 'wamid.card.1' });
    expect(m).toMatchObject({
      kind: 'whatsapp', from: '+97455510000001', providerMessageId: 'wamid.parse.1', replyTo: 'wamid.card.1',
      content: { type: 'button', id: 'd:00000000-0000-4000-8000-000000000001:send', title: 'Check and send' },
    });
    expect(m.at.toISOString()).toBe(new Date(1794816000 * 1000).toISOString());
  });

  it('a swipe-replied "1" keeps the quoted id; a bare "1" has none', () => {
    expect(one('text-quoting', { text: '1', contextId: 'wamid.card.2' })).toMatchObject({ replyTo: 'wamid.card.2', content: { type: 'text', text: '1' } });
    expect(one('text', { text: '1' })).toMatchObject({ replyTo: null, content: { type: 'text', text: '1' } });
  });

  it('a template quick reply and a list row answer like a button', () => {
    expect(one('template-quick-reply', { buttonId: 'd:x:call', buttonTitle: 'I’ll call them', contextId: 'wamid.t' })).toMatchObject({ replyTo: 'wamid.t', content: { type: 'button', id: 'd:x:call' } });
    expect(one('list-reply', { rowId: 'intake:batch:1:later', rowTitle: 'File it later on the web', rowDescription: '', contextId: 'wamid.list' }))
      .toMatchObject({ replyTo: 'wamid.list', content: { type: 'button', id: 'intake:batch:1:later', title: 'File it later on the web' } });
  });

  it('a forwarded document is a file, with its caption, name and type', () => {
    const f = { filename: 'MRS-4448_packing_list.png', mimeType: 'image/png', sha256: 'a'.repeat(64), mediaId: 'media.1' };
    expect(one('document', { ...f, caption: 'MRS-4448' })).toMatchObject({
      replyTo: null, content: { type: 'file', mediaId: 'media.1', filename: 'MRS-4448_packing_list.png', mimeType: 'image/png', caption: 'MRS-4448' },
    });
    expect(one('document-no-caption', f)).toMatchObject({ content: { type: 'file', mediaId: 'media.1', caption: null } });
  });

  it('a photo is a file with no name', () => {
    expect(one('image', { caption: 'MRS-4448', mimeType: 'image/jpeg', sha256: 'b'.repeat(64), mediaId: 'media.2' }))
      .toMatchObject({ content: { type: 'file', mediaId: 'media.2', filename: null, mimeType: 'image/jpeg', caption: 'MRS-4448' } });
  });

  it('a forwarded album is three files, the caption on the first only', () => {
    const vars: Record<string, string> = { caption: 'MRS-4448' };
    for (const n of [1, 2, 3]) Object.assign(vars, { [`wamid${n}`]: `wamid.album.${n}`, [`filename${n}`]: `f${n}.png`, [`mimeType${n}`]: 'image/png', [`sha256${n}`]: String(n).repeat(64), [`mediaId${n}`]: `media.${n}` });
    const msgs = parseWebhook(webhook('batch-three-files', { ...base, ...vars }));
    expect(msgs.map((m) => [m.providerMessageId, m.content.type, (m.content as { caption?: string | null }).caption])).toEqual([
      ['wamid.album.1', 'file', 'MRS-4448'], ['wamid.album.2', 'file', null], ['wamid.album.3', 'file', null]]);
  });

  it('a voice note is audio; a sticker and a contact card are other', () => {
    expect(one('audio', { sha256: 'c'.repeat(64), mediaId: 'media.3' }).content).toEqual({ type: 'audio', mediaId: 'media.3', mimeType: 'audio/ogg; codecs=opus' });
    expect(one('sticker', { sha256: 'd'.repeat(64), mediaId: 'media.4' }).content).toEqual({ type: 'other', providerType: 'sticker' });
    expect(one('contacts').content).toEqual({ type: 'other', providerType: 'contacts' });
  });

  it('delivery statuses are no messages', () => {
    expect(parseWebhook(webhook('statuses', { ...base, contextId: 'wamid.card.1' }))).toEqual([]);
  });
});
