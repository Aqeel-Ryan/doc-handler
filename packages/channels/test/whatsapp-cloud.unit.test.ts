import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { allowedMediaUrl, ChannelError, parseWebhook, sha256Matches, toGraphPayload, WhatsAppCloud, WhatsAppMedia, type OutboundMessage } from '../src/index.ts';

// Sample Meta webhook JSON (Cloud API "messages" field), trimmed to what the parser reads. Synthetic numbers and ids.
const webhook = (messages: unknown[]) => ({
  object: 'whatsapp_business_account',
  entry: [{ id: 'WABA', changes: [{ field: 'messages', value: { messaging_product: 'whatsapp', metadata: { display_phone_number: '15550000000', phone_number_id: '123' }, contacts: [{ profile: { name: 'Owner' }, wa_id: '97455512345' }], messages } }] }],
});
const FROM = '97455512345';

describe('outbound payloads (Cloud API)', () => {
  const to = '+97455512345';
  it('a list is an interactive list with one untitled section', () => {
    const list: OutboundMessage = {
      type: 'list', text: 'Which shipment is this file for?', button: 'Pick a shipment',
      rows: [{ id: 's:1', title: 'MRS-4448', description: 'Jebel Ali to Hamad, ETA 20 Nov' }, { id: 'later', title: 'File it later on the web' }],
    };
    expect(toGraphPayload(to, list)).toEqual({
      messaging_product: 'whatsapp', recipient_type: 'individual', to: '97455512345', type: 'interactive',
      interactive: {
        type: 'list', body: { text: 'Which shipment is this file for?' },
        action: { button: 'Pick a shipment', sections: [{ rows: [{ id: 's:1', title: 'MRS-4448', description: 'Jebel Ali to Hamad, ETA 20 Nov' }, { id: 'later', title: 'File it later on the web' }] }] },
      },
    });
  });
  it('a link is an interactive cta_url', () => {
    const link: OutboundMessage = { type: 'link', text: 'MRS-4448 · Check and send.', label: 'Check and send', url: 'https://marsa.example/decisions/confirm/1' };
    expect(toGraphPayload(to, link)).toMatchObject({
      type: 'interactive',
      interactive: { type: 'cta_url', body: { text: 'MRS-4448 · Check and send.' }, action: { name: 'cta_url', parameters: { display_text: 'Check and send', url: 'https://marsa.example/decisions/confirm/1' } } },
    });
  });
  it('a card with a picture carries the uploaded media id as its header image; without the id it is refused', () => {
    const card: OutboundMessage = { type: 'card', text: 'MRS-4453 · Booking cut-off reads “09/10/2026 16:00”.', buttons: [{ id: 'a', title: 'Reading is right' }], image: { objectKey: 'k', mimeType: 'image/png' } };
    expect(toGraphPayload(to, card, { headerImageId: 'MEDIA1' })).toMatchObject({ interactive: { type: 'button', header: { type: 'image', image: { id: 'MEDIA1' } }, body: { text: card.text } } });
    expect(() => toGraphPayload(to, card)).toThrow(ChannelError);
    const plain = toGraphPayload(to, { type: 'card', text: 'x', buttons: [{ id: 'a', title: 'A' }] }) as { interactive: Record<string, unknown> };
    expect(plain.interactive.header).toBeUndefined();
  });
  it('limits still apply before any payload', () => {
    expect(() => toGraphPayload(to, { type: 'link', text: 'x', label: 'x', url: 'javascript:alert(1)' })).toThrow(ChannelError);
  });
});

