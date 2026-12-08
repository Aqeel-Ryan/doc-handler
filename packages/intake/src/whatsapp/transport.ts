/**
 * What a WhatsApp send IS, as data (the Meta side behind an interface: WHATSAPP-RECONCILE 4.3; the full stand-in is round 4.5). The door that talks to Meta is built in the API (the send module's WhatsApp door) and
 * called ONLY by the one Send route and the chat reply route, inside a signed-in person's request (apps/api/test/no-auto-send.unit.test.ts). Nothing in this file sends.
 * Meta's message shapes [verified, 5 Dec 2026]: text; interactive "button" with a document header and up to three reply buttons (20 characters each); template with components (header document, body
 * parameters, quick-reply button payloads). MARSA never sends a read receipt or a typing indicator (decisions 5 and 31): there is no such shape here.
 */
export interface WaDocument { bytes: Uint8Array; filename: string; mime: 'application/pdf' }
export type WaOutgoing =
  | { kind: 'text'; to: string; text: string }
  | { kind: 'buttons'; to: string; text: string; document: WaDocument | null; buttons: Array<{ id: string; title: string }> }
  | { kind: 'template'; to: string; name: string; language: 'en'; params: string[]; document: WaDocument | null; buttonPayloads: string[] };
export interface WaLineAccess { phoneNumberId: string; token: string }

/**
 * WHERE META IS (round 4.5). Every call to Meta's Graph API starts from this one address: https://graph.facebook.com/<version> (WA_GRAPH_VERSION, default v27.0). Outside production only, WA_GRAPH_BASE
 * points the same calls at the Meta stand-in (tools/dev/meta-standin: the db tests and the browser stack); in production it is ignored, so a server can never be pointed away from Meta by a setting.
 */
export const META_GRAPH = 'https://graph.facebook.com';
export function graphBase(env: NodeJS.ProcessEnv = process.env): string {
  const version = /^v\d{1,3}\.\d{1,2}$/.test(env.WA_GRAPH_VERSION ?? '') ? env.WA_GRAPH_VERSION! : 'v27.0';
  if (env.NODE_ENV !== 'production' && env.WA_GRAPH_BASE && /^https?:\/\/[^\s/]+(\/[^\s]*)?$/.test(env.WA_GRAPH_BASE)) return env.WA_GRAPH_BASE.replace(/\/+$/, '');
  return `${META_GRAPH}/${version}`;
}
/**
 * THE HOSTS A FILE MAY BE DOWNLOADED FROM (round 4.5, REVIEW-LATER 4.3 W3 3rd pass): Meta's media lookup answers with a short-lived address, and the line's token goes with the download, so the address must be
 * one of Meta's own file hosts. The list: Meta's lookaside host (WA_MEDIA_HOSTS adds more, comma separated). In production only https and only hosts under Meta's own domains are taken from the setting;
 * outside production the setting may name the stand-in's host (plain http allowed there).
 */
export const META_MEDIA_HOSTS: readonly string[] = ['lookaside.fbsbx.com'];
const META_DOMAINS = /(^|\.)(fbsbx\.com|facebook\.com|fbcdn\.net|whatsapp\.net)$/;
export function mediaHostAllowed(url: string, env: NodeJS.ProcessEnv = process.env): boolean {
  let u: URL;
  try { u = new URL(url); } catch { return false; }
  if (u.username || u.password) return false;
  const prod = env.NODE_ENV === 'production';
  const extra = (env.WA_MEDIA_HOSTS ?? '').split(',').map((h) => h.trim().toLowerCase()).filter((h) => /^[a-z0-9.-]{1,253}(:\d{1,5})?$/.test(h)).filter((h) => !prod || META_DOMAINS.test(h));
  const host = u.host.toLowerCase();
  if (META_MEDIA_HOSTS.includes(host)) return u.protocol === 'https:';
  if (!extra.includes(host)) return false;
  return u.protocol === 'https:' || (!prod && u.protocol === 'http:');
}
/** The door: one call, the message out, Meta's message id back. Throws on a refusal (the caller records it as failed). */
export interface WaTransport { send(line: WaLineAccess, m: WaOutgoing): Promise<{ wamid: string }> }

/** The body Meta's messages endpoint takes, once a document was uploaded (its media id). Pure: unit tested. */
export function graphMessage(m: WaOutgoing, mediaId: string | null): Record<string, unknown> {
  const base = { messaging_product: 'whatsapp', recipient_type: 'individual', to: m.to };
  if (m.kind === 'text') return { ...base, type: 'text', text: { preview_url: false, body: m.text } };
  if (m.kind === 'buttons') {
    return {
      ...base, type: 'interactive', interactive: {
        type: 'button', ...(m.document && mediaId ? { header: { type: 'document', document: { id: mediaId, filename: m.document.filename } } } : {}),
        body: { text: m.text }, action: { buttons: m.buttons.map((b) => ({ type: 'reply', reply: { id: b.id, title: b.title.slice(0, 20) } })) },
      },
    };
  }
  const components: Array<Record<string, unknown>> = [];
  if (m.document && mediaId) components.push({ type: 'header', parameters: [{ type: 'document', document: { id: mediaId, filename: m.document.filename } }] });
  if (m.params.length) components.push({ type: 'body', parameters: m.params.map((text) => ({ type: 'text', text })) });
  m.buttonPayloads.forEach((payload, index) => components.push({ type: 'button', sub_type: 'quick_reply', index: String(index), parameters: [{ type: 'payload', payload }] }));
  return { ...base, type: 'template', template: { name: m.name, language: { code: m.language }, components } };
}

/** The in-test fake of Meta for unit and db tests (the browser stack talks to the Meta stand-in instead, round 4.5): keeps what it was given, answers a message id. Never used in production. */
export class MemoryWaTransport implements WaTransport {
  readonly sent: Array<{ line: string; message: WaOutgoing; wamid: string }> = [];
  failNext: string | null = null;
  async send(line: WaLineAccess, m: WaOutgoing): Promise<{ wamid: string }> {
    if (this.failNext) { const why = this.failNext; this.failNext = null; throw new Error(why); }
    const wamid = `wamid.fake${String(this.sent.length + 1).padStart(6, '0')}`;
    this.sent.push({ line: line.phoneNumberId, message: m, wamid });
    return { wamid };
  }
}
