import { createHmac, timingSafeEqual } from 'node:crypto';
import { e164, type InboundMessage } from './types.ts';

/**
 * Meta signs every webhook POST: X-Hub-Signature-256 = "sha256=" + hex HMAC-SHA256 of the raw body with the app
 * secret. The raw bytes matter: a re-serialised JSON body would not match.
 */
export function validSignature(rawBody: Buffer | string, header: string | string[] | undefined, appSecret: string): boolean {
  const h = Array.isArray(header) ? header[0] : header;
  if (!h?.startsWith('sha256=')) return false;
  const given = Buffer.from(h.slice(7), 'hex');
  const want = createHmac('sha256', appSecret).update(rawBody).digest();
  return given.length === want.length && timingSafeEqual(given, want);
}

/** The GET Meta sends when the webhook is registered: echo hub.challenge only for our verify token. */
export function challengeAnswer(query: Record<string, unknown>, verifyToken: string): string | null {
  if (query['hub.mode'] !== 'subscribe' || typeof query['hub.challenge'] !== 'string') return null;
  const given = Buffer.from(String(query['hub.verify_token'] ?? ''));
  const want = Buffer.from(verifyToken);
  return given.length === want.length && timingSafeEqual(given, want) ? query['hub.challenge'] : null;
}

interface WaMessage {
  from?: string; id?: string; timestamp?: string; type?: string;
  text?: { body?: string };
  interactive?: { type?: string; button_reply?: { id?: string; title?: string }; list_reply?: { id?: string; title?: string; description?: string } };
  button?: { payload?: string; text?: string };
  audio?: { id?: string; mime_type?: string };
  document?: { id?: string; filename?: string; mime_type?: string; caption?: string; sha256?: string };
  image?: { id?: string; mime_type?: string; caption?: string; sha256?: string };
  /** Set when the person swipe-replied to one of our messages: context.id is that message's wamid. */
  context?: { from?: string; id?: string; forwarded?: boolean; frequently_forwarded?: boolean };
}

const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);

/**
 * The person's messages in one webhook POST, normalised. Delivery statuses (sent, delivered, read) and anything
 * malformed are skipped: the webhook still answers 200 so Meta does not retry them.
 */
export function parseWebhook(body: unknown): InboundMessage[] {
  const out: InboundMessage[] = [];
  const b = body as { object?: string; entry?: Array<{ changes?: Array<{ field?: string; value?: { messages?: WaMessage[] } }> }> };
  if (b?.object !== 'whatsapp_business_account') return out;
  for (const entry of b.entry ?? []) {
    for (const change of entry.changes ?? []) {
      if (change.field !== 'messages') continue;
      for (const m of change.value?.messages ?? []) {
        const from = m.from ? e164(m.from) : null;
        if (!from || !m.id) continue;
        const at = new Date(Number(m.timestamp ?? 0) * 1000 || Date.now());
        // A forwarded message also has a context (forwarded: true) but no id; only a reply quotes one of ours.
        const head = { kind: 'whatsapp' as const, from, providerMessageId: m.id, at, replyTo: str(m.context?.id) };
        if (m.type === 'interactive' && m.interactive?.type === 'button_reply' && m.interactive.button_reply?.id) {
          out.push({ ...head, content: { type: 'button', id: m.interactive.button_reply.id, title: m.interactive.button_reply.title ?? '' } });
        } else if (m.type === 'interactive' && m.interactive?.type === 'list_reply' && m.interactive.list_reply?.id) {
          // A list row answers like a button: the chat handles both the same way.
          out.push({ ...head, content: { type: 'button', id: m.interactive.list_reply.id, title: m.interactive.list_reply.title ?? '' } });
        } else if (m.type === 'document' && str(m.document?.id)) {
          const d = m.document!;
          out.push({ ...head, content: { type: 'file', mediaId: str(d.id)!, filename: str(d.filename), mimeType: str(d.mime_type), caption: str(d.caption) } });
        } else if (m.type === 'image' && str(m.image?.id)) {
          const i = m.image!;
          out.push({ ...head, content: { type: 'file', mediaId: str(i.id)!, filename: null, mimeType: str(i.mime_type), caption: str(i.caption) } });
        } else if (m.type === 'button' && m.button?.payload) {
          out.push({ ...head, content: { type: 'button', id: m.button.payload, title: m.button.text ?? '' } }); // a template's quick reply
        } else if (m.type === 'text' && typeof m.text?.body === 'string') {
          out.push({ ...head, content: { type: 'text', text: m.text.body } });
        } else if (m.type === 'audio' && m.audio?.id) {
          out.push({ ...head, content: { type: 'audio', mediaId: m.audio.id, mimeType: m.audio.mime_type ?? null } });
        } else {
          out.push({ ...head, content: { type: 'other', providerType: m.type ?? 'unknown' } });
        }
      }
    }
  }
  return out;
}
