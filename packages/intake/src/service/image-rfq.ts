import type { Tx } from '@spot/db';
import { addTimeline, audit, recordReview } from '@spot/kernel';
import { senderScope } from './learning-scope.ts';
import { IMAGE_EDITABLE_FIELDS, IMAGE_EVIDENCE_MAX, IMAGE_FIELDS, type ImageField, type ImageReadField } from '../read/image-enquiry.ts';
import { proveFigureByArithmetic, proveFigureByText, type FigureProof } from '../read/image-proof.ts';

/**
 * An RFQ whose fields were read from an image (a scan or a photo): rfq.image_read_fields holds, per field, the sentence the model transcribed for it and the file it came from. Partner requests
 * cannot start until a person confirms the fields (readiness, blocker 'image_unconfirmed'). The evidence is the customer's own words from an attachment, kept short (300 characters), and shown only to
 * the people who may edit the RFQ: the same class as a partner quote's evidence. The mail text itself is never stored.
 */
export class ImageRfqError extends Error {
  constructor(readonly code: 'not_found' | 'forbidden' | 'nothing_to_confirm' | 'already_confirmed' | 'invalid', message: string) { super(message); }
}
export interface StoredImageField {
  evidence: string; attachmentId: string | null; filename: string | null; by: 'image' | 'person'; value?: string | number | boolean;
  /** Image rule 7 (a), decided at intake while the mail was in hand: the sentence of the mail's own text that states this figure with its unit (300 characters at most). Never from history; confirms nothing by itself. */
  proof?: FigureProof;
  /** Round 4.0: a second, independent reading of the image gave this figure otherwise ("Two readings differ"). A flag only: the value stays the first reading's, nothing is picked. */
  readings?: 'differ';
}
export const IMAGE_UNCONFIRMED_TEXT = 'Fields were read from an image: confirm them before asking partners';
export const IMAGE_RFQ_NOTE = 'Read from an image: check it against the attachment';

const isField = (s: string): s is ImageField => (IMAGE_FIELDS as readonly string[]).includes(s);
const snake = (k: string) => k.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
const short = (s: string) => s.replace(/\s+/g, ' ').trim().slice(0, IMAGE_EVIDENCE_MAX);

