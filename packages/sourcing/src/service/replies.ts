import { createHash, randomUUID } from 'node:crypto';
import { isCurrencyCode, withChargeType, type Tx } from '@spot/db';
import { addTimeline, audit, canonicalCurrency, DEFAULT_VOLUMETRIC_DIVISOR, footerOwner, loadPortResolver, movePassedOn, recordReview, stampFooter, type JsonReader, assertNoPlaceholder, assertNoPlaceholderIn } from '@spot/kernel';
import { resolvePlace } from '@spot/intake';
import { markAssumedCurrency } from '../quote/assumed.ts';
import type { Coverage, ObjectStorePort, ReadImages, PartnerReplyRead, QuoteCharge, QuoteReaderContext, QuoteUnit, ReadPartnerReply, ScannerPort, TotalFor } from '../contracts.ts';
import { alertAssignee, companyInfo, loadRfqContext, loadRfqLanes, type RfqContext } from './context.ts';
import { assertNoCustomer } from './customer-guard.ts';
import { clip, SOURCING_ACTOR, SourcingError } from './errors.ts';
import { learnFromReply, rfqNeeds } from './capability.ts';
import { declineReasonOf, withdrawPartnerQuotes } from './outcome-codes.ts';
import { partnerFollowupMessage, toRequestInput, type FollowupAsk } from './request-text.ts';

/**
 * What partners answered: the mail (its text capped at 20,000 characters, its files kept after a malware scan), what was read from it, and what a person entered
 * or corrected. A reply is never silently dropped: a file that is refused is recorded with why; a mail that could not be read is an alert for a person.
 */
/** The hash a partner reply stores for its mail (`partner_reply.mail_hash`): sha256 of the Message-ID without its angle brackets, lower case. Anything that compares a Message-ID with it uses THIS function. */
export const mailHashOf = (messageId: string): string => sha256(messageId.trim().replace(/^<|>$/g, '').toLowerCase());

export const REPLY_BODY_CAP = 20_000;
export const MAX_FILES = 10;
export const MAX_FILE_BYTES_TOTAL = 20 * 1024 * 1024;
const ALLOWED_EXT = new Set(['pdf', 'png', 'jpg', 'jpeg', 'gif', 'webp', 'tif', 'tiff', 'bmp', 'heic', 'xls', 'xlsx', 'csv', 'doc', 'docx', 'txt', 'eml']);
const BAD_MIME = /x-msdownload|x-dosexec|x-executable|x-sh\b|x-bat|javascript|ecmascript|text\/html|image\/svg|x-msi|java-archive/i;
const TEXT_EXT = new Set(['txt', 'csv', 'eml']);
/** The files an image reader is offered (it refuses the types it cannot read, with a reason, per file). */
const IMAGE_EXT = new Set(['pdf', 'png', 'jpg', 'jpeg', 'gif', 'webp', 'tif', 'tiff', 'bmp', 'heic']);
const UNITS: readonly QuoteUnit[] = ['per_container', 'per_cbm', 'per_kg', 'per_truck', 'per_pallet', 'lump_sum'];
const PLACE_KINDS = ['port', 'airport', 'door'];

export interface ReplyAttachment { filename: string; mime: string; bytes: Uint8Array }
export interface ReplyInput { rfqId: string; partnerId: string; from: string | null; subject: string; body: string; messageId: string | null; receivedAt: Date; attachments: ReplyAttachment[]; /** A person pasting a reply on a two-lane RFQ may say which lane(s) it prices; otherwise the quote waits for that. */ laneIds?: string[] | null }
export interface ReplyDeps { readReply: ReadPartnerReply; store: ObjectStorePort; scanner: ScannerPort; totalFor: TotalFor; reader: JsonReader | null; now?: Date; /** Reads page images (scanned PDFs, photos) when the text gave no quote: @spot/vision's makeReadImages. Absent = images are kept but not read. */ readImages?: ReadImages }
/** The reason shown for a file that passed its checks but could not be written because file storage was down. */
export const FILE_NOT_STORED = 'File storage was not available, so this file was not kept. It is still in the partner’s mail.';
export interface StoredFile { id: string | null; filename: string; status: 'stored' | 'refused_malware' | 'refused_limit' | 'refused_type' | 'not_stored'; reason: string | null; readStatus?: 'read' | 'not_read' | 'text' | null; readNote?: string | null }
export interface ReplyResult { replyId: string; duplicate: boolean; outcome: ReplyOutcome; quoteId: string | null; /** A price was read but the request listed both lanes: a person must say which lane(s) it covers before it is compared. */ needsLane: boolean; truncated: boolean; files: StoredFile[]; notes: string[]; /** What happened to the page images: read (an image-read quote or options), unreadable, capped, or not tried (the text already gave a quote, or none attached). */ imageRead?: 'read' | 'unreadable' | 'capped' | 'skipped' | 'none' }
export type ReplyOutcome = 'quote' | 'options' | 'declined' | 'question' | 'nothing';

const sha256 = (b: Uint8Array | string) => createHash('sha256').update(b).digest('hex');
const ext = (name: string) => (/\.([A-Za-z0-9]{1,8})$/.exec(name)?.[1] ?? '').toLowerCase();
const safeName = (n: string) => clip(Array.from(n.replace(/^.*[\\/]/, '')).filter((c) => c.charCodeAt(0) > 31 && c.charCodeAt(0) !== 127).join('').trim() || 'file', 200);
/** JSON with the keys in order, so two objects that say the same thing compare equal (Postgres keeps jsonb keys in its own order). */
const canon = (v: unknown): string => JSON.stringify(v, (_k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b))) : x));
const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const isDate = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;

// ───────────────────────── the quote: validated, whoever it comes from ─────────────────────────

export interface QuoteFields {
  currency: string; unit_amount: number; unit: QuoteUnit; unit_said?: string | null; transit_days?: number | null; etd?: string | null; valid_until?: string | null;
  carrier?: string | null; notes?: string | null; routing?: 'direct' | 'via_hub' | null; via_port?: string | null; coverage?: Coverage | null;
  charges?: QuoteCharge[]; charge_notes?: string[]; warnings?: string[]; confidence?: 'certain' | 'likely' | 'unsure';
  /** The sentence of the mail each value was read from (keys: price, currency, unit, total, transit, etd, validity, carrier, routing, via, coverage, warnings, working). A person's entry has none. */
  evidence?: Record<string, string>;
  /** What the typed price covers (a person's entry): which of origin / freight / destination it includes. Absent on entry: freight only. null on a quote read from a mail. */
  covers?: Covers | null;
  /** Charge lines a person typed by section (origin, freight, destination, other). They are kept apart from the lines read from a mail (`hand: true`). */
  hand_charges?: HandCharge[];
}
export interface Covers { origin: boolean; freight: boolean; destination: boolean }
/** A charge line a person typed. Stored as a ChargeLine with `hand: true`; `basis` says what the amount is multiplied by (per container, per cbm ...). */
export interface HandCharge { section: 'origin' | 'freight' | 'destination' | 'other'; label: string; amount: number; currency: string; basis: string }
const SECTIONS = ['origin', 'freight', 'destination', 'other'] as const;
const BASES = ['per_cbm', 'per_container', 'per_bl', 'per_shipment', 'flat', 'per_kg', 'per_truck', 'per_pallet', 'per_awb'] as const;
interface CleanQuote { currency: string; unit_amount: number; unit: QuoteUnit; unit_said: string | null; transit_days: number | null; etd: string | null; valid_until: string | null; carrier: string | null; notes: string | null; routing: 'direct' | 'via_hub' | null; via_port: string | null; coverage: Coverage | null; charges: QuoteCharge[]; charge_notes: string[]; warnings: string[]; confidence: 'certain' | 'likely' | 'unsure'; covers: Covers | null; evidence: Record<string, string> }

const str = (v: unknown, n: number): string | null => (typeof v === 'string' && v.trim() ? clip(v.trim(), n) : null);

function cleanCoverage(c: unknown): Coverage | null {
  if (!c || typeof c !== 'object') return null;
  const o = c as Record<string, unknown>;
  const place = (v: unknown) => (typeof v === 'string' && PLACE_KINDS.includes(v) ? (v as 'port' | 'airport' | 'door') : null);
  const cov: Coverage = { from: place(o.from), to: place(o.to), covers_to: str(o.covers_to, 120), text: str(o.text, 300), limited: o.limited === true ? true : undefined };
  // the place proposal C supplied keeps its mark (it can never be read as the lane's own end); a person's coverage never carries it (the API takes only from, to, covers_to, text)
  if (o.covers_to_from === 'limit_words' && cov.covers_to) cov.covers_to_from = 'limit_words';
  return cov.from || cov.to || cov.covers_to || cov.text || cov.limited ? cov : null;
}

/** The evidence of a quote, checked: at most 30 keys, each a short name with a text of at most 600 characters. */
/** The sentences an image reading came from, as one text: decision 64's assumed mark is decided on what the reading itself quotes (an image has no mail text). */
function readEvidenceText(r: PartnerReplyRead): string {
  if (!r) return '';
  if (r.kind === 'quote') return Object.values(r.evidence ?? {}).join('\n');
  if (r.kind === 'options') return [...r.options.map((o) => o.evidence ?? ''), ...Object.values(r.evidence ?? {})].join('\n');
  return '';
}

export function cleanEvidence(e: unknown): Record<string, string> {
  if (!e || typeof e !== 'object' || Array.isArray(e)) return {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(e as Record<string, unknown>).slice(0, 30)) if (/^[a-z_]{1,24}$/.test(k) && typeof v === 'string' && v.trim()) out[k] = clip(v.trim(), 600);
  return out;
}

/** The boxes a person ticked. A missing box is not ticked. null when nothing was said (a quote read from a mail). */
export function cleanCovers(c: unknown): Covers | null {
  if (!c || typeof c !== 'object') return null;
  const o = c as Record<string, unknown>;
  return { origin: o.origin === true, freight: o.freight === true, destination: o.destination === true };
}

