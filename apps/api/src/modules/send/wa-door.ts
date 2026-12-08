import { graphBase, graphMessage, type WaLineAccess, type WaOutgoing, type WaTransport } from '@spot/intake/whatsapp';
import type { Deps } from '../../common/deps.ts';

/**
 * THE WHATSAPP DOOR (round 4.3). It is built here and used in exactly two places, both inside a signed-in person's request: the one Send route (an RFQ draft: the quotation, the need-details and follow-up
 * templates) and the chat reply route (a person's own words). apps/api/test/no-auto-send.unit.test.ts keeps it that way. It sends messages only: never a read receipt or a typing indicator (decisions 5, 31).
 * Unit and db tests give their own fake through deps.whatsapp; the browser stack and the stand-in db test talk to the Meta stand-in (round 4.5: graphBase, never in production).
 */

/** Meta's Graph API (graphBase: Meta's address, v27.0 unless WA_GRAPH_VERSION; the Meta stand-in outside production). */
export class GraphWaTransport implements WaTransport {
  constructor(private readonly base = graphBase()) {}
  async send(line: WaLineAccess, m: WaOutgoing): Promise<{ wamid: string }> {
    const auth = { authorization: `Bearer ${line.token}` };
    let mediaId: string | null = null;
    const doc = m.kind === 'text' ? null : m.document;
    if (doc) {
      const form = new FormData();
      form.set('messaging_product', 'whatsapp');
      form.set('type', doc.mime);
      form.set('file', new Blob([doc.bytes], { type: doc.mime }), doc.filename);
      const up = await fetch(`${this.base}/${encodeURIComponent(line.phoneNumberId)}/media`, { method: 'POST', headers: auth, body: form, redirect: 'error' });
      if (!up.ok) throw new Error(`Meta refused the file (${up.status})`);
      mediaId = String(((await up.json()) as { id?: string }).id ?? '') || null;
      if (!mediaId) throw new Error('Meta gave no id for the file');
    }
    const r = await fetch(`${this.base}/${encodeURIComponent(line.phoneNumberId)}/messages`, { method: 'POST', headers: { ...auth, 'content-type': 'application/json' }, body: JSON.stringify(graphMessage(m, mediaId)), redirect: 'error' });
    if (!r.ok) throw new Error(`Meta refused the message (${r.status})`);
    const wamid = ((await r.json()) as { messages?: Array<{ id?: string }> }).messages?.[0]?.id;
    if (!wamid) throw new Error('Meta gave no message id');
    return { wamid };
  }
}

/** The door for this server: a test's own, or Meta (the stand-in outside production). */
export function waDoor(deps: Pick<Deps, 'whatsapp'>): WaTransport {
  return deps.whatsapp?.transport ?? new GraphWaTransport();
}