/** What the RFQ holds now for each image field (what a person sees and confirms). A field with no value on the RFQ is absent. */
export async function currentImageValues(tx: Tx, rfqId: string): Promise<Partial<Record<ImageField, string | number | boolean>>> {
  const r = (await tx.query(
    `SELECT r.goods, r.weight_kg, r.volume_cbm, r.incoterm, to_char(r.ready_date, 'YYYY-MM-DD') AS ready_date, to_char(r.needed_by, 'YYYY-MM-DD') AS needed_by, r.dangerous_goods, r.reefer, r.customer_ref,
            coalesce(c.name, r.customer_name_read) AS customer_name
     FROM rfq r LEFT JOIN customer c ON c.id = r.customer_id AND c.tenant_id = r.tenant_id WHERE r.id = $1`, [rfqId])).rows[0];
  if (!r) return {};
  const lane = (await tx.query(`SELECT mode, origin_text, dest_text, equipment FROM rfq_lane WHERE rfq_id = $1 ORDER BY seq LIMIT 1`, [rfqId])).rows[0];
  const parties = (await tx.query(`SELECT role, name FROM rfq_party WHERE rfq_id = $1`, [rfqId])).rows as Array<{ role: string; name: string }>;
  const eq = Object.fromEntries(Object.entries((lane?.equipment ?? {}) as Record<string, unknown>).map(([k, v]) => [snake(k), v])) as Record<string, unknown>;
  const out: Partial<Record<ImageField, string | number | boolean>> = {};
  const put = (k: ImageField, v: unknown) => { if (v !== null && v !== undefined && v !== '' && v !== false && v !== 0) out[k] = typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean' ? v : String(v); };
  put('mode', lane?.mode); put('origin', lane?.origin_text); put('destination', lane?.dest_text);
  put('container_type', eq.container_type); put('container_count', eq.count); put('trucks', eq.trucks); put('pallets', eq.pallets);
  put('goods', r.goods); put('weight_kg', r.weight_kg === null ? null : Number(r.weight_kg)); put('volume_cbm', r.volume_cbm === null ? null : Number(r.volume_cbm));
  put('incoterm', r.incoterm); put('ready_date', r.ready_date); put('needed_by', r.needed_by); put('dangerous_goods', r.dangerous_goods); put('reefer', r.reefer);
  for (const p of parties) if (p.role === 'consignee' || p.role === 'shipper' || p.role === 'notify') put(p.role, p.name);
  put('customer_name', r.customer_name); put('reference', r.customer_ref);
  return out;
}

/**
 * Flags the RFQ as read from an image: keeps the fields that really ended up on the RFQ (a value the lane could not hold, such as a truck count on a container RFQ, is not shown as read).
 * Called by the inbound intake and by the API when a person creates an RFQ from the "Read an image" page. The confirmation columns start empty.
 */
export async function markImageRead(tx: Tx, rfqId: string, fields: ImageReadField[], actor: string, o: { /** The mail's own text, in hand at intake (never stored): rule 7 (a) looks for each figure in it. */ mailText?: string | null } = {}): Promise<ImageField[]> {
  const cur = await currentImageValues(tx, rfqId);
  const stored: Record<string, StoredImageField> = {};
  for (const f of fields) {
    if (!isField(f.name) || !f.evidence?.trim() || cur[f.name] === undefined) continue;
    // rule 7 (a), the mail's own text; else rule 7 (b), an identity inside the image's own sentence for the figure (round 4.0). Either only groups the field: the person's tick confirms it.
    const proof = proveFigureByText(f.name, cur[f.name], o.mailText) ?? proveFigureByArithmetic(f.name, cur[f.name], f.evidence);
    stored[f.name] = { evidence: short(f.evidence), attachmentId: f.attachmentId ? String(f.attachmentId).slice(0, 200) : null, filename: f.filename ? String(f.filename).slice(0, 200) : null, by: 'image', value: cur[f.name], ...(proof ? { proof } : {}), ...(f.readings === 'differ' ? { readings: 'differ' as const } : {}) };
  }
  const names = Object.keys(stored) as ImageField[];
  if (!names.length) return [];
  await tx.query(`UPDATE rfq SET image_read_fields = $2::jsonb, image_confirmed_by = NULL, image_confirmed_at = NULL, updated_at = now() WHERE id = $1`, [rfqId, JSON.stringify(stored)]);
  await addTimeline(tx, { rfqId, actor, kind: 'rfq.image_read', data: { fields: names } });
  await audit(tx, { actor, action: 'rfq.image_read', entity: 'rfq', entityId: rfqId, data: { fields: names } });
  return names;
}

export interface ImageReadView {
  fields: Array<{
    name: ImageField; value: string | number | boolean | null; readValue: string | number | boolean | null; evidence: string; attachmentId: string | null; filename: string | null; by: 'image' | 'person'; editable: boolean;
    /**
     * The plan's three groups (LEARNING.md 3.8), decided here: 'proved' = a figure the mail's own text states with its unit (rule 7 (a)) and still as read; 'need' = everything else. (The third group, a word
     * recommended from earlier reviews, is the suggested stage: the screen places a field there when the server sent an image_words suggestion for it.) Every group is confirmed by the person's one tick.
     */
    group: 'proved' | 'need';
    /** The sentence that proves it (only for a person who may edit the RFQ, like the evidence); for rule 7 (b) the sum ("3 x 450 = 1,350"). */
    proof: string | null;
    /** How it is proved: 'text' (rule 7 (a), "Confirmed by the mail's text") or 'arithmetic' (rule 7 (b), "Confirmed by arithmetic"); null when not proved. */
    proofHow: 'text' | 'arithmetic' | null;
    /** Round 4.0: the second reading of the image gave this figure otherwise, while the field still holds the value read ("Two readings differ"). */
    readingsDiffer: boolean;
  }>;
  confirmedBy: { id: string; name: string | null } | null; confirmedAt: string | null; confirmed: boolean;
}
/** What the RFQ page shows, or null when no image was read for the RFQ. `withEvidence` is false for a person who may not edit the RFQ: they see the field names and values, never the sentences. */
export async function imageReadView(tx: Tx, rfqId: string, withEvidence: boolean): Promise<ImageReadView | null> {
  const r = (await tx.query(`SELECT r.image_read_fields, r.image_confirmed_by, r.image_confirmed_at, u.display_name FROM rfq r LEFT JOIN app_user u ON u.id = r.image_confirmed_by AND u.tenant_id = r.tenant_id WHERE r.id = $1`, [rfqId])).rows[0];
  const stored = (r?.image_read_fields ?? {}) as Record<string, StoredImageField>;
  const names = IMAGE_FIELDS.filter((n) => stored[n]);
  if (!names.length) return null;
  const cur = await currentImageValues(tx, rfqId);
  return {
    fields: names.map((n) => ({
      name: n, value: cur[n] ?? null, readValue: stored[n]!.value ?? null, evidence: withEvidence ? stored[n]!.evidence : '', attachmentId: withEvidence ? stored[n]!.attachmentId : null, filename: withEvidence ? stored[n]!.filename : null,
      by: stored[n]!.by, editable: (IMAGE_EDITABLE_FIELDS as readonly string[]).includes(n),
      ...proofOf(stored[n]!, cur[n], withEvidence),
    })),
    confirmedBy: r.image_confirmed_by ? { id: r.image_confirmed_by, name: r.display_name ?? null } : null, confirmedAt: r.image_confirmed_at ? new Date(r.image_confirmed_at).toISOString() : null, confirmed: !!r.image_confirmed_at,
  };
}

/** Rule 7 (a) as shown: proved only while the figure on the RFQ is still the one that was read and proved (a person's edit, or a later change, puts it back with the rest). */
function proofOf(f: StoredImageField, now: unknown, withEvidence: boolean): { group: 'proved' | 'need'; proof: string | null; proofHow: 'text' | 'arithmetic' | null; readingsDiffer: boolean } {
  const asRead = f.by === 'image' && f.value !== undefined && now !== undefined && String(now) === String(f.value);
  const still = !!f.proof && asRead;
  return { group: still ? 'proved' : 'need', proof: still && withEvidence ? f.proof!.sentence : null, proofHow: still ? (f.proof!.how === 'arithmetic' ? 'arithmetic' : 'text') : null, readingsDiffer: asRead && f.readings === 'differ' };
}

/**
 * A person confirms the fields read from an image: as read, or after correcting some (`edited`: the names of the fields the person changed; the caller has already applied those edits through the same validation as an
 * RFQ edit). An edited field is marked 'person'. Only a person can confirm: a system actor is refused. Recorded with who, when and whether anything was corrected (timeline rfq.image_confirmed, audit).
 */
export async function confirmImageRfq(tx: Tx, actor: string, rfqId: string, o: { edited?: string[] } = {}): Promise<{ corrected: boolean; fields: ImageField[] }> {
  const m = /^user:([0-9a-f-]{36})$/i.exec(actor);
  if (!m) throw new ImageRfqError('forbidden', 'Only a person can confirm what was read from an image.');
  const r = (await tx.query(`SELECT image_read_fields, image_confirmed_at FROM rfq WHERE id = $1 FOR UPDATE`, [rfqId])).rows[0];
  if (!r) throw new ImageRfqError('not_found', 'That RFQ could not be found.');
  const stored = (r.image_read_fields ?? {}) as Record<string, StoredImageField>;
  const names = IMAGE_FIELDS.filter((n) => stored[n]);
  if (!names.length) throw new ImageRfqError('nothing_to_confirm', 'Nothing on this RFQ was read from an image.');
  if (r.image_confirmed_at) throw new ImageRfqError('already_confirmed', 'The fields read from the image were already confirmed.');
  const edited = [...new Set(o.edited ?? [])].filter((n): n is ImageField => isField(n) && !!stored[n]);
  const cur = await currentImageValues(tx, rfqId);
  const readValue = Object.fromEntries(names.map((n) => [n, stored[n]!.value ?? null]));
  const readEvidence = Object.fromEntries(names.map((n) => [n, stored[n]!.evidence]));
  for (const n of edited) stored[n] = { ...stored[n]!, by: 'person', value: cur[n] ?? stored[n]!.value };
  await tx.query(`UPDATE rfq SET image_read_fields = $2::jsonb, image_confirmed_by = $3, image_confirmed_at = now(), updated_at = now() WHERE id = $1`, [rfqId, JSON.stringify(stored), m[1]]);
  const corrected = edited.length > 0;
  await addTimeline(tx, { rfqId, actor, kind: 'rfq.image_confirmed', data: { fields: names, corrected, edited } });
  await audit(tx, { actor, action: 'rfq.image_confirmed', entity: 'rfq', entityId: rfqId, data: { fields: names, corrected, edited } });
  // review log R18 / R19: one row per field the image gave; system = the value read, person = the value confirmed; agreed false for a field the person edited
  const customerId = ((await tx.query(`SELECT customer_id FROM rfq WHERE id = $1`, [rfqId])).rows[0]?.customer_id as string | null | undefined) ?? null;
  // the learning (words only, never a figure): where the words came from is the customer when there is one, else the sender
  const scope = customerId ? { type: 'customer' as const, ref: customerId } : await senderScope(tx, rfqId, 'customer');
  for (const n of names) {
    const read = readValue[n], given = cur[n];
    const learn = scope && IMAGE_LEARN_FIELDS.has(n) && typeof read === 'string' && typeof given === 'string' && read.trim() ? { phrase: read, value: given, scope, target: `image.${n}` } : undefined;
    await recordReview(tx, { kind: IMAGE_FIGURE_FIELDS.has(n) ? 'image_figures' : 'image_words', actor, field: n, rfqId, ctx: customerId ? { type: 'customer', id: customerId } : null, systemAnswer: readValue[n], personAnswer: cur[n] ?? null, agreed: !edited.includes(n), evidence: readEvidence[n], ...(learn ? { learn } : {}) });
  }
  return { corrected, fields: names };
}
/** The image fields that are counts, weights, volumes or dates (review kind image_figures); the rest are words. */
const IMAGE_FIGURE_FIELDS: ReadonlySet<string> = new Set(['container_count', 'trucks', 'pallets', 'weight_kg', 'volume_cbm', 'ready_date', 'needed_by']);
/**
 * The image WORDS that may be learned (decision 46: words only, never figures): the goods and the container type. Not the Incoterm (it decides what a price covers), not the parties (a wrong name is a wrong
 * screening), not a place (a lane's place is learned through the place confirmation), not the mode, the customer's name or the reference.
 */
export const IMAGE_LEARN_FIELDS: ReadonlySet<string> = new Set(['goods', 'container_type']);

/** The consignee, shipper and notify party an image named (name only, source 'mail', read by 'image'). Screening them is done with the RFQ by packages/sanctions, as for any party. */
export async function storeImageParties(tx: Tx, rfqId: string, parties: Array<{ role: 'consignee' | 'shipper' | 'notify'; name: string }>, actor: string): Promise<number> {
  let n = 0;
  for (const p of parties) {
    const r = await tx.query(
      `INSERT INTO rfq_party (tenant_id, rfq_id, role, name, source, read_by, created_by) VALUES (app_current_tenant(), $1, $2, $3, 'mail', 'image', $4) ON CONFLICT (rfq_id, role) DO NOTHING`,
      [rfqId, p.role, p.name.slice(0, 200), actor]);
    n += r.rowCount ?? 0;
  }
  return n;
}

/** A mail whose body says nothing beyond "see attached" (or nothing at all): the request is in the attachment. */
export function saysOnlySeeAttached(text: string): boolean {
  const t = (text ?? '').replace(/\s+/g, ' ').trim();
  if (!t) return true;
  if (t.length > 240) return false;
  const bare = t.replace(/\b(?:hi|hello|dear|good\s+(?:morning|afternoon|evening)|regards|best|thanks|thank\s+you|kind|sir|madam|team|sent\s+from\s+my\s+\w+)\b/gi, ' ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  if (!bare) return true;
  return bare.split(' ').length <= 12 && /attach|enclos|see\s+(?:the\s+)?(?:file|image|photo|picture|scan|pdf)|\b(?:file|image|photo|picture|scan|pdf)\b|مرفق|المرفق|الصورة|صورة/i.test(t);
}