describe('sending a card with a picture', () => {
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
  const card: OutboundMessage = { type: 'card', text: 'MRS-4453 · Check this reading.', buttons: [{ id: 'a', title: 'Reading is right' }], image: { objectKey: 'tenants/t/crops/1.png', mimeType: 'image/png' } };
  const graph = (media: () => Response) => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const fetch = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      if (url.endsWith('/media')) return media();
      return new Response(JSON.stringify({ messages: [{ id: 'wamid.OUT' }] }), { status: 200 });
    }) as unknown as typeof globalThis.fetch;
    return { calls, fetch };
  };
  const images = { async get(key: string) { if (key !== 'tenants/t/crops/1.png') throw new Error('missing'); return png; } };

  it('uploads the picture, named only by its type, then sends the card with its media id', async () => {
    const g = graph(() => new Response(JSON.stringify({ id: 'MEDIA1' }), { status: 200 }));
    const ch = new WhatsAppCloud({ phoneNumberId: '123', accessToken: 'TOKEN', graphVersion: 'v23.0', fetch: g.fetch, images });
    expect(await ch.send('+97455512345', card)).toEqual({ providerMessageId: 'wamid.OUT' });
    expect(g.calls.map((c) => c.url)).toEqual(['https://graph.facebook.com/v23.0/123/media', 'https://graph.facebook.com/v23.0/123/messages']);
    const form = g.calls[0]!.init.body as FormData;
    expect(form.get('messaging_product')).toBe('whatsapp');
    expect(form.get('type')).toBe('image/png');
    const file = form.get('file') as File;
    expect(file.name).toBe('image.png');
    expect(file.type).toBe('image/png');
    expect(new Uint8Array(await file.arrayBuffer())).toEqual(png);
    expect([...form.keys()].sort()).toEqual(['file', 'messaging_product', 'type']);
    expect((g.calls[0]!.init.headers as Record<string, string>).authorization).toBe('Bearer TOKEN');
    expect(JSON.parse(g.calls[1]!.init.body as string)).toMatchObject({ interactive: { header: { type: 'image', image: { id: 'MEDIA1' } } } });
  });
  it('a refused upload fails the whole send, without the token or a URL in the error', async () => {
    const g = graph(() => new Response(JSON.stringify({ error: { message: 'bad', code: 131053 } }), { status: 400 }));
    const ch = new WhatsAppCloud({ phoneNumberId: '123', accessToken: 'TOKEN', graphVersion: 'v23.0', fetch: g.fetch, images });
    const err = await ch.send('+97455512345', card).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ChannelError);
    expect(err).toMatchObject({ status: 400, providerCode: 131053 });
    expect((err as Error).message).not.toMatch(/TOKEN|https?:/);
    expect(g.calls.map((c) => c.url)).toEqual(['https://graph.facebook.com/v23.0/123/media']);
  });
  it('no picture store, or a picture missing from it, fails the send before anything reaches Meta', async () => {
    const g = graph(() => new Response('{}'));
    await expect(new WhatsAppCloud({ phoneNumberId: '123', accessToken: 'T', graphVersion: 'v23.0', fetch: g.fetch }).send('+97455512345', card)).rejects.toThrow(ChannelError);
    const missing = { ...card, image: { objectKey: 'other', mimeType: 'image/png' as const } };
    await expect(new WhatsAppCloud({ phoneNumberId: '123', accessToken: 'T', graphVersion: 'v23.0', fetch: g.fetch, images }).send('+97455512345', missing)).rejects.toThrow(ChannelError);
    expect(g.calls).toEqual([]);
  });
  it('a card over the limits is refused before its picture is uploaded', async () => {
    const g = graph(() => new Response(JSON.stringify({ id: 'MEDIA1' })));
    const ch = new WhatsAppCloud({ phoneNumberId: '123', accessToken: 'T', graphVersion: 'v23.0', fetch: g.fetch, images });
    await expect(ch.send('+97455512345', { ...card, buttons: [] } as OutboundMessage)).rejects.toThrow(ChannelError);
    expect(g.calls).toEqual([]);
  });
});

