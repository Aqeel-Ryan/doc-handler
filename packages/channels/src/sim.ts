import { randomUUID } from 'node:crypto';
import {
  ChannelError, messageProblems, type InboundContent, type InboundMessage, type MediaSource, type OutboundMessage, type PersonChannel, type SendResult,
} from './types.ts';

/**
 * The development simulator's adapter. Sending stores nothing itself: the caller logs every message in
 * channel_message (as for WhatsApp), and the simulator page shows that log. Same limits as WhatsApp, so a card that
 * works here works on a phone.
 */
export class SimChannel implements PersonChannel {
  readonly kind = 'whatsapp_sim' as const;
  async send(_to: string, msg: OutboundMessage): Promise<SendResult> {
    const problems = messageProblems(msg);
    if (problems.length) throw new ChannelError(`message not sendable: ${problems.join('; ')}`);
    return { providerMessageId: `sim:${randomUUID()}` };
  }
}

export const simAddress = (userId: string) => `sim:${userId}`;

/** A message from the simulator, shaped exactly as parseWebhook shapes one from WhatsApp. */
export function simInbound(address: string, content: InboundContent, replyTo: string | null, at: Date): InboundMessage {
  return { kind: 'whatsapp_sim', from: address, providerMessageId: `sim:${randomUUID()}`, at, replyTo, content };
}

/** What the simulator's media needs from object storage (the ObjectStore port has more; this is all it uses). */
export interface SimMediaStore {
  put(key: string, bytes: Uint8Array, contentType: string): Promise<unknown>;
  get(key: string): Promise<Uint8Array>;
}

const SIM_MEDIA_ID = /^sim-media:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Where a forwarded file sits: under its company, so one company's media id never reads another's bytes. */
export function simMediaKey(tenantId: string, mediaId: string): string {
  const m = SIM_MEDIA_ID.exec(mediaId);
  if (!m || !UUID.test(tenantId)) throw new ChannelError('not a simulator media id');
  return `tenants/${tenantId}/chat-media/${m[1]}`;
}

interface MediaNote { mimeType: string | null; filename: string | null }

/**
 * Stores a file the person "forwarded" in the simulator and returns the inbound content for it: the same file
 * content a WhatsApp document or photo becomes, with a simulator media id in place of Meta's.
 */
export async function putSimMedia(
  store: SimMediaStore, tenantId: string,
  file: { bytes: Uint8Array; filename: string | null; mimeType: string | null; caption: string | null },
): Promise<Extract<InboundContent, { type: 'file' }>> {
  const mediaId = `sim-media:${randomUUID()}`;
  const key = simMediaKey(tenantId, mediaId);
  const mimeType = file.mimeType?.trim() || null;
  const filename = file.filename?.trim() || null;
  await store.put(key, file.bytes, mimeType ?? 'application/octet-stream');
  const note: MediaNote = { mimeType, filename };
  await store.put(`${key}.json`, new TextEncoder().encode(JSON.stringify(note)), 'application/json');
  const caption = file.caption?.trim() || null;
  return { type: 'file', mediaId, filename, mimeType, caption };
}

/** The simulator's MediaSource, bound to one company: reads back what putSimMedia stored. */
export class SimMedia implements MediaSource {
  constructor(private readonly store: SimMediaStore, private readonly tenantId: string) {}

  async fetch(mediaId: string): Promise<{ bytes: Uint8Array; mimeType: string | null }> {
    const key = simMediaKey(this.tenantId, mediaId);
    const [bytes, noteBytes] = await Promise.all([this.store.get(key), this.store.get(`${key}.json`).catch(() => null)]);
    let mimeType: string | null = null;
    try { if (noteBytes) mimeType = (JSON.parse(new TextDecoder().decode(noteBytes)) as MediaNote).mimeType ?? null; } catch { /* unreadable note: type unknown */ }
    return { bytes, mimeType };
  }
}
