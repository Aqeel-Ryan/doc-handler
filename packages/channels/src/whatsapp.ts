import { createHmac, timingSafeEqual } from 'node:crypto';
import { requireGrant } from '@marsa/kernel';
import { clip, fetchTransport, isPublicHttps, type ChannelAdapter, type HttpTransport } from './adapter.ts';
import type { InboundFile, InboundMessage, Out, RawRequest, SendAuthority, SendResult, Verified } from './types.ts';

/**
 * WhatsApp Business (Meta's Cloud API) with the company's own number. Transport only (see adapter.ts). Settings: WA_PHONE_NUMBER_ID, WA_TOKEN,
 * WA_VERIFY_TOKEN, WA_APP_SECRET (and optional WA_API_VERSION, WA_TEMPLATE_NAME, WA_TEMPLATE_LANG). The public address Meta calls is /webhooks/whatsapp
 * and has not changed.
 */
export interface WaConfig { phoneNumberId: string; token: string; verifyToken: string; appSecret: string; version: string }

export function waConfig(env: NodeJS.ProcessEnv = process.env): WaConfig | null {
  const c = { phoneNumberId: env.WA_PHONE_NUMBER_ID, token: env.WA_TOKEN, verifyToken: env.WA_VERIFY_TOKEN, appSecret: env.WA_APP_SECRET };
  if (!c.phoneNumberId || !c.token || !c.verifyToken || !c.appSecret) return null;
  return { ...(c as Omit<WaConfig, 'version'>), version: env.WA_API_VERSION || 'v21.0' };
}

/** The pre-approved template for a message outside the 24-hour window, or null when none is set up (nothing is then sent outside the window). */
export function waTemplate(env: NodeJS.ProcessEnv = process.env): { name: string; language: string } | null {
  const name = env.WA_TEMPLATE_NAME?.trim();
  return name ? { name, language: env.WA_TEMPLATE_LANG?.trim() || 'en' } : null;
}

export function whatsAppFromEnv(env: NodeJS.ProcessEnv = process.env, transport: HttpTransport = fetchTransport, log: (m: string) => void = console.log): WhatsAppAdapter | null {
  const cfg = waConfig(env);
  if (!cfg) { log('whatsapp: disabled (WA_PHONE_NUMBER_ID, WA_TOKEN, WA_VERIFY_TOKEN and WA_APP_SECRET are not all set)'); return null; }
  return new WhatsAppAdapter(cfg, transport);
}

/** X-Hub-Signature-256 is "sha256=" + HMAC-SHA256 of the raw body with the app secret. */
export function validSignature(rawBody: Buffer | undefined, header: string | undefined, appSecret: string): boolean {
  if (!rawBody || !header?.startsWith('sha256=')) return false;
  const want = createHmac('sha256', appSecret).update(rawBody).digest();
  const got = Buffer.from(header.slice(7), 'hex');
  return got.length === want.length && timingSafeEqual(got, want);
}

/** The Cloud API body for one message. Limits: body 1024 characters, button titles 20, at most 3 reply buttons. */
export function payloadFor(to: string, o: Out): Record<string, unknown> {
  const base = { messaging_product: 'whatsapp', recipient_type: 'individual', to };
  if (o.kind === 'template') {
    return { ...base, type: 'template', template: { name: o.name, language: { code: o.language }, ...(o.params.length ? { components: [{ type: 'body', parameters: o.params.map((p) => ({ type: 'text', text: clip(p, 1000) })) }] } : {}) } };
  }
  if (o.kind === 'buttons') {
    return { ...base, type: 'interactive', interactive: { type: 'button', body: { text: clip(o.text, 1024) },
      action: { buttons: o.buttons.slice(0, 3).map((b) => ({ type: 'reply', reply: { id: b.id.slice(0, 256), title: clip(b.title, 20) } })) } } };
  }
  if (o.kind === 'list') {
    return { ...base, type: 'interactive', interactive: { type: 'list', body: { text: clip(o.text, 1024) },
      action: { button: clip(o.button, 20), sections: [{ title: 'Choose one', rows: o.rows.slice(0, 10).map((r) => ({ id: r.id.slice(0, 200), title: clip(r.title, 24), ...(r.description ? { description: clip(r.description, 72) } : {}) })) }] } } };
  }
  if (o.kind === 'link' && isPublicHttps(o.url)) {
    return { ...base, type: 'interactive', interactive: { type: 'cta_url', body: { text: clip(o.text, 1024) },
      action: { name: 'cta_url', parameters: { display_text: clip(o.label, 20), url: o.url } } } };
  }
  const text = o.kind === 'link' ? `${o.text}\n${o.url}` : o.text;
  return { ...base, type: 'text', text: { body: clip(text, 4096), preview_url: false } };
}

export class WhatsAppAdapter implements ChannelAdapter {
  readonly kind = 'whatsapp' as const;
  constructor(private readonly cfg: WaConfig, private readonly http: HttpTransport = fetchTransport) {}

