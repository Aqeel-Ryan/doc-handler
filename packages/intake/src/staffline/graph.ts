import { graphBase, graphMessage, type WaLineAccess, type WaOutgoing, type WaTransport } from '../whatsapp/transport.ts';

/**
 * Meta's Graph API for the STAFF line (round 4.4): text, reply buttons and templates to a linked person's own number. No file is ever uploaded here (the staff line sends no document), no read receipt and no
 * typing indicator. Used only through the staff door (door.ts). The address is the customer line's (graphBase: Meta, or the Meta stand-in outside production; round 4.5).
 */
export class GraphStaffTransport implements WaTransport {
  constructor(private readonly base = graphBase()) {}
  async send(line: WaLineAccess, m: WaOutgoing): Promise<{ wamid: string }> {
    if (m.kind !== 'text' && m.document) throw new Error('the staff line sends no document');
    const r = await fetch(`${this.base}/${encodeURIComponent(line.phoneNumberId)}/messages`, { method: 'POST', headers: { authorization: `Bearer ${line.token}`, 'content-type': 'application/json' }, body: JSON.stringify(graphMessage(m, null)), redirect: 'error' });   // a redirect could carry the token elsewhere (W3 4.5)
    if (!r.ok) throw new Error(`Meta refused the message (${r.status})`);
    const wamid = ((await r.json()) as { messages?: Array<{ id?: string }> }).messages?.[0]?.id;
    if (!wamid) throw new Error('Meta gave no message id');
    return { wamid };
  }
}