/** A person's charge lines, checked strictly (a line that is wrong is refused, not dropped), stored as charge lines marked `hand`. At most 40. */
export function cleanHandCharges(lines: unknown): QuoteCharge[] {
  if (lines == null) return [];
  if (!Array.isArray(lines)) throw new SourcingError('invalid', 'The charge lines must be a list.');
  if (lines.length > 40) throw new SourcingError('invalid', 'At most 40 charge lines can be added.');
  return lines.map((l, i) => {
    const n = i + 1;
    const o = (l && typeof l === 'object' ? l : {}) as Record<string, unknown>;
    const label = str(o.label, 120);
    if (!label) throw new SourcingError('invalid', `Charge line ${n}: give it a name.`);
    if (!SECTIONS.includes(o.section as never)) throw new SourcingError('invalid', `Charge line ${n}: choose origin, freight, destination or other.`);
    const currency = canonicalCurrency(typeof o.currency === 'string' ? o.currency : '');   // an unambiguous name (RMB, euro) is its code; '$' is USD and dirham AED (decision 64)
    if (!/^[A-Z]{3}$/.test(currency)) throw new SourcingError('invalid', `Charge line ${n}: the currency must be a three-letter code, for example USD.`);
    if (typeof o.amount !== 'number' || !Number.isFinite(o.amount) || o.amount <= 0 || o.amount > 1e9) throw new SourcingError('invalid', `Charge line ${n}: the amount must be a number above zero.`);
    const basis = typeof o.basis === 'string' && BASES.includes(o.basis as never) ? o.basis : 'flat';
    return withChargeType({ section: o.section as HandCharge['section'], label, currency, amount: o.amount, basis, hand: true } as QuoteCharge & { hand: true });
  });
}

/** Checks a quote. `lenient` (a quote READ from a mail): a date or transit time that cannot be used becomes "not stated" with a warning; a person's entry is refused instead. */
export function cleanQuote(q: QuoteFields, lenient: boolean): CleanQuote {
  const warnings = [...(q.warnings ?? [])];
  const bad = (m: string): never => { throw new SourcingError('invalid', m); };
  const currency = canonicalCurrency(typeof q.currency === 'string' ? q.currency : '');   // RMB, CNH, euro, £ ... are read as their one code; a bare '$' is USD and a bare dirham AED (decision 64); 'dollar' and the other ambiguous words are not (they stay as written and fail below)
  if (!/^[A-Z]{3}$/.test(currency)) bad('The currency must be a three-letter code, for example USD.');
  if (!isCurrencyCode(currency)) bad(`${currency} is not a currency code Spot knows, so the currency is not stated: a person sets it.`);
  if (typeof q.unit_amount !== 'number' || !Number.isFinite(q.unit_amount) || q.unit_amount <= 0) bad('The amount must be a number above zero.');
  if (!UNITS.includes(q.unit)) bad(`The unit must be one of: ${UNITS.join(', ')}.`);
  const date = (v: unknown, what: string): string | null => {
    if (v == null || v === '') return null;
    if (isDate(v)) return v;
    if (!lenient) bad(`${what} must be a date written YYYY-MM-DD.`);
    warnings.push(`${what} could not be read as a date and was left out.`);
    return null;
  };
  let transit: number | null = null;
  if (q.transit_days != null) {
    if (Number.isInteger(q.transit_days) && q.transit_days > 0 && q.transit_days <= 365) transit = q.transit_days;
    else if (!lenient) bad('The transit time must be a whole number of days, between 1 and 365.');
    else warnings.push('The transit time could not be used and was left out.');
  }
  const etd = date(q.etd, 'The departure date'), validUntil = date(q.valid_until, 'The validity date');
  const routing = q.routing === 'direct' || q.routing === 'via_hub' ? q.routing : null;
  if (q.routing != null && !routing && !lenient) bad('The routing must be direct or via_hub.');
  const charges = (Array.isArray(q.charges) ? q.charges : []).filter((c) => c && typeof c.label === 'string' && Number.isFinite(c.amount)).slice(0, 60).map(withChargeType);
  const covers = cleanCovers(q.covers);
  if (!lenient && covers && !covers.origin && !covers.freight && !covers.destination) bad('Tick at least one thing the price covers: origin, freight or destination.');
  return {
    currency, unit_amount: q.unit_amount, unit: q.unit, unit_said: str(q.unit_said, 120), transit_days: transit, etd, valid_until: validUntil,
    carrier: str(q.carrier, 120), notes: str(q.notes, 2000), routing, via_port: str(q.via_port, 80), coverage: cleanCoverage(q.coverage), charges,
    charge_notes: (Array.isArray(q.charge_notes) ? q.charge_notes : []).filter((x) => typeof x === 'string').slice(0, 30).map((x) => clip(x, 300)),
    warnings: warnings.slice(0, 30).map((x) => clip(String(x), 300)), confidence: q.confidence === 'certain' || q.confidence === 'unsure' ? q.confidence : 'likely', covers, evidence: cleanEvidence(q.evidence),
  };
}

function totalOf(totalFor: TotalFor, c: Pick<CleanQuote, 'unit' | 'unit_amount'> & { unit_said?: string | null }, ctx: RfqContext): number | null {
  let t: number | null = null;
  try { t = totalFor(c.unit, c.unit_amount, { mode: ctx.lane.mode, equipment: ctx.lane.equipment }, { weightKg: ctx.weightKg, volumeCbm: ctx.volumeCbm }, c.unit_said ?? null); } catch { t = null; }
  return t != null && Number.isFinite(t) && t > 0 ? round2(t) : null;
}

/** Inserts the quote and supersedes the same partner's earlier received quotes for the lane. Returns the new id. */
async function insertQuote(tx: Tx, o: { ctx: RfqContext; partnerId: string; replyId: string | null; q: CleanQuote; total: number | null; source: 'read' | 'hand'; readBy: string | null; enteredBy: string | null; receivedAt: Date; lanes: LaneAssignment; image?: { files: Array<{ id: string | null; filename: string }> } | null }): Promise<string> {
  const { q } = o;
  // name shield (decision 28): the read quote (carrier, notes, charges, warnings, the evidence sentences) holds no placeholder
  assertNoPlaceholderIn('a partner quote', { carrier: q.carrier, notes: q.notes, charges: q.charges, chargeNotes: q.charge_notes, warnings: q.warnings, evidence: q.evidence, via: q.via_port });
  const laneIds = o.lanes.laneIds;   // null while a person still has to say which lane(s) the price covers
  const id = (await tx.query(
    `INSERT INTO partner_quote (tenant_id, rfq_id, lane_id, partner_id, reply_id, currency, unit_amount, unit, unit_said, total_amount, transit_days, etd, valid_until, carrier, notes,
        routing, via_port, coverage, charges, charge_notes, warnings, source, confidence, read_by, entered_by, received_at, covers, evidence, lane_ids, needs_lane, read_from_image, image_files)
     VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24, $25, $26, $27, $28, $29, $30, $31) RETURNING id`,
    [o.ctx.id, laneIds && laneIds.length === 1 ? laneIds[0] : null, o.partnerId, o.replyId, q.currency, q.unit_amount, q.unit, q.unit_said, o.total, q.transit_days, q.etd, q.valid_until, q.carrier, q.notes, q.routing, q.via_port,
      q.coverage ? JSON.stringify(q.coverage) : null, JSON.stringify(q.charges), JSON.stringify(q.charge_notes), JSON.stringify(q.warnings), o.source, q.confidence, o.readBy, o.enteredBy, o.receivedAt, q.covers ? JSON.stringify(q.covers) : null, JSON.stringify(q.evidence), laneIds, !laneIds, !!o.image, JSON.stringify(o.image?.files ?? [])])).rows[0].id as string;
  // the same partner's earlier received quote for the same lane(s) is replaced (a quote still waiting for its lane replaces an earlier one waiting too)
  await tx.query(`UPDATE partner_quote SET status = 'superseded' WHERE rfq_id = $1 AND partner_id = $2 AND lane_ids IS NOT DISTINCT FROM $3::uuid[] AND needs_lane = $5 AND status = 'received' AND id <> $4`, [o.ctx.id, o.partnerId, laneIds, id, !laneIds]);
  return id;
}

// ───────────────────────── which lane(s) a quote prices ─────────────────────────

/** The lanes a quote prices: ids in lane order, or null while a person has to say (a quote read from a reply to a request that listed both lanes). */
export interface LaneAssignment { laneIds: string[] | null }

async function rfqLaneIdsOf(tx: Tx, rfqId: string): Promise<string[]> {
  return (await tx.query(`SELECT id FROM rfq_lane WHERE rfq_id = $1 ORDER BY seq`, [rfqId])).rows.map((r) => r.id as string);
}

/** Checks the lanes a person names (each must be a lane of this RFQ; a lane once) and puts them in lane order. */
function cleanLaneIds(rfqLanes: string[], laneIds: unknown): string[] {
  if (!Array.isArray(laneIds) || !laneIds.length) throw new SourcingError('invalid', 'Say which lane or lanes this price covers.');
  const set = new Set(laneIds.map(String));
  if ([...set].some((id) => !rfqLanes.includes(id))) throw new SourcingError('invalid', 'That lane is not a lane of this RFQ.');
  return rfqLanes.filter((id) => set.has(id));
}

/**
 * Who says which lane a quote is for. A ONE-lane RFQ: its only lane (nobody is asked). A two-lane RFQ: the lane of a request that asked about ONE lane; a request that listed both
 * lanes (or a reply with no request) leaves it to a person: null.
 */
function assignedFromRequest(rfqLanes: string[], req: { lane_id: string | null; lane_ids: string[] | null } | null): LaneAssignment {
  if (rfqLanes.length <= 1) return { laneIds: rfqLanes };
  const asked = req ? (req.lane_ids ?? (req.lane_id ? [req.lane_id] : [])).filter((id) => rfqLanes.includes(id)) : [];
  return asked.length === 1 ? { laneIds: asked } : { laneIds: null };
}

// ───────────────────────── recording a reply ─────────────────────────

async function requestFor(tx: Tx, rfqId: string, partnerId: string): Promise<{ id: string; lane_id: string | null; lane_ids: string[] | null } | null> {
  return ((await tx.query(
    `SELECT id, lane_id, lane_ids FROM rfq_message WHERE rfq_id = $1 AND partner_id = $2 AND kind = 'partner_request' AND status <> 'cancelled' ORDER BY (status = 'sent') DESC, created_at DESC LIMIT 1`, [rfqId, partnerId])).rows[0] as { id: string; lane_id: string | null; lane_ids: string[] | null } | undefined) ?? null;
}

interface Applied { outcome: ReplyOutcome; quoteId: string | null; note: string | null; readBy: string | null; notes: string[]; needsLane: boolean }

