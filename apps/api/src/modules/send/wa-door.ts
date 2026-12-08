import { graphMessage, MemoryWaTransport, type WaLineAccess, type WaOutgoing, type WaTransport } from '@spot/intake/whatsapp';
import type { Deps } from '../../common/deps.ts';

/**
 * THE WHATSAPP DOOR (round 4.3). It is built here and used in exactly two places, both inside a signed-in person's request: the one Send route (an RFQ draft: the quotation, the need-details and follow-up
 * templates) and the chat reply route (a person's own words). apps/api/test/no-auto-send.unit.test.ts keeps it that way. It sends messages only: never a read receipt or a typing indicator (decisions 5, 31).
 * With E2E_FAKE_WHATSAPP=1 (never in production) the door keeps the messages in memory (GET /__e2e/wa-outbox) and talks to nobody. Tests give their own fake through deps.whatsapp.
 */
export const fakeWhatsAppEnabled = (env: NodeJS.ProcessEnv = process.env): boolean => env.E2E_FAKE_WHATSAPP === '1' && env.NODE_ENV !== 'production';
export const fakeWhatsApp = new MemoryWaTransport();

/** Meta's Graph API (the version is re-checked at build: WHATSAPP-RECONCILE section 2 names v27.0). */
class GraphWaTransport implements WaTransport {
  constructor(private readonly base = `https://graph.facebook.com/${process.env.WA_GRAPH_VERSION || 'v27.0'}`) {}
  async send(line: WaLineAccess, m: WaOutgoing): Promise<{ wamid: string }> {
    const auth = { authorization: `Bearer ${line.token}` };
    let mediaId: string | null = null;
    const doc = m.kind === 'text' ? null : m.document;
    if (doc) {
      const form = new FormData();
      form.set('messaging_product', 'whatsapp');
      form.set('type', doc.mime);
      form.set('file', new Blob([doc.bytes], { type: doc.mime }), doc.filename);
      const up = await fetch(`${this.base}/${encodeURIComponent(line.phoneNumberId)}/media`, { method: 'POST', headers: auth, body: form });
      if (!up.ok) throw new Error(`Meta refused the file (${up.status})`);
      mediaId = String(((await up.json()) as { id?: string }).id ?? '') || null;
      if (!mediaId) throw new Error('Meta gave no id for the file');
    }
    const r = await fetch(`${this.base}/${encodeURIComponent(line.phoneNumberId)}/messages`, { method: 'POST', headers: { ...auth, 'content-type': 'application/json' }, body: JSON.stringify(graphMessage(m, mediaId)) });
    if (!r.ok) throw new Error(`Meta refused the message (${r.status})`);
    const wamid = ((await r.json()) as { messages?: Array<{ id?: string }> }).messages?.[0]?.id;
    if (!wamid) throw new Error('Meta gave no message id');
    return { wamid };
  }
}

/** The door for this server: a test's own, the browser-test fake, or Meta. */
export function waDoor(deps: Pick<Deps, 'whatsapp'>): WaTransport {
  return deps.whatsapp?.transport ?? (fakeWhatsAppEnabled() ? fakeWhatsApp : new GraphWaTransport());
}