describe('parseWebhook: replies, files and list answers (sample Meta JSON)', () => {
  it('a swipe-reply carries context.id as replyTo; a button tap too', () => {
    const msgs = parseWebhook(webhook([
      { context: { from: '15550000000', id: 'wamid.CARD1' }, from: FROM, id: 'wamid.IN1', timestamp: '1763300000', type: 'text', text: { body: '1' } },
      { context: { from: '15550000000', id: 'wamid.CARD2' }, from: FROM, id: 'wamid.IN2', timestamp: '1763300001', type: 'interactive', interactive: { type: 'button_reply', button_reply: { id: 'd:x:call', title: 'I’ll call them' } } },
    ]));
    expect(msgs.map((m) => m.replyTo)).toEqual(['wamid.CARD1', 'wamid.CARD2']);
  });
  it('a forwarded message (context without an id) is not a reply', () => {
    const [m] = parseWebhook(webhook([{ context: { forwarded: true }, from: FROM, id: 'wamid.IN3', timestamp: '1763300002', type: 'text', text: { body: 'hello' } }]));
    expect(m!.replyTo).toBeNull();
  });
  it('a document becomes a file with its name, type and caption', () => {
    const [m] = parseWebhook(webhook([{
      from: FROM, id: 'wamid.DOC1', timestamp: '1763300003', type: 'document',
      document: { caption: 'MRS-4448', filename: 'packing-list.pdf', mime_type: 'application/pdf', sha256: 'Zm9v', id: '1003383421387256' },
    }]));
    expect(m!.content).toEqual({ type: 'file', mediaId: '1003383421387256', filename: 'packing-list.pdf', mimeType: 'application/pdf', caption: 'MRS-4448' });
  });
  it('a photo becomes a file with no name; no caption is null', () => {
    const [m] = parseWebhook(webhook([{ from: FROM, id: 'wamid.IMG1', timestamp: '1763300004', type: 'image', image: { mime_type: 'image/jpeg', sha256: 'Zm9v', id: '1479537139650973' } }]));
    expect(m!.content).toEqual({ type: 'file', mediaId: '1479537139650973', filename: null, mimeType: 'image/jpeg', caption: null });
  });
  it('a list answer arrives as a button with the row id and title', () => {
    const [m] = parseWebhook(webhook([{
      context: { from: '15550000000', id: 'wamid.LIST1' }, from: FROM, id: 'wamid.IN4', timestamp: '1763300005', type: 'interactive',
      interactive: { type: 'list_reply', list_reply: { id: 's:1', title: 'MRS-4448', description: 'Jebel Ali to Hamad' } },
    }]));
    expect(m).toMatchObject({ replyTo: 'wamid.LIST1', content: { type: 'button', id: 's:1', title: 'MRS-4448' } });
  });
  it('stickers, videos, contacts and a document without an id stay other', () => {
    const msgs = parseWebhook(webhook([
      { from: FROM, id: 'wamid.S', timestamp: '1763300006', type: 'sticker', sticker: { id: '1', mime_type: 'image/webp' } },
      { from: FROM, id: 'wamid.V', timestamp: '1763300007', type: 'video', video: { id: '2', mime_type: 'video/mp4' } },
      { from: FROM, id: 'wamid.C', timestamp: '1763300008', type: 'contacts', contacts: [{ name: { formatted_name: 'X' } }] },
      { from: FROM, id: 'wamid.D', timestamp: '1763300009', type: 'document', document: { filename: 'x.pdf' } },
    ]));
    expect(msgs.map((m) => m.content)).toEqual([
      { type: 'other', providerType: 'sticker' }, { type: 'other', providerType: 'video' }, { type: 'other', providerType: 'contacts' }, { type: 'other', providerType: 'document' },
    ]);
  });
});