/** Turns what the reader found into rows: one quote; or options for a person to pick; or a decline; or nothing. */
async function applyRead(tx: Tx, o: { ctx: RfqContext; partnerId: string; replyId: string; read: PartnerReplyRead; totalFor: TotalFor; receivedAt: Date; readNotes?: string[]; lanes: LaneAssignment; imageFiles?: Array<{ id: string | null; filename: string }> }): Promise<Applied> {
  const { read } = o;
  const notes: string[] = [];
  if (read?.kind === 'quote') {
    try {
      const q = cleanQuote({ ...read, charges: read.charges, warnings: read.warnings }, true);
      const worked = typeof read.worked_total === 'number' && Number.isFinite(read.worked_total) && read.worked_total > 0 ? round2(read.worked_total) : null;
      const quoteId = await insertQuote(tx, { ctx: o.ctx, partnerId: o.partnerId, replyId: o.replyId, q, total: worked ?? totalOf(o.totalFor, q, o.ctx), source: 'read', readBy: read.read_by, enteredBy: null, receivedAt: o.receivedAt, lanes: o.lanes, image: read.readFromImage ? { files: o.imageFiles ?? [] } : null });
      return { outcome: 'quote', quoteId, note: null, readBy: read.read_by, notes, needsLane: !o.lanes.laneIds };
    } catch (e) {
      if (!(e instanceof SourcingError)) throw e;
      notes.push(`The quote that was read could not be used: ${e.message}`);
      return { outcome: 'nothing', quoteId: null, note: clip(notes[0]!, 500), readBy: read.read_by, notes, needsLane: false };
    }
  }
  if (read?.kind === 'options') return { outcome: 'options', quoteId: null, note: JSON.stringify({ options: read.options, why: read.why ?? null, reason: read.reason ?? null, ...(read.evidence ? { evidence: read.evidence } : {}), ...(read.readFromImage ? { readFromImage: true, imageFiles: o.imageFiles ?? [] } : {}) }), readBy: read.read_by, notes, needsLane: false };
  if (read?.kind === 'declined') return { outcome: 'declined', quoteId: null, note: read.reason ? clip(read.reason, 500) : null, readBy: read.read_by, notes, needsLane: false };
  // nothing read: what the checks dropped (a figure whose sentence is not in the mail, ...) is kept as the note, for the person who reads the mail
  const why = (o.readNotes ?? []).join(' ').trim();
  return { outcome: 'nothing', quoteId: null, note: why ? clip(why, 500) : null, readBy: null, notes, needsLane: false };
}

async function textOfStored(files: Array<{ filename: string; bytes: Uint8Array }>): Promise<string | undefined> {
  const parts: string[] = [];
  for (const f of files) if (TEXT_EXT.has(ext(f.filename)) && f.bytes.length <= 200_000) parts.push(clip(Buffer.from(f.bytes).toString('utf8'), 10_000));
  return parts.length ? clip(parts.join('\n\n'), REPLY_BODY_CAP) : undefined;
}

/** The company's volumetric divisor (cm3 per kg) for air freight: its setting, or the kernel default (DEFAULT_VOLUMETRIC_DIVISOR) while the column is not there yet. Never throws, never aborts the transaction. */
export async function volumetricDivisorOf(tx: Tx): Promise<number> {
  try {
    const has = (await tx.query(`SELECT 1 FROM information_schema.columns WHERE table_name = 'company_setting' AND column_name = 'volumetric_divisor'`)).rowCount;
    if (!has) return DEFAULT_VOLUMETRIC_DIVISOR;
    const n = Number((await tx.query(`SELECT volumetric_divisor FROM company_setting LIMIT 1`)).rows[0]?.volumetric_divisor);
    return Number.isFinite(n) && n > 0 ? n : DEFAULT_VOLUMETRIC_DIVISOR;
  } catch { return DEFAULT_VOLUMETRIC_DIVISOR; }
}

/** `places`: the asked lane's places, given only when the reply is about that one lane (as for the images); the reader then checks where a limited rate ends against them (withLimitPlace). */
async function readSafely(deps: ReplyDeps, mail: { subject: string; body: string; attachments?: string }, ctx: RfqContext, today: Date, volumetricDivisor: number, places?: QuoteReaderContext['places']): Promise<{ read: PartnerReplyRead; notes: string[] }> {
  try {
    const r = await deps.readReply(mail, { reader: deps.reader, today, lane: { mode: ctx.lane.mode, equipment: ctx.lane.equipment }, incoterm: ctx.incoterm, cargo: { weightKg: ctx.weightKg, volumeCbm: ctx.volumeCbm }, volumetricDivisor, ...(places ? { places } : {}) });
    return { read: r.read, notes: r.notes ?? [] };
  } catch {
    return { read: null, notes: ['The reply could not be read automatically.'] };
  }
}

/** The asked lane's origin and destination, for picking its row of a sheet that prices several. */
async function placesOf(tx: Tx, ctx: RfqContext): Promise<NonNullable<QuoteReaderContext['places']>> {
  const resolver = await loadPortResolver(tx);
  const codeOf = (written: string) => { const r = resolvePlace(resolver, written, ctx.lane.mode); return r.status === 'known' ? r.code : null; };
  const place = (locode: string | null, ...names: Array<string | null>) => ({ locode, names: names.filter((n): n is string => !!n) });
  return { origin: place(ctx.lane.originLocode, ctx.lane.originText, ctx.facts.origin_name), destination: place(ctx.lane.destLocode, ctx.lane.destText, ctx.facts.dest_name), codeOf };
}

/** Stops chasing this partner and withdraws an unsent reminder: they answered. */
async function markReplied(tx: Tx, rfqId: string, partnerId: string, requestId: string | null, now: Date): Promise<void> {
  if (requestId) await tx.query(`UPDATE rfq_message SET chase_stopped_at = coalesce(chase_stopped_at, $2), updated_at = now() WHERE id = $1`, [requestId, now]);
  await tx.query(`UPDATE rfq_message SET status = 'cancelled', updated_at = now() WHERE rfq_id = $1 AND partner_id = $2 AND kind = 'partner_reminder' AND status = 'draft'`, [rfqId, partnerId]);
}

/**
 * AFTER WON (round 2.3). A reply from a partner on a WON RFQ answers the protection document or the booking confirmation we sent it, never a rate request: it is stored (text and files, scanned and kept as every reply) and
 * read by a PERSON. NO MODEL READS IT for prices (decision 32: the model reads only what the product needs; the booking text names the shipper and consignee). Which message it answers is the latest protection or
 * booking message SENT to that partner; null when the RFQ is not won or none was sent (then the reply is an ordinary one).
 */
async function bookingPathOf(tx: Tx, rfqId: string, partnerId: string): Promise<{ purpose: 'protection' | 'booking'; requestId: string } | null> {
  const won = (await tx.query(`SELECT 1 FROM rfq WHERE id = $1 AND status = 'won'`, [rfqId])).rowCount;
  if (!won) return null;
  const m = (await tx.query(`SELECT id, kind FROM rfq_message WHERE rfq_id = $1 AND partner_id = $2 AND kind IN ('partner_protection', 'partner_booking') AND status = 'sent' ORDER BY sent_at DESC NULLS LAST, created_at DESC LIMIT 1`, [rfqId, partnerId])).rows[0];
  return m ? { purpose: m.kind === 'partner_booking' ? 'booking' : 'protection', requestId: m.id } : null;
}

