// The WhatsApp CUSTOMER LINE in the worker (round 4.3): the chats the webhook saved are sorted by rules, RFQ chats read, and a customer's answer (a tapped Accept, a typed yes) handled by the same
// decision as a mail's. The worker READS and records; it never sends (apps/api/test/no-auto-send.unit.test.ts: it cannot reach a send door, mail or WhatsApp).
import { withoutTenant, withTenant, type Db } from '@spot/db';
import type { JsonReader } from '@spot/kernel';
import { fetchPendingMediaAll, GraphMediaSource, MemoryMediaSource, processPending, purgeWhatsAppAll, type AnswerHook, type MediaScanner, type MediaStore, type Processed, type WaMediaSource } from '@spot/intake/whatsapp';
import { handleWhatsAppAnswer, type OutcomePorts } from '@spot/answers/service';
import { outcomePorts } from './customer-reply.ts';

/** The answer hook: the same plain-yes decision as a mail (ask-once choice 3), through the outcome functions. */
export const whatsappAnswerHook = (o: { reader: JsonReader | null; now?: Date; ports?: OutcomePorts }): AnswerHook =>
  (tx, a) => handleWhatsAppAnswer(tx, { rfq: a.rfq, partyId: a.partyId, waMessageId: a.waMessageId, button: a.button, text: a.text, replyTo: a.replyTo }, { reader: o.reader, ports: o.ports ?? outcomePorts, now: o.now });

/** The browser stack's fake of Meta's files (E2E_FAKE_WHATSAPP=1, never in production): a tiny photo, a voice note's Ogg header and a PDF, by the id the spec sends. */
export const fakeWhatsAppEnabled = (env: NodeJS.ProcessEnv = process.env): boolean => env.E2E_FAKE_WHATSAPP === '1' && env.NODE_ENV !== 'production';
const PHOTO = Buffer.from('/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=', 'base64');
const fakeMedia = (id: string): Uint8Array | null => (id.startsWith('e2e-photo') ? new Uint8Array(PHOTO) : id.startsWith('e2e-voice') ? new Uint8Array(Buffer.concat([Buffer.from('OggS'), Buffer.alloc(60)])) : id.startsWith('e2e-doc') ? new TextEncoder().encode('%PDF-1.4\n% e2e document\n%%EOF') : null);
/** Where the worker downloads files from: Meta, or the browser stack's fake. */
export const mediaSource = (): WaMediaSource => (fakeWhatsAppEnabled() ? new MemoryMediaSource(new Map(), fakeMedia) : new GraphMediaSource());

/** One pass over every company with its customer line switched on: the files that came are downloaded, scanned and kept sealed first, then the chats are sorted. One company failing never stops the others. */
export async function whatsappAll(db: Db, o: { reader: JsonReader | null; now?: Date; force?: boolean; files?: { store: MediaStore; scanner: MediaScanner } | null; source?: WaMediaSource }): Promise<Processed[]> {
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
