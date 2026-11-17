import { ChannelError, messageProblems, type OutboundMessage, type PersonChannel, type SendResult } from './types.ts';

export interface WhatsAppCloudConfig {
  phoneNumberId: string;
  accessToken: string;
  /** Graph API version, e.g. v23.0. Check Meta's changelog when changing it. */
  graphVersion: string;
  /**
   * Where a card's picture is read from (the ObjectStore): the adapter uploads it to Meta and sends it as the card's
   * header image. Without it, a card with a picture is refused rather than sent without one.
   */
  images?: { get(key: string): Promise<Uint8Array> };
  /** For tests: a fake Graph API. */
  fetch?: typeof fetch;
  baseUrl?: string;
}

export const graphBase = (cfg: { baseUrl?: string }) => cfg.baseUrl ?? 'https://graph.facebook.com';

/**
 * The Cloud API request body for one message (pure; tested without a network). A card with a picture needs the
 * media id Meta gave its upload (headerImageId): it goes in the interactive header.
 */
export function toGraphPayload(to: string, msg: OutboundMessage, opts: { headerImageId?: string } = {}): Record<string, unknown> {
  const problems = messageProblems(msg);
  if (problems.length) throw new ChannelError(`message not sendable: ${problems.join('; ')}`);
  const base = { messaging_product: 'whatsapp', recipient_type: 'individual', to: to.replace(/^\+/, '') };
  if (msg.type === 'text') return { ...base, type: 'text', text: { body: msg.text, preview_url: true } };
  if (msg.type === 'card') {
    if (msg.image && !opts.headerImageId) throw new ChannelError('a card with a picture needs the picture uploaded first');
    return {
      ...base, type: 'interactive',
      interactive: {
        type: 'button',
        ...(msg.image ? { header: { type: 'image', image: { id: opts.headerImageId } } } : {}),
        body: { text: msg.text },
        action: { buttons: msg.buttons.map((b) => ({ type: 'reply', reply: { id: b.id, title: b.title } })) },
      },
    };
  }
  if (msg.type === 'list') {
    return {
      ...base, type: 'interactive',
      interactive: {
        type: 'list', body: { text: msg.text },
        // One section: WhatsApp needs a section title only when there are several.
        action: { button: msg.button, sections: [{ rows: msg.rows.map((r) => ({ id: r.id, title: r.title, ...(r.description ? { description: r.description } : {}) })) }] },
      },
    };
  }
  if (msg.type === 'link') {
    return {
      ...base, type: 'interactive',
      interactive: { type: 'cta_url', body: { text: msg.text }, action: { name: 'cta_url', parameters: { display_text: msg.label, url: msg.url } } },
    };
  }
  return {
    ...base, type: 'template',
    template: { name: msg.name, language: { code: msg.language }, components: msg.params.length ? [{ type: 'body', parameters: msg.params.map((text) => ({ type: 'text', text })) }] : [] },
  };
}

type GraphError = { error?: { message?: string; code?: number } };

/** WhatsApp Business Cloud API: POST /{phone-number-id}/messages. Official API only (no unofficial bridges). */
export class WhatsAppCloud implements PersonChannel {
  readonly kind = 'whatsapp' as const;
  constructor(private readonly cfg: WhatsAppCloudConfig) {}

  async send(to: string, msg: OutboundMessage): Promise<SendResult> {
    // Check before any upload: a message that cannot be sent never puts a picture on Meta's servers.
    const problems = messageProblems(msg);
    if (problems.length) throw new ChannelError(`message not sendable: ${problems.join('; ')}`);
    const headerImageId = msg.type === 'card' && msg.image ? await this.uploadImage(msg.image) : undefined;
    const body = toGraphPayload(to, msg, { headerImageId });
    const res = await this.graph(`${this.cfg.phoneNumberId}/messages`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    });
    const json = (await res.json().catch(() => ({}))) as { messages?: Array<{ id?: string }> } & GraphError;
    if (!res.ok || !json.messages?.[0]?.id) {
      throw new ChannelError(json.error?.message ?? `WhatsApp refused the message (HTTP ${res.status})`, res.status, json.error?.code ?? null);
    }
    return { providerMessageId: json.messages[0].id };
  }

  /**
   * Uploads a card's picture: POST /{phone-number-id}/media, multipart. The file is named only by its type (no
   * original name, no company id). Any failure fails the whole send: a reading check never goes without its picture.
   * Errors name the HTTP status and Meta's code only, never the token or a URL.
   */
  private async uploadImage(image: { objectKey: string; mimeType: string }): Promise<string> {
    if (!this.cfg.images) throw new ChannelError('card pictures are not set up for WhatsApp');
    let bytes: Uint8Array;
    try { bytes = await this.cfg.images.get(image.objectKey); } catch { throw new ChannelError('the card picture could not be read from storage'); }
    const form = new FormData();
    form.append('messaging_product', 'whatsapp');
    form.append('type', image.mimeType);
    form.append('file', new Blob([bytes], { type: image.mimeType }), image.mimeType === 'image/png' ? 'image.png' : 'image.jpg');
    let res: Response;
    try { res = await this.graph(`${this.cfg.phoneNumberId}/media`, { method: 'POST', body: form }); } catch {
      throw new ChannelError('the card picture upload did not reach WhatsApp');
    }
    const json = (await res.json().catch(() => ({}))) as { id?: string } & GraphError;
    if (!res.ok || !json.id) throw new ChannelError(`WhatsApp refused the card picture (HTTP ${res.status})`, res.status, json.error?.code ?? null);
    return json.id;
  }

  private graph(path: string, init: RequestInit) {
    return (this.cfg.fetch ?? fetch)(`${graphBase(this.cfg)}/${this.cfg.graphVersion}/${path}`, {
      ...init,
      headers: { ...(init.headers as Record<string, string> | undefined), authorization: `Bearer ${this.cfg.accessToken}` },
      signal: AbortSignal.timeout(15_000),
    });
  }
}


/** Reads the adapter's settings; null when WhatsApp is not configured (the webhook then answers 404). */
export function whatsAppConfigFromEnv(env: NodeJS.ProcessEnv = process.env) {
  const phoneNumberId = env.WHATSAPP_PHONE_NUMBER_ID?.trim();
  const accessToken = env.WHATSAPP_ACCESS_TOKEN?.trim();
  const appSecret = env.WHATSAPP_APP_SECRET?.trim();
  const verifyToken = env.WHATSAPP_VERIFY_TOKEN?.trim();
  if (!phoneNumberId || !accessToken || !appSecret || !verifyToken) return null;
  return {
    phoneNumberId, accessToken, appSecret, verifyToken,
    graphVersion: env.WHATSAPP_GRAPH_VERSION?.trim() || 'v23.0',
    /** Tests and local fakes only; unset in real use. */
    baseUrl: env.WHATSAPP_GRAPH_BASE_URL?.trim() || undefined,
    /** The pre-approved utility template sent outside the 24-hour window; its one body parameter is the count. */
    template: env.WHATSAPP_TEMPLATE_NAME?.trim() ? { name: env.WHATSAPP_TEMPLATE_NAME.trim(), language: env.WHATSAPP_TEMPLATE_LANG?.trim() || 'en' } : null,
  };
}
export type WhatsAppEnvConfig = NonNullable<ReturnType<typeof whatsAppConfigFromEnv>>;