describe('media download (WhatsAppMedia)', () => {
  const pdf = new TextEncoder().encode('%PDF-1.7 synthetic packing list');
  const hex = createHash('sha256').update(pdf).digest('hex');
  const b64 = createHash('sha256').update(pdf).digest('base64');
  const LOOKASIDE = 'https://lookaside.fbsbx.com/whatsapp_business/attachments/?mid=1003383421387256&ext=1763300003&hash=abc';
  const fake = (meta: Record<string, unknown>, opts: { status?: number; body?: Uint8Array; headers?: Record<string, string> } = {}) => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const fetch = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      if (url.startsWith('https://graph.facebook.com/')) return new Response(JSON.stringify(meta), { status: opts.status ?? 200 });
      return new Response(opts.body ?? pdf, { status: 200, headers: { 'content-type': 'application/pdf', ...opts.headers } });
    }) as unknown as typeof globalThis.fetch;
    return { calls, media: new WhatsAppMedia({ accessToken: 'TOKEN', graphVersion: 'v23.0', fetch }) };
  };
  const meta = { messaging_product: 'whatsapp', url: LOOKASIDE, mime_type: 'application/pdf', sha256: hex, file_size: pdf.byteLength, id: '1003383421387256' };

  it('asks Graph for the media URL, then downloads it, both with the token', async () => {
    const f = fake(meta);
    expect(await f.media.fetch('1003383421387256')).toEqual({ bytes: pdf, mimeType: 'application/pdf' });
    expect(f.calls.map((c) => c.url)).toEqual(['https://graph.facebook.com/v23.0/1003383421387256', LOOKASIDE]);
    expect(f.calls.every((c) => (c.init.headers as Record<string, string>).authorization === 'Bearer TOKEN')).toBe(true);
  });
  it('accepts Meta’s hash in hex or base64, and refuses bytes that do not match it', async () => {
    expect((await fake({ ...meta, sha256: b64 }).media.fetch('1')).bytes).toEqual(pdf);
    await expect(fake({ ...meta, sha256: 'a'.repeat(64) }).media.fetch('1')).rejects.toThrow(/hash/);
    expect(sha256Matches(pdf, hex.toUpperCase())).toBe(true);
    expect(sha256Matches(pdf, 'Zm9v')).toBe(false);
  });
  it('refuses a file over 25 MB before downloading it', async () => {
    const f = fake({ ...meta, file_size: 26 * 1024 * 1024 });
    await expect(f.media.fetch('1')).rejects.toThrow(/over 25 MB/);
    expect(f.calls).toHaveLength(1);
  });
  it('refuses a download larger than declared, or a different size', async () => {
    await expect(fake({ ...meta, file_size: undefined }, { headers: { 'content-length': String(30 * 1024 * 1024) } }).media.fetch('1')).rejects.toThrow(/over 25 MB/);
    await expect(fake({ ...meta, file_size: pdf.byteLength + 1 }).media.fetch('1')).rejects.toThrow(/size/);
  });
  it('never sends the token to a host that is not Meta’s, or over http', async () => {
    for (const url of ['https://evil.example/x', 'http://lookaside.fbsbx.com/x', 'https://fbsbx.com.evil.example/x', 'https://user:pw@lookaside.fbsbx.com/x', 'not a url']) {
      const f = fake({ ...meta, url });
      await expect(f.media.fetch('1')).rejects.toThrow(/unexpected host/);
      expect(f.calls).toHaveLength(1);
    }
    expect(allowedMediaUrl('https://mmg.whatsapp.net/v/t62/x')).toBe(true);
    expect(allowedMediaUrl('http://127.0.0.1:9999/file', 'http://127.0.0.1:9999')).toBe(true);
  });
  it('a Graph error or a malformed id is a ChannelError without the token or a URL', async () => {
    const err = await fake({ error: { message: 'Invalid media', code: 100 } }, { status: 400 }).media.fetch('1').catch((e: unknown) => e);
    expect(err).toMatchObject({ status: 400, providerCode: 100 });
    expect((err as Error).message).not.toMatch(/TOKEN|https?:/);
    await expect(fake(meta).media.fetch('../me')).rejects.toThrow(ChannelError);
  });
});