  /** Meta's one-time check when the webhook is set up: echo the challenge if the verify token is ours. */
  handshake(q: Record<string, string | undefined>) {
    const token = q['hub.verify_token'];
    if (q['hub.mode'] !== 'subscribe' || !token || token !== this.cfg.verifyToken) return { status: 403, body: 'Forbidden' };
    return { status: 200, body: String(q['hub.challenge'] ?? '') };
  }

  /** Every call must carry Meta's signature made with the app secret: without it nothing is trusted. */
  verify(req: RawRequest): Verified {
    return validSignature(req.rawBody, String(req.headers['x-hub-signature-256'] ?? ''), this.cfg.appSecret) ? { ok: true } : { ok: false, status: 401, reason: 'Bad signature' };
  }

  /** The messages in a webhook body (for this number only). Receipts and reactions are skipped; text, taps and files are read. */
  parse(body: unknown): InboundMessage[] {
    const out: InboundMessage[] = [];
    const entries = (body as { entry?: unknown[] } | null)?.entry;
    if (!Array.isArray(entries)) return out;
    for (const e of entries) for (const ch of ((e as { changes?: unknown[] })?.changes ?? []) as Array<{ value?: Record<string, unknown> }>) {
      const v = ch?.value;
      const pn = (v?.metadata as { phone_number_id?: string } | undefined)?.phone_number_id ?? null;
      if (pn && pn !== this.cfg.phoneNumberId) continue;
      for (const m of ((v?.messages ?? []) as Array<Record<string, any>>)) {
        if (typeof m?.id !== 'string' || typeof m?.from !== 'string' || !/^[0-9]{7,15}$/.test(m.from)) continue;
        const base = { kind: 'whatsapp' as const, providerMessageId: m.id, from: `+${m.from}`, replyTo: m.from, at: new Date(Number(m.timestamp) * 1000 || Date.now()) };
        if (m.type === 'text' && typeof m.text?.body === 'string') out.push({ ...base, text: m.text.body });
        else if (m.type === 'interactive' && (m.interactive?.button_reply?.id || m.interactive?.list_reply?.id)) out.push({ ...base, buttonId: String(m.interactive.button_reply?.id ?? m.interactive.list_reply.id) });
        else if (m.type === 'button' && m.button?.payload) out.push({ ...base, buttonId: String(m.button.payload) });
        else if ((m.type === 'image' || m.type === 'document') && typeof m[m.type]?.id === 'string') {
          const f = m[m.type];
          out.push({ ...base, files: [{ mediaId: f.id, filename: f.filename ?? null, mimeType: f.mime_type ?? null }], caption: f.caption });
        }
      }
    }
    return out;
  }

  async send(to: string, out: Out, authority: SendAuthority): Promise<SendResult> {
    // An outside party (a customer) is reached only with an approval from a person, recorded by the ApprovalGate.
    if (authority.audience === 'external') {
      try { requireGrant(authority.grant, ['whatsapp_external', 'customer_notification']); } catch (e) { return { ok: false, error: (e as Error).message }; }
    }
    try {
      const r = await this.http.request(`https://graph.facebook.com/${this.cfg.version}/${this.cfg.phoneNumberId}/messages`, {
        method: 'POST', headers: { authorization: `Bearer ${this.cfg.token}`, 'content-type': 'application/json' }, body: JSON.stringify(payloadFor(to.replace(/^\+/, ''), out)),
      });
      if (!r.ok) { const t = (await r.text().catch(() => '')).slice(0, 300); console.warn(`whatsapp: send failed (${r.status}) ${t}`); return { ok: false, error: `HTTP ${r.status}` }; }
      const j = (await r.json().catch(() => ({}))) as { messages?: Array<{ id?: string }> };
      return { ok: true, providerMessageId: j.messages?.[0]?.id };
    } catch (e) {
      console.warn(`whatsapp: send failed: ${(e as Error).message}`);
      return { ok: false, error: (e as Error).message };
    }
  }

  async fetchMedia(file: InboundFile): Promise<{ bytes: Uint8Array; mimeType: string | null }> {
    const auth = { authorization: `Bearer ${this.cfg.token}` };
    const meta = (await (await this.http.request(`https://graph.facebook.com/${this.cfg.version}/${encodeURIComponent(file.mediaId)}`, { headers: auth })).json()) as { url?: string; mime_type?: string };
    if (!meta.url || !/^https:\/\/[^/]*\.(fbcdn\.net|facebook\.com|whatsapp\.net)\//.test(meta.url)) throw new Error('whatsapp: the file is not available');
    const r = await this.http.request(meta.url, { headers: auth, timeoutMs: 30_000 });
    if (!r.ok) throw new Error(`whatsapp: could not download the file (${r.status})`);
    return { bytes: await r.bytes(), mimeType: meta.mime_type ?? file.mimeType };
  }

  /** The business number people send to, for the link on the Account page. Null when Meta does not say. */
  async businessNumber(): Promise<string | null> {
    try {
      const r = await this.http.request(`https://graph.facebook.com/${this.cfg.version}/${this.cfg.phoneNumberId}?fields=display_phone_number`, { headers: { authorization: `Bearer ${this.cfg.token}` }, timeoutMs: 5000 });
      return r.ok ? ((await r.json()) as { display_phone_number?: string }).display_phone_number ?? null : null;
    } catch { return null; }
  }
}