async function recordReply(tx: Tx, actor: string, source: 'mail' | 'pasted', input: ReplyInput, deps: ReplyDeps): Promise<ReplyResult> {
  const now = deps.now ?? new Date();
  const partner = (await tx.query(`SELECT id, name FROM freight_partner WHERE id = $1`, [input.partnerId])).rows[0];
  if (!partner) throw new SourcingError('not_found', 'That partner could not be found.');
  const booking = await bookingPathOf(tx, input.rfqId, input.partnerId);
  const req = booking ? { id: booking.requestId, lane_id: null, lane_ids: null } : await requestFor(tx, input.rfqId, input.partnerId);
  const ctx = await loadRfqContext(tx, input.rfqId, req?.lane_id ?? null);
  const rfqLanes = await rfqLaneIdsOf(tx, input.rfqId);
  if (input.laneIds?.length) cleanLaneIds(rfqLanes, input.laneIds);   // a lane named must be of this RFQ, one lane or two (never ignored)
  const lanes = input.laneIds?.length && rfqLanes.length > 1 ? { laneIds: cleanLaneIds(rfqLanes, input.laneIds) } : assignedFromRequest(rfqLanes, req);
  const hash = source === 'pasted' ? sha256(`paste:${input.body.trim()}`) : input.messageId ? mailHashOf(input.messageId) : null;
  if (hash) {
    const dup = (await tx.query(`SELECT id, outcome, truncated FROM partner_reply WHERE rfq_id = $1 AND partner_id = $2 AND mail_hash = $3`, [input.rfqId, input.partnerId, hash])).rows[0];
    if (dup) return { replyId: dup.id, duplicate: true, outcome: dup.outcome, quoteId: null, needsLane: false, truncated: dup.truncated, files: [], notes: ['This reply was already recorded.'] };
  }
  const body = clip(input.body, REPLY_BODY_CAP);
  const truncated = Array.from(input.body.split('\u0000').join('')).length > REPLY_BODY_CAP;
  const replyId = (await tx.query(
    `INSERT INTO partner_reply (tenant_id, rfq_id, partner_id, request_id, source, mail_hash, from_addr, subject, body, truncated, received_at, purpose)
     VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id`,
    [input.rfqId, input.partnerId, req?.id ?? null, source, hash, input.from ? clip(input.from.trim().toLowerCase(), 320) : null, clip(input.subject, 300), body, truncated, input.receivedAt, booking?.purpose ?? 'quote'])).rows[0].id as string;

  // files: type, then limits, then the malware scan; every file leaves a row, stored or refused with its reason
  const tenantId = (await tx.query(`SELECT app_current_tenant() AS t`)).rows[0].t as string;
  const files: StoredFile[] = [];
  const kept: Array<{ filename: string; bytes: Uint8Array; id: string; mime: string }> = [];
  let storedCount = 0, storedBytes = 0;
  // the rows are written after the reading (a file's read status is known only then; the table is insert-only)
  const pendingRows: Array<{ a: ReplyAttachment; fileId: string; name: string; status: StoredFile['status']; key: string | null; scan: string | null }> = [];
  const record = async (a: ReplyAttachment, fileId: string, name: string, status: StoredFile['status'], reason: string | null, key: string | null, scan: string | null) => {
    pendingRows.push({ a, fileId, name, status, key, scan });
    files.push({ id: fileId, filename: name, status, reason });
  };
  for (const a of input.attachments) {
    const name = safeName(a.filename), fileId = randomUUID();
    const e = ext(name);
    if (!ALLOWED_EXT.has(e) || BAD_MIME.test(a.mime ?? '')) { await record(a, fileId, name, 'refused_type', `A ${e ? `.${e}` : 'file without a type'} file is not accepted (PDF, images, Excel, CSV, Word, text and .eml are).`, null, null); continue; }
    if (storedCount >= MAX_FILES) { await record(a, fileId, name, 'refused_limit', `Only ${MAX_FILES} files are kept for a reply.`, null, null); continue; }
    if (storedBytes + a.bytes.length > MAX_FILE_BYTES_TOTAL) { await record(a, fileId, name, 'refused_limit', 'The files of one reply may total 20 MB.', null, null); continue; }
    let scan: Awaited<ReturnType<ScannerPort['scan']>> | null = null;
    try { scan = await deps.scanner.scan(a.bytes); } catch { scan = null; }
    if (!scan) { await record(a, fileId, name, 'refused_malware', 'The file could not be scanned, so it was not kept.', null, `${deps.scanner.id}: failed`); continue; }
    if (!scan.clean) { await record(a, fileId, name, 'refused_malware', `The malware scan refused this file${scan.signature ? ` (${scan.signature})` : ''}.`, null, `${deps.scanner.id}: ${scan.signature ?? 'infected'}`); continue; }
    const key = `partner-replies/${tenantId}/${replyId}/${fileId}-${name.replace(/[^A-Za-z0-9._-]+/g, '_')}`;
    // File storage down: the reply is still kept; this file is recorded as not stored, with the reason (FAILURE-BEHAVIOUR.md). It stays in the partner's mail.
    try { await deps.store.put(key, a.bytes, clip(a.mime || 'application/octet-stream', 120)); }
    catch { await record(a, fileId, name, 'not_stored', FILE_NOT_STORED, null, 'storage: unavailable'); continue; }
    await record(a, fileId, name, 'stored', null, key, `${deps.scanner.id}: ${scan.result}`);
    storedCount++; storedBytes += a.bytes.length; kept.push({ filename: name, bytes: a.bytes, id: fileId, mime: a.mime });
  }

  const divisor = await volumetricDivisorOf(tx);
  // the lane's places, only when the reply is about this one lane: a row of a sheet is picked by them, and where a limited rate ends is checked against them (text and images alike)
  const places = !booking && lanes.laneIds?.length === 1 && lanes.laneIds[0] === ctx.lane.id ? await placesOf(tx, ctx) : undefined;
  const first = booking ? { read: null as PartnerReplyRead, notes: [] as string[] } : await readSafely(deps, { subject: input.subject, body, attachments: await textOfStored(kept) }, ctx, now, divisor, places);
  let read = first.read;
  const readNotes = [...first.notes];
  // IMAGES, only when the text gave no reading at all (an image read costs money and is never as sure): a mail whose text already held a quote, options or a decline does not spend one
  const fileRead = new Map<string, { status: 'read' | 'not_read' | 'text' | null; note: string | null }>();
  for (const k of kept) if (TEXT_EXT.has(ext(k.filename))) fileRead.set(k.id, { status: 'text', note: null });
  let imageRead: ReplyResult['imageRead'] = 'none';
  let imageNote: string | null = null;
  let imageFiles: Array<{ id: string | null; filename: string }> = [];
  const candidates = kept.filter((k) => IMAGE_EXT.has(ext(k.filename)));
  if (candidates.length && deps.readImages && !booking) {
    if (read) { imageRead = 'skipped'; readNotes.push('The page images were not read: the text of the mail already gave a reading.'); }
    else {
      let r: Awaited<ReturnType<ReadImages>> | null = null;
      try { r = await deps.readImages(tx, candidates.map((k) => ({ id: k.id, filename: k.filename, mime: k.mime, bytes: k.bytes })), { reader: deps.reader, today: now, lane: { mode: ctx.lane.mode, equipment: ctx.lane.equipment }, incoterm: ctx.incoterm, cargo: { weightKg: ctx.weightKg, volumeCbm: ctx.volumeCbm }, volumetricDivisor: divisor, ...(places ? { places } : {}) }, { now }); } catch { r = null; }
      if (!r) { imageRead = 'unreadable'; imageNote = 'The images could not be read automatically. Enter the price by hand.'; for (const k of candidates) fileRead.set(k.id, { status: 'not_read', note: 'not read: the reading failed' }); }
      else {
        for (const f of r.files) if (f.id && f.status !== 'text') fileRead.set(f.id, { status: f.status, note: f.reason });
        readNotes.push(...r.notes);
        if (r.kind === 'read') { imageRead = 'read'; read = markAssumedCurrency(r.read, readEvidenceText(r.read)); imageFiles = r.files.filter((f) => f.status === 'read').map((f) => ({ id: f.id, filename: f.filename })); }
        else if (r.kind === 'unreadable') { imageRead = 'unreadable'; imageNote = `This file could not be read: ${r.reason}. Enter the price by hand.`; }
        else if (r.kind === 'capped') { imageRead = 'capped'; imageNote = r.message; }
      }
    }
  }
  for (const p of pendingRows) {
    const fr = fileRead.get(p.fileId);
    await tx.query(
      `INSERT INTO partner_reply_file (id, tenant_id, reply_id, filename, mime_type, bytes, sha256, object_key, status, scan, read_status, read_note) VALUES ($1, app_current_tenant(), $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
      [p.fileId, replyId, p.name, clip(p.a.mime || 'application/octet-stream', 120), p.a.bytes.length, sha256(p.a.bytes), p.key, p.status, p.scan, fr?.status ?? null, fr?.note ? clip(fr.note, 500) : null]);
    const sf = files.find((f) => f.id === p.fileId);
    if (sf && fr) { sf.readStatus = fr.status; sf.readNote = fr.note; }
  }
  const applied: Applied = booking ? { outcome: 'nothing', quoteId: null, note: null, readBy: null, notes: [], needsLane: false }
    : await applyRead(tx, { ctx, partnerId: input.partnerId, replyId, read, totalFor: deps.totalFor, receivedAt: input.receivedAt, readNotes, lanes, imageFiles });
  if (imageNote && applied.outcome === 'nothing' && !applied.note) applied.note = clip(imageNote, 500);
  await tx.query(`UPDATE partner_reply SET outcome = $2, read_by = $3, note = $4, decline_reason = $5 WHERE id = $1`, [replyId, applied.outcome, applied.readBy, applied.note, applied.outcome === 'declined' ? declineReasonOf(applied.note) : null]);
  if (applied.outcome === 'declined') await withdrawPartnerQuotes(tx, input.rfqId, input.partnerId, replyId);
  await learnFromReply(tx, input.partnerId, await rfqNeeds(tx, input.rfqId), applied);   // decision 72: a quote means the partner can; a clear refusal in its words means it cannot
  await markReplied(tx, input.rfqId, input.partnerId, req?.id ?? null, now);

  const q = applied.quoteId ? (await tx.query(`SELECT currency, unit_amount, unit, total_amount FROM partner_quote WHERE id = $1`, [applied.quoteId])).rows[0] : null;
  const refused = files.filter((f) => f.status !== 'stored').length;
  await addTimeline(tx, { rfqId: input.rfqId, actor, kind: 'partner.replied', data: { partner: partner.name, partner_id: input.partnerId, reply_id: replyId, outcome: applied.outcome, source, needs_lane: applied.needsLane, files: storedCount, files_refused: refused, truncated, ...(q ? { currency: q.currency, unit_amount: q.unit_amount, unit: q.unit, total_amount: q.total_amount } : {}) } });
  await audit(tx, { actor, action: 'partner.reply_recorded', entity: 'rfq', entityId: input.rfqId, data: { reply_id: replyId, partner_id: input.partnerId, outcome: applied.outcome } });
  if (booking) {
    // the reply to the protection document or the booking confirmation: one quiet alert to the assignee (kind partner_replied: someone is waiting on it), and the RFQ may move to "Passed on by me" (decision 38)
    await alertAssignee(tx, input.rfqId, ctx.assigneeId, 'partner_replied', `${ctx.reference}: ${partner.name} replied to the ${booking.purpose === 'booking' ? 'booking confirmation' : 'protection document'}. Read it on the Booking card.`);
    if (booking.purpose === 'protection') await movePassedOn(tx, input.rfqId, 'partner_reply', now);
    return { replyId, duplicate: false, outcome: applied.outcome, quoteId: null, needsLane: false, truncated, files, notes: [...readNotes], imageRead: 'none' };
  }
  const needsPerson = applied.outcome === 'nothing' || applied.outcome === 'options' || applied.needsLane || imageRead === 'read' || imageRead === 'unreadable' || imageRead === 'capped';   // a figure read from an image always needs a person to check it
  await alertAssignee(tx, input.rfqId, ctx.assigneeId, needsPerson ? 'review_open' : 'partner_replied',
    applied.needsLane ? `${ctx.reference}: ${partner.name} sent a price for a two-lane request: say which lane it covers.` : needsPerson ? `${ctx.reference}: ${imageRead === 'read' ? `${partner.name} sent a price as an image: check the figures against the attachment.` : `the reply from ${partner.name} needs a person to read it.`}` : `${ctx.reference}: ${partner.name} ${applied.outcome === 'declined' ? 'declined' : 'sent a quote'}.`);
  return { replyId, duplicate: false, outcome: applied.outcome, quoteId: applied.quoteId, needsLane: applied.needsLane, truncated, files, notes: [...readNotes, ...applied.notes], imageRead };
}

/** A reply that came by mail from the partner (the mail worker links it to the RFQ and the partner, see partnerForSender). */
export async function recordPartnerReply(tx: Tx, input: ReplyInput, deps: ReplyDeps): Promise<ReplyResult> {
  return recordReply(tx, SOURCING_ACTOR, 'mail', input, deps);
}

/** Said when a reply or a quote is added for a partner that is switched off (409). The partner is switched on first (Partners page), then the reply or quote is added. */
export const PARTNER_SWITCHED_OFF = 'This partner is switched off, so a reply or a quote cannot be added for it. Switch the partner on first.';
/** A pasted reply, a typed quote, a pick, a correction or an image confirmation for a switched-off partner is refused (a mail from it is still kept: it came by itself). A quote with no partner (a rate sheet) is not a partner's. */
export async function assertPartnerOn(tx: Tx, partnerId: string | null): Promise<void> {
  if (!partnerId) return;
  const p = (await tx.query(`SELECT active FROM freight_partner WHERE id = $1`, [partnerId])).rows[0];
  if (p && !p.active) throw new SourcingError('conflict', PARTNER_SWITCHED_OFF);
}

/** A coordinator pastes a reply they got somewhere else. The same reading, source 'pasted'. */
export async function pasteReply(tx: Tx, actor: string, rfqId: string, partnerId: string, text: string, deps: ReplyDeps, opts: { laneIds?: string[] | null } = {}): Promise<ReplyResult> {
  if (!text.trim()) throw new SourcingError('invalid', 'Paste the partner’s reply first.');
  await assertPartnerOn(tx, partnerId);
  return recordReply(tx, actor, 'pasted', { rfqId, partnerId, from: null, subject: '', body: text, messageId: null, receivedAt: deps.now ?? new Date(), attachments: [], laneIds: opts.laneIds ?? null }, deps);
}

/** Reads a stored reply again (a better reader, a corrected lane). A quote a person entered or corrected is never overwritten: that is a conflict. */
export async function rereadReply(tx: Tx, actor: string, replyId: string, deps: ReplyDeps, /** The RFQ whose access was checked. */ rfqId?: string): Promise<{ outcome: ReplyOutcome; quoteId: string | null; notes: string[] }> {
  const rep = (await tx.query(`SELECT id, rfq_id, partner_id, request_id, subject, body, received_at, outcome FROM partner_reply WHERE id = $1 FOR UPDATE`, [replyId])).rows[0];
  if (!rep || (rfqId && rep.rfq_id !== rfqId)) throw new SourcingError('not_found', 'That reply could not be found.');
  const hand = (await tx.query(`SELECT 1 FROM partner_quote WHERE reply_id = $1 AND entered_by IS NOT NULL AND status <> 'superseded'`, [replyId])).rowCount;
  if (hand) throw new SourcingError('conflict', 'A person has entered or corrected the quote for this reply, so it is not read again.');
  const req = rep.request_id ? ((await tx.query(`SELECT id, lane_id, lane_ids FROM rfq_message WHERE id = $1`, [rep.request_id])).rows[0] as { id: string; lane_id: string | null; lane_ids: string[] | null } | undefined) : undefined;
  const ctx = await loadRfqContext(tx, rep.rfq_id, req?.lane_id ?? null);
  const stored = (await tx.query(`SELECT filename, object_key FROM partner_reply_file WHERE reply_id = $1 AND status = 'stored' ORDER BY created_at, id`, [replyId])).rows;
  const kept: Array<{ filename: string; bytes: Uint8Array }> = [];
  for (const f of stored) if (TEXT_EXT.has(ext(f.filename))) { try { kept.push({ filename: f.filename, bytes: await deps.store.get(f.object_key) }); } catch { /* a file that cannot be fetched is not read */ } }
  const now = deps.now ?? new Date();
  const lanes = assignedFromRequest(await rfqLaneIdsOf(tx, rep.rfq_id), req ?? null);
  const places = lanes.laneIds?.length === 1 && lanes.laneIds[0] === ctx.lane.id ? await placesOf(tx, ctx) : undefined;
  const { read, notes } = await readSafely(deps, { subject: rep.subject ?? '', body: rep.body, attachments: await textOfStored(kept) }, ctx, now, await volumetricDivisorOf(tx), places);
  if (!read) {
    // nothing readable this time: what a person or the first reading found stands
    return { outcome: rep.outcome, quoteId: null, notes: [...notes, 'Nothing new could be read; the reply keeps its earlier outcome.'] };
  }
  await tx.query(`UPDATE partner_quote SET status = 'superseded' WHERE reply_id = $1 AND status = 'received' AND $2::boolean`, [replyId, read.kind === 'quote']);
  const applied = await applyRead(tx, { ctx, partnerId: rep.partner_id, replyId, read, totalFor: deps.totalFor, receivedAt: new Date(rep.received_at), readNotes: notes, lanes });
  await tx.query(`UPDATE partner_reply SET outcome = $2, read_by = $3, note = $4, decline_reason = $5 WHERE id = $1`, [replyId, applied.outcome, applied.readBy, applied.note, applied.outcome === 'declined' ? declineReasonOf(applied.note) : null]);
  await learnFromReply(tx, rep.partner_id, await rfqNeeds(tx, rep.rfq_id), applied);
  await addTimeline(tx, { rfqId: rep.rfq_id, actor, kind: 'partner.reply_reread', data: { reply_id: replyId, outcome: applied.outcome, was: rep.outcome } });
  return { outcome: applied.outcome, quoteId: applied.quoteId, notes: [...notes, ...applied.notes] };
}

// ───────────────────────── people entering and fixing quotes ─────────────────────────

/** A person types a quote (a rate given by phone, or one the reader could not read). Source 'hand', entered_by recorded. Supersedes that partner's earlier received quote for the lane. */
export async function enterQuoteByHand(tx: Tx, actor: string, rfqId: string, partnerId: string, q: QuoteFields & { laneId?: string | null; /** The lane(s) the price covers: required on a two-lane RFQ unless the partner's request asked about one lane. Both = a through rate. */ laneIds?: string[] | null; receivedAt?: Date }, opts: { totalFor: TotalFor; replyId?: string | null; now?: Date }): Promise<{ quoteId: string; total: number | null }> {
  const clean = cleanQuote({ ...q, covers: q.covers === undefined ? { origin: false, freight: true, destination: false } : q.covers }, false);
  clean.charges = [...clean.charges, ...cleanHandCharges(q.hand_charges)];
  if (!clean.covers) clean.covers = { origin: false, freight: true, destination: false };
  const partner = (await tx.query(`SELECT name, active FROM freight_partner WHERE id = $1`, [partnerId])).rows[0];
  if (!partner) throw new SourcingError('not_found', 'That partner could not be found.');
  if (!partner.active) throw new SourcingError('conflict', PARTNER_SWITCHED_OFF);
  const replyId = opts.replyId ?? null;
  const rfqLanes = await rfqLaneIdsOf(tx, rfqId);
  if (!rfqLanes.length) throw new SourcingError('not_found', 'That RFQ could not be found.');
  let asked: LaneAssignment = { laneIds: null };
  if (replyId) {
    const rep = (await tx.query(`SELECT rfq_id, partner_id, request_id FROM partner_reply WHERE id = $1`, [replyId])).rows[0];
    if (!rep || rep.rfq_id !== rfqId || rep.partner_id !== partnerId) throw new SourcingError('not_found', 'That reply could not be found for this partner and RFQ.');
    if (rep.request_id) asked = assignedFromRequest(rfqLanes, (await tx.query(`SELECT lane_id, lane_ids FROM rfq_message WHERE id = $1`, [rep.request_id])).rows[0] ?? null);
  } else asked = assignedFromRequest(rfqLanes, await requestFor(tx, rfqId, partnerId));
  // a one-lane RFQ asks nothing; a two-lane RFQ takes the lane(s) the person names, else the lane the partner was asked about
  const named = q.laneIds?.length ? q.laneIds : q.laneId ? [q.laneId] : null;
  if (named) cleanLaneIds(rfqLanes, named);   // a lane named must be of this RFQ, one lane or two (never ignored)
  const lanes: LaneAssignment = rfqLanes.length === 1 ? { laneIds: rfqLanes } : named ? { laneIds: cleanLaneIds(rfqLanes, named) } : asked.laneIds ? asked : (() => { throw new SourcingError('invalid', 'Say which lane or lanes this price covers.'); })();
  const ctx = await loadRfqContext(tx, rfqId, lanes.laneIds![0]);
  const now = opts.now ?? new Date();
  const total = totalOf(opts.totalFor, clean, ctx);
  const quoteId = await insertQuote(tx, { ctx, partnerId, replyId, q: { ...clean, confidence: clean.confidence === 'likely' ? 'certain' : clean.confidence }, total, source: 'hand', readBy: null, enteredBy: actor, receivedAt: q.receivedAt ?? now, lanes });
  if (replyId) await tx.query(`UPDATE partner_reply SET outcome = 'quote', read_by = 'person' WHERE id = $1`, [replyId]);
  await markReplied(tx, rfqId, partnerId, (await requestFor(tx, rfqId, partnerId))?.id ?? null, now);
  await addTimeline(tx, { rfqId, actor, kind: 'quote.entered', data: { partner: partner.name, partner_id: partnerId, quote_id: quoteId, lane_ids: lanes.laneIds, currency: clean.currency, unit_amount: clean.unit_amount, unit: clean.unit, total_amount: total, covers: clean.covers, charge_lines: clean.charges.filter((c) => (c as { hand?: boolean }).hand).length } });
  await audit(tx, { actor, action: 'quote.entered', entity: 'rfq', entityId: rfqId, data: { quote_id: quoteId, partner_id: partnerId } });
  // review log R29: a price typed by a person (price-bearing: logged only; the reader had no answer to compare with)
  await recordReview(tx, { kind: 'quote_by_hand', actor, rfqId, ctx: { type: 'partner', id: partnerId }, systemAnswer: null, personAnswer: { currency: clean.currency, unit_amount: clean.unit_amount, unit: clean.unit } });
  return { quoteId, total };
}

/** The reason a reply was read as options for a person to pick from: the one this file can settle with a click. */
export const AMBIGUOUS_FIGURE = 'ambiguous_figure';
/** The other reasons whose options are each a complete price a person can choose with one click: the two readings disagreed, or the chargeable weight was not known so the break was not picked. */
export const PICKABLE_REASONS: readonly string[] = [AMBIGUOUS_FIGURE, 'disagree', 'needs_chargeable_weight', 'needs_currency'];
/** Said when an option has no currency and the person gave none (the API answers 422). */
export const SET_CURRENCY_FIRST = 'Set the currency first: type its three letters, for example USD.';

/**
 * The person's one-click choice on a reply read as options because ONE price was ambiguous ("USD 3.700 per container": 3.7 or 3,700). Creates the partner's quote from the chosen option
 * (source 'read', confidence 'unsure': a person chose, the reader did not know; entered_by the person), the reply becomes a 'quote', and the timeline says 'quote.picked'.
 * Refused: a reply whose options are anything but the ambiguous figure (409), a second pick (409), an option that is not there (400). `rfqId`, when given, must be the reply's RFQ (404 otherwise).
 */
export async function pickReplyOption(tx: Tx, actor: string, replyId: string, optionIndex: number, deps: { totalFor: TotalFor; rfqId?: string; now?: Date; /** The lane(s) the chosen price covers: required on a two-lane RFQ when the request listed both lanes. */ laneIds?: string[] | null; /** Set by the person, for an option read with no currency. Never defaulted. */ currency?: string | null }): Promise<{ quoteId: string; total: number | null }> {
  const rep = (await tx.query(`SELECT id, rfq_id, partner_id, request_id, outcome, note, read_by, received_at FROM partner_reply WHERE id = $1 FOR UPDATE`, [replyId])).rows[0];
  if (!rep || (deps.rfqId && rep.rfq_id !== deps.rfqId)) throw new SourcingError('not_found', 'That reply could not be found.');
  await assertPartnerOn(tx, rep.partner_id);
  let saved: { options?: Array<{ currency: string; unit_amount: number; unit: QuoteUnit; unit_said?: string; evidence?: string; currency_assumed?: string }>; reason?: string | null; picked?: number; readFromImage?: boolean; imageFiles?: Array<{ id: string | null; filename: string }> } = {};
  try { saved = rep.note ? JSON.parse(rep.note) : {}; } catch { saved = {}; }
  if (saved.picked != null || (rep.outcome === 'quote' && Array.isArray(saved.options))) throw new SourcingError('conflict', 'An option of this reply was already chosen.');
  if (rep.outcome !== 'options' || !Array.isArray(saved.options)) throw new SourcingError('conflict', 'This reply has no options to choose from.');
  if (!saved.reason || !PICKABLE_REASONS.includes(saved.reason)) throw new SourcingError('conflict', 'These options are not a choice between two readings of one figure, so they cannot be picked with one click. Enter the quote by hand.');
  if (!Number.isInteger(optionIndex) || optionIndex < 0 || optionIndex >= saved.options.length) throw new SourcingError('invalid', 'Choose one of the options that were read.');
  const o = saved.options[optionIndex]!;
  // an option with no currency takes the person's; an option with one keeps its own
  const typed = o.currency ? null : canonicalCurrency(deps.currency ?? '');   // a typed '$' is USD, a typed dirham AED (decision 64); an ambiguous word stays as written and is refused below
  if (typed !== null && !/^[A-Z]{3}$/.test(typed)) throw new SourcingError('refused', SET_CURRENCY_FIRST);
  const q = cleanQuote({ currency: typed ?? o.currency, unit_amount: o.unit_amount, unit: o.unit, unit_said: o.unit_said ?? null, confidence: 'unsure', evidence: { ...(o.evidence ? { price: o.evidence, ...(typed ? { typed: 'currency' } : { currency: o.evidence }), unit: o.evidence } : {}), ...(!typed && o.currency_assumed ? { currency_assumed: o.currency_assumed } : {}) } }, true);
  const rfqLanes = await rfqLaneIdsOf(tx, rep.rfq_id);
  const req = rep.request_id ? ((await tx.query(`SELECT lane_id, lane_ids FROM rfq_message WHERE id = $1`, [rep.request_id])).rows[0] ?? null) : null;
  const asked = assignedFromRequest(rfqLanes, req);
  if (deps.laneIds?.length) cleanLaneIds(rfqLanes, deps.laneIds);   // a lane named must be of this RFQ, one lane or two (never ignored)
  const lanes: LaneAssignment = rfqLanes.length === 1 ? { laneIds: rfqLanes } : deps.laneIds?.length ? { laneIds: cleanLaneIds(rfqLanes, deps.laneIds) } : asked.laneIds ? asked : (() => { throw new SourcingError('invalid', 'Say which lane or lanes the chosen price covers.'); })();
  const ctx = await loadRfqContext(tx, rep.rfq_id, lanes.laneIds![0]);
  const total = totalOf(deps.totalFor, q, ctx);
  const partner = (await tx.query(`SELECT name FROM freight_partner WHERE id = $1`, [rep.partner_id])).rows[0];
  const quoteId = await insertQuote(tx, { ctx, partnerId: rep.partner_id, replyId, q, total, source: 'read', readBy: rep.read_by, enteredBy: actor, receivedAt: rep.received_at, lanes, image: saved.readFromImage ? { files: saved.imageFiles ?? [] } : null });
  await tx.query(`UPDATE partner_reply SET outcome = 'quote', note = $2 WHERE id = $1`, [replyId, JSON.stringify({ ...saved, picked: optionIndex })]);
  await addTimeline(tx, { rfqId: rep.rfq_id, actor, kind: 'quote.picked', data: { partner: partner?.name ?? null, partner_id: rep.partner_id, reply_id: replyId, quote_id: quoteId, lane_ids: lanes.laneIds, option: optionIndex, currency: q.currency, unit_amount: q.unit_amount, unit: q.unit, total_amount: total, reason: saved.reason } });
  await audit(tx, { actor, action: 'quote.picked', entity: 'rfq', entityId: rep.rfq_id, data: { reply_id: replyId, quote_id: quoteId, option: optionIndex } });
  // review log R10 (and R11): the reader offered options and took none; the person picked one (price-bearing: logged only)
  await recordReview(tx, { kind: 'reply_option', actor, field: saved.reason && /^[a-z][a-z0-9_.]{0,63}$/.test(saved.reason) ? saved.reason : null, rfqId: rep.rfq_id, ctx: { type: 'partner', id: rep.partner_id }, systemAnswer: null, personAnswer: { option: optionIndex, currency: q.currency, unit_amount: q.unit_amount, unit: q.unit } });
  return { quoteId, total };
}

export type QuotePatch = Partial<QuoteFields> & { laneIds?: string[] };
/** Which snippets of a quote's evidence belong to which field: correcting the field takes its sentence away (a typed value has no sentence). */
const EVIDENCE_OF: Record<string, readonly string[]> = {
  currency: ['currency'], unit_amount: ['price', 'total', 'working'], unit: ['unit'], unit_said: ['unit'], transit_days: ['transit'], etd: ['etd'], valid_until: ['validity'],
  carrier: ['carrier'], routing: ['routing', 'via'], via_port: ['via'], coverage: ['coverage'], notes: [],
};
/** The fields of a quote that are amounts, dates or counts (review kind quote_figures); every other field is words (quote_words). */
const FIGURE_FIELDS: ReadonlySet<string> = new Set(['unit_amount', 'transit_days', 'etd', 'valid_until', 'total_amount', 'charges']);
const PATCHABLE = ['currency', 'unit_amount', 'unit', 'unit_said', 'transit_days', 'etd', 'valid_until', 'carrier', 'notes', 'routing', 'via_port', 'coverage', 'covers', 'charges'] as const;

/** A person fixes a quote that was read. The old values are recorded on the timeline. Only a received quote can be corrected. */
export async function correctQuote(tx: Tx, actor: string, quoteId: string, patch: QuotePatch, opts: { totalFor: TotalFor; rfqId?: string; /** The caller logs its own review rows (confirmImageQuote). */ noReview?: boolean }): Promise<{ quoteId: string; total: number | null; changed: string[] }> {
  const cur = (await tx.query(
    `SELECT id, rfq_id, lane_id, lane_ids, needs_lane, partner_id, status, currency, unit_amount, unit, unit_said, total_amount, transit_days, to_char(etd, 'YYYY-MM-DD') AS etd, to_char(valid_until, 'YYYY-MM-DD') AS valid_until,
            carrier, notes, routing, via_port, coverage, charges, charge_notes, warnings, confidence, covers, evidence FROM partner_quote WHERE id = $1 FOR UPDATE`, [quoteId])).rows[0];
  if (!cur || (opts.rfqId && cur.rfq_id !== opts.rfqId)) throw new SourcingError('not_found', 'That quote could not be found.');
  if (cur.partner_id == null) throw new SourcingError('conflict', 'A price from your rate sheet cannot be corrected here: change the sheet (a new version) instead.');
  await assertPartnerOn(tx, cur.partner_id);
  if (cur.status !== 'received') throw new SourcingError('conflict', `A ${cur.status} quote cannot be corrected.`);
  // a person's charge lines replace the person's earlier lines; the lines read from the mail stay as they were
  const patched: Record<string, unknown> = Object.fromEntries(PATCHABLE.filter((k) => k in patch && k !== 'charges').map((k) => [k, patch[k as keyof QuotePatch]]));
  if (patch.hand_charges !== undefined) patched.charges = [...((cur.charges ?? []) as Array<{ hand?: boolean }>).filter((c) => !c.hand), ...cleanHandCharges(patch.hand_charges)];
  const merged = cleanQuote({ ...cur, currency: String(cur.currency).trim(), ...patched } as QuoteFields, false);
  // the lane(s): a person can change them (a quote that was waiting for its lane gets one here too)
  const rfqLanes = await rfqLaneIdsOf(tx, cur.rfq_id);
  const curLanes: string[] | null = cur.needs_lane ? null : ((cur.lane_ids as string[] | null) ?? (cur.lane_id ? [cur.lane_id] : rfqLanes.length === 1 ? rfqLanes : null));
  if (patch.laneIds?.length) cleanLaneIds(rfqLanes, patch.laneIds);   // a lane named must be of this RFQ, one lane or two (never ignored)
  const newLanes = patch.laneIds !== undefined ? (rfqLanes.length === 1 ? rfqLanes : cleanLaneIds(rfqLanes, patch.laneIds)) : curLanes;
  const ctx = await loadRfqContext(tx, cur.rfq_id, newLanes?.[0] ?? cur.lane_id ?? null);
  const total = totalOf(opts.totalFor, merged, ctx);
  const was: Record<string, unknown> = {}, now: Record<string, unknown> = {};
  const lanesChanged = patch.laneIds !== undefined && canon(curLanes) !== canon(newLanes);
  if (lanesChanged) { was.lane_ids = curLanes; now.lane_ids = newLanes; }
  for (const k of [...PATCHABLE, 'total_amount'] as const) {
    const before = k === 'currency' ? String(cur.currency).trim() : cur[k], after = k === 'total_amount' ? total : (merged as unknown as Record<string, unknown>)[k];
    if (canon(before ?? null) !== canon(after ?? null)) { was[k] = before ?? null; now[k] = after ?? null; }
  }
  const changed = Object.keys(was).filter((k) => k !== 'total_amount');
  if (!changed.length) return { quoteId, total, changed: [] };
  if (lanesChanged) {
    await tx.query(`UPDATE partner_quote SET lane_ids = $2, lane_id = $3, needs_lane = false WHERE id = $1`, [quoteId, newLanes, newLanes && newLanes.length === 1 ? newLanes[0] : null]);
    await tx.query(`UPDATE partner_quote SET status = 'superseded' WHERE rfq_id = $1 AND partner_id = $2 AND lane_ids IS NOT DISTINCT FROM $3::uuid[] AND needs_lane = false AND status = 'received' AND id <> $4`, [cur.rfq_id, cur.partner_id, newLanes, quoteId]);
  }
  // a corrected value has no sentence: its snippet goes, and the field is marked "typed" (a comma list of the evidence keys a person typed)
  const evidence = cleanEvidence(cur.evidence);
  const typed = new Set((evidence.typed ?? '').split(',').filter(Boolean));
  for (const f of changed) for (const k of EVIDENCE_OF[f] ?? []) { delete evidence[k]; typed.add(k); }
  if (changed.includes('currency')) delete evidence.currency_assumed;   // a currency a person set is no longer assumed (decision 64)
  if (typed.size) evidence.typed = [...typed].join(',');
  await tx.query(
    `UPDATE partner_quote SET currency = $2, unit_amount = $3, unit = $4, unit_said = $5, total_amount = $6, transit_days = $7, etd = $8, valid_until = $9, carrier = $10, notes = $11, routing = $12, via_port = $13, coverage = $14,
        entered_by = $15, confidence = 'certain', covers = $16, charges = $17, evidence = $18 WHERE id = $1`,
    [quoteId, merged.currency, merged.unit_amount, merged.unit, merged.unit_said, total, merged.transit_days, merged.etd, merged.valid_until, merged.carrier, merged.notes, merged.routing, merged.via_port, merged.coverage ? JSON.stringify(merged.coverage) : null, actor,
      merged.covers ? JSON.stringify(merged.covers) : null, JSON.stringify(merged.charges), JSON.stringify(evidence)]);
  await addTimeline(tx, { rfqId: cur.rfq_id, actor, kind: 'quote.corrected', data: { quote_id: quoteId, partner_id: cur.partner_id, was, now } });
  await audit(tx, { actor, action: 'quote.corrected', entity: 'rfq', entityId: cur.rfq_id, data: { quote_id: quoteId, fields: changed } });
  // review log R8 / R9: one row per CHANGED field; the system's answer is the reader's value, the person's is the corrected one
  if (!opts.noReview) for (const f of changed) {
    await recordReview(tx, { kind: f === 'lane_ids' ? 'quote_lanes' : FIGURE_FIELDS.has(f) ? 'quote_figures' : 'quote_words', actor, field: f, rfqId: cur.rfq_id, ctx: { type: 'partner', id: cur.partner_id }, systemAnswer: was[f] ?? null, personAnswer: now[f] ?? null });
  }
  return { quoteId, total, changed };
}

/**
 * A person confirms the figures of a quote that was READ FROM AN IMAGE, after checking them against the attachment (one click, recorded): as read, or corrected (the correction goes through
 * the same validation as correctQuote). Only a person can: a system actor is refused. Afterwards the quote is an ordinary one that still says who confirmed it and when.
 * The comparison must be built again for the quote to be chosen (the compare run on screen does).
 */
export async function confirmImageQuote(tx: Tx, actor: string, quoteId: string, figures: QuotePatch | undefined | null, opts: { totalFor: TotalFor; rfqId?: string; now?: Date }): Promise<{ quoteId: string; corrected: boolean; changed: string[]; total: number | null }> {
  const personId = /^user:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i.exec(actor)?.[1];
  if (!personId) throw new SourcingError('refused', 'Only a person can confirm figures read from an image.');
  const cur = (await tx.query(`SELECT id, rfq_id, partner_id, status, read_from_image, image_confirmed_by, total_amount, trim(currency) AS currency, unit, unit_amount, transit_days, to_char(etd, 'YYYY-MM-DD') AS etd, to_char(valid_until, 'YYYY-MM-DD') AS valid_until FROM partner_quote WHERE id = $1 FOR UPDATE`, [quoteId])).rows[0];
  if (!cur || (opts.rfqId && cur.rfq_id !== opts.rfqId)) throw new SourcingError('not_found', 'That quote could not be found.');
  await assertPartnerOn(tx, cur.partner_id);
  if (!cur.read_from_image) throw new SourcingError('conflict', 'This quote was not read from an image, so there is nothing to confirm.');
  if (cur.image_confirmed_by) throw new SourcingError('conflict', 'The figures of this quote were already confirmed.');
  if (cur.status !== 'received') throw new SourcingError('conflict', `A ${cur.status} quote cannot be confirmed.`);
  let changed: string[] = [];
  let total: number | null = cur.total_amount == null ? null : Number(cur.total_amount);
  if (figures && typeof figures === 'object' && Object.keys(figures).length) {
    const r = await correctQuote(tx, actor, quoteId, figures, { totalFor: opts.totalFor, noReview: true });
    changed = r.changed; total = r.total;
  }
  const now = opts.now ?? new Date();
  await tx.query(`UPDATE partner_quote SET image_confirmed_by = $2, image_confirmed_at = $3 WHERE id = $1`, [quoteId, personId, now]);
  const corrected = changed.length > 0;
  await addTimeline(tx, { rfqId: cur.rfq_id, actor, kind: 'quote.image_confirmed', data: { quote_id: quoteId, partner_id: cur.partner_id, corrected, ...(corrected ? { fields: changed } : {}) } });
  await audit(tx, { actor, action: 'quote.image_confirmed', entity: 'rfq', entityId: cur.rfq_id, data: { quote_id: quoteId, corrected } });
  // review log R18 / R19: one row per field the image reader gave (currency, unit: words; amount, transit, dates: figures); agreed false for a field the person edited
  const after = changed.length ? (await tx.query(`SELECT trim(currency) AS currency, unit, unit_amount, transit_days, to_char(etd, 'YYYY-MM-DD') AS etd, to_char(valid_until, 'YYYY-MM-DD') AS valid_until FROM partner_quote WHERE id = $1`, [quoteId])).rows[0] : cur;
  for (const f of ['currency', 'unit', 'unit_amount', 'transit_days', 'etd', 'valid_until'] as const) {
    if (cur[f] == null) continue;
    const read = f === 'unit_amount' ? Number(cur[f]) : cur[f], given = f === 'unit_amount' ? Number(after[f]) : after[f];
    await recordReview(tx, { kind: FIGURE_FIELDS.has(f) ? 'image_figures' : 'image_words', actor, field: f, rfqId: cur.rfq_id, ctx: { type: 'partner', id: cur.partner_id }, systemAnswer: read, personAnswer: given, agreed: !changed.includes(f) });
  }
  return { quoteId, corrected, changed, total };
}

/**
 * A person says which lane(s) a quote prices: one lane, or both (a THROUGH quote). Only a quote that is waiting for its lane (read from a reply to a request that listed both lanes).
 * The total is worked out again for the first of the lanes; the partner's earlier quote for the same lane(s) is replaced. Until then the quote is not compared.
 */
export async function assignQuoteLanes(tx: Tx, actor: string, quoteId: string, laneIds: string[], opts: { totalFor: TotalFor; rfqId?: string }): Promise<{ quoteId: string; laneIds: string[]; total: number | null }> {
  const cur = (await tx.query(`SELECT id, rfq_id, partner_id, status, needs_lane, unit, unit_amount, unit_said FROM partner_quote WHERE id = $1 FOR UPDATE`, [quoteId])).rows[0];
  if (!cur || (opts.rfqId && cur.rfq_id !== opts.rfqId)) throw new SourcingError('not_found', 'That quote could not be found.');
  if (cur.partner_id == null) throw new SourcingError('conflict', 'A price from your rate sheet already belongs to its lane.');
  if (!cur.needs_lane) throw new SourcingError('conflict', 'This quote already has its lane: correct the quote to change it.');
  if (cur.status !== 'received') throw new SourcingError('conflict', `A ${cur.status} quote cannot be given a lane.`);
  const rfqLanes = await rfqLaneIdsOf(tx, cur.rfq_id);
  const ids = cleanLaneIds(rfqLanes, laneIds);
  const ctx = await loadRfqContext(tx, cur.rfq_id, ids[0]);
  const total = totalOf(opts.totalFor, { unit: cur.unit, unit_amount: Number(cur.unit_amount), unit_said: cur.unit_said ?? null }, ctx);
  await tx.query(`UPDATE partner_quote SET lane_ids = $2, lane_id = $3, needs_lane = false, total_amount = $4 WHERE id = $1`, [quoteId, ids, ids.length === 1 ? ids[0] : null, total]);
  await tx.query(`UPDATE partner_quote SET status = 'superseded' WHERE rfq_id = $1 AND partner_id = $2 AND lane_ids IS NOT DISTINCT FROM $3::uuid[] AND needs_lane = false AND status = 'received' AND id <> $4`, [cur.rfq_id, cur.partner_id, ids, quoteId]);
  await addTimeline(tx, { rfqId: cur.rfq_id, actor, kind: 'quote.lanes_assigned', data: { quote_id: quoteId, partner_id: cur.partner_id, lane_ids: ids, through: ids.length > 1 } });
  await audit(tx, { actor, action: 'quote.lanes_assigned', entity: 'rfq', entityId: cur.rfq_id, data: { quote_id: quoteId, lane_ids: ids } });
  await recordReview(tx, { kind: 'quote_lanes', actor, field: 'lane_ids', rfqId: cur.rfq_id, ctx: { type: 'partner', id: cur.partner_id }, systemAnswer: null, personAnswer: ids });
  return { quoteId, laneIds: ids, total };
}

// ───────────────────────── reading back ─────────────────────────

export interface ReplyFileView { id: string; filename: string; mime_type: string; bytes: number; status: string; scan: string | null; read_status: 'read' | 'not_read' | 'text' | null; read_note: string | null }
export interface QuoteView { id: string; rfq_id: string; lane_id: string | null; /** The lane(s) the quote prices; null with needs_lane = a person still has to say. See quoteLaneIds. */ lane_ids: string[] | null; needs_lane: boolean; partner_id: string | null; partner_name: string; reply_id: string | null; currency: string; unit_amount: number; unit: QuoteUnit; unit_said: string | null; total_amount: number | null; transit_days: number | null; etd: string | null; valid_until: string | null; carrier: string | null; notes: string | null; routing: 'direct' | 'via_hub' | null; via_port: string | null; coverage: Coverage | null; covers: Covers | null; charges: QuoteCharge[]; charge_notes: string[]; warnings: string[]; /** The sentence of the mail each value was read from; `typed` lists the keys a person typed or corrected. */ evidence: Record<string, string>; status: string; source: 'read' | 'hand' | 'sheet'; confidence: string; read_by: string | null; entered_by: string | null; received_at: Date; /** A quote from a rate sheet (no partner): which sheet, version and line. */ sheet_id: string | null; sheet_name: string | null; sheet_version: number | null; sheet_line_no: number | null;
  /** Read from a page image: not chosen until a person confirms the figures (image_confirmed_by). */ read_from_image: boolean; image_confirmed_by: string | null; image_confirmed_by_name: string | null; image_confirmed_at: Date | null; image_files: Array<{ id: string | null; filename: string }>; image_corrected: boolean }
export interface ReplyView { id: string; partner_id: string; partner_name: string; request_id: string | null; source: 'mail' | 'pasted'; from_addr: string | null; subject: string | null; body: string; truncated: boolean; received_at: Date; outcome: ReplyOutcome; read_by: string | null; note: string | null; files: ReplyFileView[]; quotes: QuoteView[] }

const QUOTE_SQL = `SELECT q.id, q.rfq_id, q.lane_id, q.lane_ids, q.needs_lane, q.partner_id, coalesce(p.name, 'Your rate sheet: ' || q.sheet_name) AS partner_name, q.sheet_id, q.sheet_name, q.sheet_version, q.sheet_line_no, q.reply_id, trim(q.currency) AS currency, q.unit_amount, q.unit, q.unit_said, q.total_amount, q.transit_days,
  to_char(q.etd, 'YYYY-MM-DD') AS etd, to_char(q.valid_until, 'YYYY-MM-DD') AS valid_until, q.carrier, q.notes, q.routing, q.via_port, q.coverage, q.covers, q.charges, q.charge_notes, q.warnings, q.evidence, q.status, q.source, q.confidence, q.read_by, q.entered_by, q.received_at,
  q.read_from_image, q.image_confirmed_by, cu.display_name AS image_confirmed_by_name, q.image_confirmed_at, q.image_files, (q.read_from_image AND q.entered_by IS NOT NULL) AS image_corrected
  FROM partner_quote q LEFT JOIN freight_partner p ON p.id = q.partner_id AND p.tenant_id = q.tenant_id LEFT JOIN app_user cu ON cu.id = q.image_confirmed_by AND cu.tenant_id = q.tenant_id`;

/** Every quote of an RFQ (read or entered), newest first. */
export async function listQuotes(tx: Tx, rfqId: string): Promise<QuoteView[]> {
  return (await tx.query(`${QUOTE_SQL} WHERE q.rfq_id = $1 ORDER BY q.received_at DESC, q.created_at DESC`, [rfqId])).rows as QuoteView[];
}

/** The replies of an RFQ, newest first, each with its files (never the storage key) and the quotes read from or entered for it. */
export async function listReplies(tx: Tx, rfqId: string): Promise<ReplyView[]> {
  const reps = (await tx.query(
    `SELECT r.id, r.partner_id, p.name AS partner_name, r.request_id, r.source, r.from_addr, r.subject, r.body, r.truncated, r.received_at, r.outcome, r.read_by, r.note
     FROM partner_reply r JOIN freight_partner p ON p.id = r.partner_id AND p.tenant_id = r.tenant_id WHERE r.rfq_id = $1 ORDER BY r.received_at DESC, r.created_at DESC`, [rfqId])).rows;
  const files = (await tx.query(`SELECT f.id, f.reply_id, f.filename, f.mime_type, f.bytes, f.status, f.scan, f.read_status, f.read_note FROM partner_reply_file f JOIN partner_reply r ON r.id = f.reply_id AND r.tenant_id = f.tenant_id WHERE r.rfq_id = $1 ORDER BY f.created_at, f.id`, [rfqId])).rows;
  const quotes = await listQuotes(tx, rfqId);
  return reps.map((r) => ({
    ...r,
    files: files.filter((f) => f.reply_id === r.id).map(({ reply_id: _r, ...f }) => f),
    quotes: quotes.filter((q) => q.reply_id === r.id),
  })) as ReplyView[];
}

/** What the API needs to stream a stored file. A refused file has no object. */
export async function replyFile(tx: Tx, rfqId: string, replyId: string, fileId: string): Promise<{ filename: string; mime_type: string; object_key: string }> {
  // the reply must belong to the RFQ whose visibility was just checked: otherwise one RFQ's address would open another's file
  const f = (await tx.query(
    `SELECT f.filename, f.mime_type, f.object_key, f.status FROM partner_reply_file f JOIN partner_reply r ON r.id = f.reply_id AND r.tenant_id = f.tenant_id
     WHERE f.id = $1 AND f.reply_id = $2 AND r.rfq_id = $3`, [fileId, replyId, rfqId])).rows[0];
  if (!f) throw new SourcingError('not_found', 'That file could not be found.');
  if (f.status !== 'stored' || !f.object_key) throw new SourcingError('conflict', 'This file was refused and is not kept.');
  return { filename: f.filename, mime_type: f.mime_type, object_key: f.object_key };
}

/** Which partner sent this mail? The one whose addresses contain it (lower case, exact), else null. */
export async function partnerForSender(tx: Tx, fromAddress: string): Promise<{ id: string; name: string; active: boolean } | null> {
  const a = fromAddress.trim().toLowerCase();
  if (!a) return null;
  return ((await tx.query(`SELECT id, name, active FROM freight_partner WHERE $1 = ANY(emails) ORDER BY active DESC, created_at LIMIT 1`, [a])).rows[0] as { id: string; name: string; active: boolean } | undefined) ?? null;
}

// ───────────────────────── asking again ─────────────────────────

/**
 * A draft to the partner asking for what the reply left out (validity, routing, coverage, ...), or the person's own text. Never the customer. One open follow-up per
 * partner and RFQ: asking twice refreshes the draft. Nothing is sent.
 */
export async function draftFollowup(tx: Tx, actor: string, replyId: string, text?: string, /** The RFQ whose access was checked. */ rfqId?: string): Promise<{ messageId: string; updated: boolean; asks: FollowupAsk[] }> {
  const rep = (await tx.query(`SELECT id, rfq_id, partner_id, request_id, outcome FROM partner_reply WHERE id = $1`, [replyId])).rows[0];
  if (!rep || (rfqId && rep.rfq_id !== rfqId)) throw new SourcingError('not_found', 'That reply could not be found.');
  if (rep.outcome === 'declined' && !text) throw new SourcingError('conflict', 'This partner declined: there is nothing to ask.');
  const partner = (await tx.query(`SELECT name, emails, language FROM freight_partner WHERE id = $1`, [rep.partner_id])).rows[0];
  const req = rep.request_id ? ((await tx.query(`SELECT subject, lane_id, lane_ids, mailbox_id FROM rfq_message WHERE id = $1`, [rep.request_id])).rows[0] as { subject: string; lane_id: string | null; lane_ids: string[] | null; mailbox_id: string | null } | undefined) : undefined;
  const ctx = await loadRfqContext(tx, rep.rfq_id, req?.lane_id ?? null);
  const q = (await tx.query(`SELECT transit_days, etd, valid_until, carrier, routing, coverage, confidence FROM partner_quote WHERE reply_id = $1 AND status <> 'superseded' ORDER BY created_at DESC LIMIT 1`, [replyId])).rows[0];
  const asks: FollowupAsk[] = [];
  if (!q) asks.push('rate', 'currency_unit');
  else {
    if (!q.valid_until) asks.push('validity');
    if (!q.transit_days) asks.push('transit');
    if (!q.etd) asks.push('departure');
    if (!q.carrier) asks.push('carrier');
    if (!q.routing) asks.push('routing');
    if (!q.coverage || (!q.coverage.from && !q.coverage.to)) asks.push('coverage');
  }
  if (!asks.length && !text) throw new SourcingError('invalid', 'Nothing is missing from this reply. Write what you want to ask.');
  const company = await companyInfo(tx);
  const lang = partner.language === 'ar' ? 'ar' : 'en';
  const askedIds = req?.lane_ids ?? [];
  const lanes = askedIds.length > 1 ? (await loadRfqLanes(tx, rep.rfq_id)).filter((l) => askedIds.includes(l.id)).map((l) => ({ mode: l.mode, origin: { name: l.originName, locode: l.originLocode ?? '' }, destination: { name: l.destName, locode: l.destLocode ?? '' }, equipment: l.equipment })) : undefined;
  const composed = partnerFollowupMessage({ reference: ctx.reference, lane: toRequestInput(ctx.facts).lane, lanes, partner: { name: partner.name }, company: company.name, language: lang, asks, requestSubject: req?.subject ?? null });
  const body = text ? clip(text, 20_000) : composed.body;
  await assertNoCustomer(tx, rep.rfq_id, [composed.subject, body], partner.emails);
  const open = (await tx.query(`SELECT id FROM rfq_message WHERE rfq_id = $1 AND partner_id = $2 AND kind = 'partner_followup' AND status = 'draft'`, [rep.rfq_id, rep.partner_id])).rows[0];
  if (open) {
    await tx.query(`UPDATE rfq_message SET subject = $2, body = $3, to_addrs = $4, language = $5, updated_at = now() WHERE id = $1`, [open.id, composed.subject, body, partner.emails, lang]);
    await addTimeline(tx, { rfqId: rep.rfq_id, actor, kind: 'draft.updated', data: { kind: 'partner_followup', partner_id: rep.partner_id } });
    return { messageId: open.id, updated: true, asks };
  }
  assertNoPlaceholder('a draft', [composed.subject, body]);   // name shield (decision 28)
  const id = (await tx.query(
    `INSERT INTO rfq_message (tenant_id, rfq_id, kind, recipient_basis, to_addrs, subject, body, language, mailbox_id, partner_id, lane_id, lane_ids, created_by)
     VALUES (app_current_tenant(), $1, 'partner_followup', 'partner', $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`,
    [rep.rfq_id, partner.emails, composed.subject, body, lang, ctx.sourceMailboxId, rep.partner_id, ctx.lane.id, askedIds.length ? askedIds : [ctx.lane.id], actor])).rows[0].id as string;
  await stampFooter(tx, id, 'rfq.partner_followup', await footerOwner(tx, actor, rep.rfq_id));
  await addTimeline(tx, { rfqId: rep.rfq_id, actor, kind: 'draft.created', data: { kind: 'partner_followup', partner_id: rep.partner_id } });
  return { messageId: id, updated: false, asks };
}

