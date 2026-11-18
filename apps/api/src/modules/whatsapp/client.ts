import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * The WhatsApp Business Platform (Meta's Cloud API) with the company's own number. Settings come from the environment:
 * WA_PHONE_NUMBER_ID, WA_TOKEN, WA_VERIFY_TOKEN, WA_APP_SECRET. Replies go only to a number a person has linked to their account
 * (the bot's reply to a message from that number), never to a customer or partner: MARSA's rule that only a person's click sends
 * to the outside world is unchanged (apps/api/test/no-auto-send.unit.test.ts).
 */

export interface WaConfig { phoneNumberId: string; token: string; verifyToken: string; appSecret: string; version: string }

export function waConfig(env: NodeJS.ProcessEnv = process.env): WaConfig | null {
  const c = { phoneNumberId: env.WA_PHONE_NUMBER_ID, token: env.WA_TOKEN, verifyToken: env.WA_VERIFY_TOKEN, appSecret: env.WA_APP_SECRET };
  if (!c.phoneNumberId || !c.token || !c.verifyToken || !c.appSecret) return null;
  return { ...(c as Omit<WaConfig, 'version'>), version: env.WA_API_VERSION || 'v21.0' };
}

/** The web address a link in a message points at: WA_WEB_URL, else WEB_ORIGIN, else the local dev server. */
export function webBase(env: NodeJS.ProcessEnv = process.env): string {
  return (env.WA_WEB_URL || env.WEB_ORIGIN || 'http://localhost:3000').replace(/\/+$/, '');
}

/** What the bot says. A link button needs a public https address; anything else is sent as text so it is never lost. */
export type Out =
  | { kind: 'text'; text: string }
  | { kind: 'buttons'; text: string; buttons: Array<{ id: string; title: string }> }
  | { kind: 'link'; text: string; label: string; url: string }
  /** A pick-one menu: up to 10 rows under one button. */
  | { kind: 'list'; text: string; button: string; rows: Array<{ id: string; title: string; description?: string }> };

/** X-Hub-Signature-256 is "sha256=" + HMAC-SHA256 of the raw body with the app secret. */
export function validSignature(rawBody: Buffer | undefined, header: string | undefined, appSecret: string): boolean {
  if (!rawBody || !header?.startsWith('sha256=')) return false;
  const want = createHmac('sha256', appSecret).update(rawBody).digest();
  const got = Buffer.from(header.slice(7), 'hex');
  return got.length === want.length && timingSafeEqual(got, want);
}

export interface Incoming { id: string; from: string; text?: string; buttonId?: string; phoneNumberId: string | null }

/** The messages in a webhook body. Delivery receipts, reactions, media and anything else are skipped (the bot answers text and button taps). */
export function incomingMessages(body: unknown): Incoming[] {
  const out: Incoming[] = [];
  const entries = (body as { entry?: unknown[] } | null)?.entry;
  if (!Array.isArray(entries)) return out;
  for (const e of entries) for (const ch of ((e as { changes?: unknown[] })?.changes ?? []) as Array<{ value?: Record<string, unknown> }>) {
    const v = ch?.value;
    const phoneNumberId = (v?.metadata as { phone_number_id?: string } | undefined)?.phone_number_id ?? null;
    for (const m of ((v?.messages ?? []) as Array<Record<string, any>>)) {
      if (typeof m?.id !== 'string' || typeof m?.from !== 'string') continue;
      if (m.type === 'text' && typeof m.text?.body === 'string') out.push({ id: m.id, from: m.from, text: m.text.body, phoneNumberId });
      else if (m.type === 'interactive' && m.interactive?.button_reply?.id) out.push({ id: m.id, from: m.from, buttonId: String(m.interactive.button_reply.id), phoneNumberId });
      else if (m.type === 'interactive' && m.interactive?.list_reply?.id) out.push({ id: m.id, from: m.from, buttonId: String(m.interactive.list_reply.id), phoneNumberId });
      else if (m.type === 'button' && m.button?.payload) out.push({ id: m.id, from: m.from, buttonId: String(m.button.payload), phoneNumberId });
    }
  }
  return out;
}

const clip = (s: string, n: number) => (s.length <= n ? s : `${s.slice(0, n - 1)}…`);
const isPublicHttps = (u: string) => { try { const x = new URL(u); return x.protocol === 'https:' && !/^(localhost|127\.|0\.0\.0\.0|\[::1\])/.test(x.hostname) && !x.hostname.endsWith('.local'); } catch { return false; } };

/** The Cloud API body for one message. Limits: body 1024 characters, button titles 20, at most 3 reply buttons. */
export function payloadFor(to: string, o: Out): Record<string, unknown> {
  const base = { messaging_product: 'whatsapp', recipient_type: 'individual', to };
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

/** Sends one message. Never throws: a failed send is logged (without the token) and reported as false. */
export async function sendMessage(cfg: WaConfig, to: string, o: Out, fetchImpl: typeof fetch = fetch): Promise<boolean> {
  try {
    const r = await fetchImpl(`https://graph.facebook.com/${cfg.version}/${cfg.phoneNumberId}/messages`, {
      method: 'POST', headers: { authorization: `Bearer ${cfg.token}`, 'content-type': 'application/json' },
      body: JSON.stringify(payloadFor(to, o)), signal: AbortSignal.timeout(10_000),
    });
    if (!r.ok) console.warn(`whatsapp: send failed (${r.status}) ${(await r.text().catch(() => '')).slice(0, 300)}`);
    return r.ok;
  } catch (e) {
    console.warn(`whatsapp: send failed: ${(e as Error).message}`);
    return false;
  }
}

/** The business number people send to, for the link on the Account page. Cached; null when Meta does not say. */
let shown: { at: number; value: string | null } | null = null;
export async function businessNumber(cfg: WaConfig, fetchImpl: typeof fetch = fetch): Promise<string | null> {
  if (shown && Date.now() - shown.at < 3_600_000) return shown.value;
  let value: string | null = null;
  try {
    const r = await fetchImpl(`https://graph.facebook.com/${cfg.version}/${cfg.phoneNumberId}?fields=display_phone_number`, {
      headers: { authorization: `Bearer ${cfg.token}` }, signal: AbortSignal.timeout(5_000),
    });
    if (r.ok) value = ((await r.json()) as { display_phone_number?: string }).display_phone_number ?? null;
  } catch { /* the page then says "the MARSA WhatsApp number" */ }
  shown = { at: Date.now(), value };
  return value;
}
