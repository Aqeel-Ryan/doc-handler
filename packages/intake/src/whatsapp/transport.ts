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

/** The in-test fake of Meta (and the browser-test stack's, behind E2E_FAKE_WHATSAPP): keeps what it was given, answers a message id. Never used in production. */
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
