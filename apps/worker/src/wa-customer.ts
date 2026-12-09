// The WhatsApp CUSTOMER LINE in the worker (round 4.3): the chats the webhook saved are sorted by rules, RFQ chats read, and a customer's answer (a tapped Accept, a typed yes) handled by the same
// decision as a mail's. The worker READS and records; it never sends (apps/api/test/no-auto-send.unit.test.ts: it cannot reach a send door, mail or WhatsApp).
import { withoutTenant, withTenant, type Db } from '@spot/db';
import type { JsonReader, SealedObjectStore } from '@spot/kernel';
import { fetchPendingMediaAll, GraphMediaSource, processPending, purgeWhatsAppAll, type AnswerHook, type MediaScanner, type Processed, type WaMediaSource } from '@spot/intake/whatsapp';
import { handleWhatsAppAnswer, type OutcomePorts } from '@spot/answers/service';
import { outcomePorts } from './customer-reply.ts';

/** The answer hook: the same plain-yes decision as a mail (ask-once choice 3), through the outcome functions. */
export const whatsappAnswerHook = (o: { reader: JsonReader | null; now?: Date; ports?: OutcomePorts }): AnswerHook =>
  (tx, a) => handleWhatsAppAnswer(tx, { rfq: a.rfq, partyId: a.partyId, waMessageId: a.waMessageId, button: a.button, text: a.text, replyTo: a.replyTo }, { reader: o.reader, ports: o.ports ?? outcomePorts, now: o.now });

/** Where the worker downloads files from: Meta's Graph API (the Meta stand-in outside production: the browser stack, round 4.5), hardened (host list, size cap while streaming). */
export const mediaSource = (): WaMediaSource => new GraphMediaSource();

/** One pass over every company with its customer line switched on: the files that came are downloaded, scanned and kept sealed first, then the chats are sorted. One company failing never stops the others. */
export async function whatsappAll(db: Db, o: { reader: JsonReader | null; now?: Date; force?: boolean; files?: { store: SealedObjectStore; scanner: MediaScanner } | null; source?: WaMediaSource }): Promise<Processed[]> {
  await fetchPendingMediaAll(db, { source: o.source ?? mediaSource(), store: o.files?.store ?? null, scanner: o.files?.scanner ?? null });
  const tenants = await withoutTenant(db, async (tx) => (await tx.query(`SELECT tenant_id FROM company_directory`)).rows.map((r) => r.tenant_id as string));
  const out: Processed[] = [];
  for (const t of tenants) {
    try {
      const now = o.now ?? new Date();
      out.push(await withTenant(db, t, (tx) => processPending(tx, { reader: o.reader, now, force: o.force, onAnswer: whatsappAnswerHook({ reader: o.reader, now }) })));
    } catch (e) { console.error(`[worker] WhatsApp chats for a company failed: ${e instanceof Error ? e.message : 'failed'}`); }
  }
  return out;
}

export { purgeWhatsAppAll };
