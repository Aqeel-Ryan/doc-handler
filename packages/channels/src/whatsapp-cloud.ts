import { ChannelError, messageProblems, type OutboundMessage, type PersonChannel, type SendResult } from './types.ts';

export interface WhatsAppCloudConfig {
  phoneNumberId: string;
  accessToken: string;
  /** Graph API version, e.g. v23.0. Check Meta's changelog when changing it. */
  graphVersion: string;
  /** For tests: a fake Graph API. */
  fetch?: typeof fetch;
  baseUrl?: string;
}

/** The Cloud API request body for one message (pure; tested without a network). */
export function toGraphPayload(to: string, msg: OutboundMessage): Record<string, unknown> {
  const problems = messageProblems(msg);
  if (problems.length) throw new ChannelError(`message not sendable: ${problems.join('; ')}`);
  const base = { messaging_product: 'whatsapp', recipient_type: 'individual', to: to.replace(/^\+/, '') };
  if (msg.type === 'text') return { ...base, type: 'text', text: { body: msg.text, preview_url: true } };
  if (msg.type === 'card') {
    return {
      ...base, type: 'interactive',
      interactive: { type: 'button', body: { text: msg.text }, action: { buttons: msg.buttons.map((b) => ({ type: 'reply', reply: { id: b.id, title: b.title } })) } },
    };
  }
  return {
    ...base, type: 'template',
    template: { name: msg.name, language: { code: msg.language }, components: msg.params.length ? [{ type: 'body', parameters: msg.params.map((text) => ({ type: 'text', text })) }] : [] },
  };
}

/** WhatsApp Business Cloud API: POST /{phone-number-id}/messages. Official API only (no unofficial bridges). */
export class WhatsAppCloud implements PersonChannel {
  readonly kind = 'whatsapp' as const;
  constructor(private readonly cfg: WhatsAppCloudConfig) {}

  async send(to: string, msg: OutboundMessage): Promise<SendResult> {
    const body = toGraphPayload(to, msg);
    const url = `${this.cfg.baseUrl ?? 'https://graph.facebook.com'}/${this.cfg.graphVersion}/${this.cfg.phoneNumberId}/messages`;
    const res = await (this.cfg.fetch ?? fetch)(url, {
      method: 'POST',
      headers: { authorization: `Bearer ${this.cfg.accessToken}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    });
    const json = (await res.json().catch(() => ({}))) as { messages?: Array<{ id?: string }>; error?: { message?: string; code?: number } };
    if (!res.ok || !json.messages?.[0]?.id) {
      throw new ChannelError(json.error?.message ?? `WhatsApp refused the message (HTTP ${res.status})`, res.status, json.error?.code ?? null);
    }
    return { providerMessageId: json.messages[0].id };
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
