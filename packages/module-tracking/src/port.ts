import { checkEvent } from './sanity.ts';
import { createHash } from 'node:crypto';
import { withTenant, type Db, type Tx } from '@marsa/db';
import { audit, decideSuggestion, recordSuggestion, requireGrant, type AiCall, type ApprovalGrant } from '@marsa/kernel';
import { TrackingError } from './legs.ts';
import { MILESTONE_KINDS, MILESTONE_LABEL, recordMilestone, type MilestoneKind, type MilestoneSource, type RecordResult } from './milestones.ts';

/**
 * The port side of tracking. MARSA has no API access to a port community system yet (docs/reference/EXTERNAL_DEPENDENCIES.md), so everything runs through the fallback that
 * will also be the pipeline once access exists: events come in by (1) a carrier's or terminal's status mail, read by rules, (2) a CSV a person uploads, (3) a
 * person's own entry, and (4) a sandbox that plays a scripted sequence for tests and demos. Each becomes a port_event; a mail's or a file's event waits for a person
 * ("proposed"), then becomes a milestone with the same history and alerts as any other. Only facts are kept (kind, time, numbers), never a mail's text.
 * Nothing is scraped from any port or customs portal. Going out (a pre-notification) is prepared here and exported as a pack; it passes the ApprovalGate.
 */
export type PortAdapterKind = 'manual' | 'csv' | 'sandbox' | 'pcs';
export interface PortEventInput { kind: MilestoneKind; occurredAt: Date; containerNo?: string | null; blNo?: string | null; bookingNo?: string | null; vessel?: string | null; voyage?: string | null; cause?: string | null; /** Where it happened, as the mail or file said it. */ location?: string | null }
export type EventSource = 'email' | 'csv' | 'sandbox' | 'port' | 'manual';

const squash = (s: string | null | undefined) => (s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
export const dedupeKey = (e: PortEventInput) => createHash('sha256').update([e.kind, e.occurredAt.toISOString().slice(0, 10), squash(e.containerNo), squash(e.blNo), squash(e.bookingNo), (e.location ?? '').toLowerCase()].join('|')).digest('hex').slice(0, 40);

// ───────────────────────── reading a status mail ─────────────────────────

const PHRASES: Array<[MilestoneKind, RegExp]> = [
  // A discharge, a loading or a departure at a transshipment port is NOT an arrival at the destination. These come first so the plain "discharged" phrase never reads them.
  ['transshipment_discharged', /(?=[^.]*\b(?:discharged|unloaded)\b|[^.]*تم (?:ال)?تفريغ)(?=[^.]*(?:trans-?ship|tran?shipment|for (?:onward|connecting)|ترانزيت|للترانزيت|إعادة الشحن|اعادة الشحن))/i],
  ['transshipment_loaded', /(?=[^.]*\b(?:loaded|reloaded)\b)(?=[^.]*(?:connecting vessel|feeder|onward vessel|trans-?ship))|تم تحميل[^.]*(?:السفينة الناقلة|سفينة التغذية)/i],
  ['hub_departed', /(?=[^.]*\b(?:departed|sailed|left)\b)(?=[^.]*(?:transshipment port|transhipment port|trans-?ship(?:ment)? hub|\bhub\b))/i],
  ['customs_inspection', /\b(customs|physical|x-?ray|scan(?:ned)?)\s+inspection\b|\bselected for (?:customs )?inspection\b|\bunder inspection\b|فحص جمركي/i],
  ['customs_held', /\b(?:customs hold|held by customs|on hold (?:by|at) customs|customs has (?:placed|put) .{0,20}hold)\b|\bhold(?: has been)? placed\b|حجز جمركي/i],
  ['customs_released', /\b(?:released by customs|customs release[d]?|cleared (?:by )?customs|customs clearance (?:completed|done)|released for delivery)\b|تم الإفراج|الإفراج الجمركي/i],
  ['discharged', /\b(?:discharged|unloaded from (?:the )?vessel|discharge completed)\b|تم (?:ال)?تفريغ/i],
  ['arrived', /\b(?:has arrived|arrived (?:at|in)|vessel arrival|berthed)\b|وصلت السفينة/i],
  ['departed', /\b(?:has sailed|sailed (?:from|on)|departed (?:from|on)|vessel (?:has )?(?:left|departed)|shipped on board)\b|أبحرت السفينة/i],
  ['gate_in', /\b(?:gate[- ]?in|gated[- ]in|received at (?:the )?terminal)\b/i],
  ['gate_out', /\b(?:gate[- ]?out|gated[- ]out|container (?:was )?picked up|left the terminal)\b/i],
  ['delivered', /\b(?:delivered to (?:the )?consignee|delivery completed|has been delivered|was delivered)\b|تم التسليم/i],
];
/** The place a sentence names: "at Jebel Ali", "in Salalah", "via Colombo", "في ميناء جبل علي". The text as written; resolving it to a port is done where it is used. */
export function locationIn(sentence: string): string | null {
  const en = /\b(?:at|in|via|from|ex)\s+(?:the\s+)?(?:port\s+of\s+)?([A-Z][A-Za-z'.-]*(?:\s+(?!for\b|on\b|to\b|due\b|and\b|was\b|has\b|port\b|terminal\b|transshipment\b|transhipment\b)[A-Z][A-Za-z'.-]*){0,2}(?:\s+(?:Port|Terminal))?)/.exec(sentence)?.[1]?.trim();
  if (en && !/^(?:The|This|Container|Vessel|Booking|Bill)$/i.test(en)) return en.slice(0, 120);
  const ar = /(?:في|ب)\s*(?:ميناء\s+)?([\u0600-\u06FF]+(?:\s+[\u0600-\u06FF]+){0,2}?)(?=\s+(?:للترانزيت|لإعادة|لاعادة|بتاريخ|بسبب|حيث|و)|\s*[.,،;]|\s*$)/.exec(sentence)?.[1]?.trim();
  return ar ? ar.slice(0, 120) : null;
}
const CONTAINER = /\b([A-Z]{3}[UJZ])[\s-]?(\d{6})[\s-]?(\d)\b/g;
const BL = /\b(?:b\/l|bl|bol|bill of lading|(?:hbl|mbl)(?![-\w]))\s*(?:no\.?|number|#)?\s*[:#-]?\s*([A-Z0-9][A-Z0-9/-]{4,24})/gi;
const BOOKING = /\bbooking\s*(?:no\.?|number|ref(?:erence)?\.?|#)?\s*[:#-]?\s*([A-Z0-9][A-Z0-9/-]{4,24})/gi;
const NOT_NUMBER = /^(CONFIRMATION|REQUEST|DETAILS|DATE|NUMBER|REFERENCE|PLEASE|ATTACHED|ABOVE|BELOW|COPY|FORM|FOR|FROM|WITH|THANKS|STATUS|HAS|IS|WAS)$/i;
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const iso = (y: number, m: number, d: number) => (m >= 1 && m <= 12 && d >= 1 && d <= 31 ? new Date(Date.UTC(y, m - 1, d, 12)) : null);

/** A date in a sentence: 2026-11-12, 12/11/2026 (day first, as written in the Gulf), 12 Nov 2026, Nov 12, 2026. Null when there is none. */
export function findDate(text: string, fallbackYear: number): Date | null {
  let m = /\b(\d{4})-(\d{2})-(\d{2})\b/.exec(text);
  if (m) return iso(+m[1]!, +m[2]!, +m[3]!);
  m = /\b(\d{1,2})[/.](\d{1,2})[/.](\d{4}|\d{2})\b/.exec(text);
  if (m) return iso(m[3]!.length === 2 ? 2000 + +m[3]! : +m[3]!, +m[2]!, +m[1]!);
  m = /\b(\d{1,2})(?:st|nd|rd|th)?[\s-]+([A-Za-z]{3})[a-z]*\.?(?:[\s,-]+(\d{4}))?\b/.exec(text);
  if (m && MONTHS.includes(m[2]!.toLowerCase())) return iso(m[3] ? +m[3] : fallbackYear, MONTHS.indexOf(m[2]!.toLowerCase()) + 1, +m[1]!);
  m = /\b([A-Za-z]{3})[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s+(\d{4}))?\b/.exec(text);
  if (m && MONTHS.includes(m[1]!.toLowerCase())) return iso(m[3] ? +m[3] : fallbackYear, MONTHS.indexOf(m[1]!.toLowerCase()) + 1, +m[2]!);
  return null;
}
const uniq = <T,>(a: T[]) => [...new Set(a)];
const containersIn = (t: string) => uniq([...t.matchAll(CONTAINER)].map((m) => `${m[1]}${m[2]}${m[3]}`.toUpperCase()));
const HOUSE_BL = /\b([HM]BL[-\s]?[A-Z0-9][A-Z0-9/-]{3,20})\b/gi;
const firstOf = (re: RegExp, t: string) => { for (const m of t.matchAll(re)) { const v = m[1]!.toUpperCase(); if (/\d/.test(v) && !NOT_NUMBER.test(v)) return v; } return null; };

export function hasStatusPhrase(m: { subject: string; body: string }): boolean { const w = `${m.subject}\n${m.body}`; return PHRASES.some(([, re]) => re.test(w)); }

/**
 * The status facts a mail states, by rules (English and a few Arabic phrases). One event per kind and container. A mail with NO container, B/L or booking number gives
 * nothing: a status that cannot be tied to a shipment is not guessed at. A date in the same sentence wins; else the mail's own date.
 */
export function parseStatusMail(m: { subject: string; body: string; date: Date | null }): PortEventInput[] {
  const whole = `${m.subject}\n${m.body}`;
  const year = (m.date ?? new Date()).getUTCFullYear();
  const wholeIds = { containers: containersIn(whole), bl: firstOf(BL, whole) ?? firstOf(HOUSE_BL, whole), booking: firstOf(BOOKING, whole) };
  if (!wholeIds.containers.length && !wholeIds.bl && !wholeIds.booking) return [];
  const out = new Map<string, PortEventInput>();
  for (const sentence of whole.split(/(?<=[.!?])\s+|\n+/).map((s) => s.trim()).filter(Boolean)) {
    const hit = PHRASES.find(([, re]) => re.test(sentence));
    if (!hit) continue;
    const [kind] = hit;
    const at = findDate(sentence, year) ?? m.date;
    if (!at) continue;
    const containers = containersIn(sentence).length ? containersIn(sentence) : wholeIds.containers;
    const cause = /\b(?:due to|because of|reason:)\s+([^.;\n]{3,120})/i.exec(sentence)?.[1]?.trim() ?? null;
    for (const c of containers.length ? containers : [null]) {
      const location = locationIn(sentence);
      const e: PortEventInput = { kind, occurredAt: at, containerNo: c, blNo: wholeIds.bl, bookingNo: wholeIds.booking, cause, ...(location ? { location } : {}) };
      out.set(`${kind}|${c ?? ''}|${location ?? ''}`, e);
    }
  }
  return [...out.values()];
}

// ───────────────────────── a CSV a person uploads ─────────────────────────

const KIND_WORDS: Record<string, MilestoneKind> = {
  discharge: 'discharged', discharged: 'discharged', arrival: 'arrived', arrived: 'arrived', departure: 'departed', departed: 'departed', sailed: 'departed', gatein: 'gate_in', gateout: 'gate_out',
  hold: 'customs_held', customshold: 'customs_held', held: 'customs_held', inspection: 'customs_inspection', release: 'customs_released', released: 'customs_released', customsrelease: 'customs_released',
  customsreleased: 'customs_released', delivered: 'delivered', delivery: 'delivered', bookingconfirmed: 'booking_confirmed', transshipment: 'transshipment', transshipmentdischarged: 'transshipment_discharged', transshipmentloaded: 'transshipment_loaded', hubdeparted: 'hub_departed', bordercrossed: 'border_crossed',
};
const HEADER_WORDS: Record<string, string> = { event: 'kind', kind: 'kind', status: 'kind', date: 'date', datetime: 'date', time: 'date', occurred: 'date', container: 'container', containerno: 'container', containernumber: 'container', bl: 'bl', blno: 'bl', billoflading: 'bl', booking: 'booking', bookingno: 'booking', vessel: 'vessel', voyage: 'voyage', cause: 'cause', reason: 'cause' };
export interface CsvProblem { line: number; message: string }

export function parsePortCsv(grid: string[][], today: Date = new Date()): { events: PortEventInput[]; problems: CsvProblem[] } {
  const events: PortEventInput[] = [], problems: CsvProblem[] = [];
  if (grid.length < 2) return { events, problems: [{ line: 1, message: 'The file needs a header row and at least one event.' }] };
  const cols = new Map<string, number>();
  grid[0]!.forEach((h, i) => { const k = HEADER_WORDS[squash(h).toLowerCase()]; if (k && !cols.has(k)) cols.set(k, i); });
  if (!cols.has('kind') || !cols.has('date')) return { events, problems: [{ line: 1, message: 'The header row needs an Event (or Status) column and a Date column.' }] };
  grid.slice(1).forEach((r, i) => {
    const line = i + 2, cell = (k: string) => (cols.has(k) ? (r[cols.get(k)!] ?? '').trim() : '');
    if (!r.some((c) => c.trim())) return;
    const kind = KIND_WORDS[squash(cell('kind')).toLowerCase()] ?? ((MILESTONE_KINDS as readonly string[]).includes(cell('kind').toLowerCase().replace(/[\s-]+/g, '_')) ? (cell('kind').toLowerCase().replace(/[\s-]+/g, '_') as MilestoneKind) : null);
    if (!kind) { problems.push({ line, message: `"${cell('kind')}" is not an event MARSA knows (discharged, arrived, departed, gate-in, gate-out, customs hold, inspection, released, delivered...).` }); return; }
    const at = findDate(cell('date'), today.getUTCFullYear());
    if (!at) { problems.push({ line, message: `"${cell('date')}" is not a date I can read (use 2026-11-12 or 12/11/2026).` }); return; }
    const c = cell('container') ? containersIn(cell('container'))[0] ?? null : null;
    if (cell('container') && !c) { problems.push({ line, message: `"${cell('container')}" is not a container number.` }); return; }
    if (!c && !cell('bl') && !cell('booking')) { problems.push({ line, message: 'Give a container, B/L or booking number: without one the event cannot be tied to a shipment.' }); return; }
    events.push({ kind, occurredAt: at, containerNo: c, blNo: cell('bl') || null, bookingNo: cell('booking') || null, vessel: cell('vessel') || null, voyage: cell('voyage') || null, cause: cell('cause') || null });
  });
  return { events, problems };
}

// ───────────────────────── matching to a shipment, and the queue ─────────────────────────

/** The shipment a set of numbers belongs to: its booking or B/L number, or a container read from one of its documents. Exactly one, or none (never a guess). */
export async function matchShipment(tx: Tx, e: Pick<PortEventInput, 'containerNo' | 'blNo' | 'bookingNo'>): Promise<string | null> {
  const ids = new Set<string>();
  if (e.bookingNo) for (const r of (await tx.query(`SELECT id FROM shipment WHERE upper(regexp_replace(booking_no, '[^A-Za-z0-9]', '', 'g')) = $1`, [squash(e.bookingNo)])).rows) ids.add(r.id);
  if (e.blNo) for (const r of (await tx.query(`SELECT id FROM shipment WHERE upper(regexp_replace(bl_no, '[^A-Za-z0-9]', '', 'g')) = $1`, [squash(e.blNo)])).rows) ids.add(r.id);
  if (e.containerNo) for (const r of (await tx.query(
    `SELECT DISTINCT d.shipment_id AS id FROM extracted_field f JOIN document_version v ON v.id = f.document_version_id JOIN document d ON d.id = v.document_id
     WHERE f.superseded_at IS NULL AND f.path LIKE 'cargo.containers[%].number' AND upper(regexp_replace(f.value_raw, '[^A-Za-z0-9]', '', 'g')) = $1`, [squash(e.containerNo)])).rows) ids.add(r.id);
  return ids.size === 1 ? [...ids][0]! : null;
}

export interface ProposeResult { added: number; unmatched: number; duplicates: number; rejected: Array<{ kind: string; containerNo: string | null; reason: string }> }
/** Puts events in the queue: matched ones wait for a person ('proposed'), the rest are kept as 'unmatched'. The same fact twice is kept once. */
export async function proposeEvents(db: Db, tenantId: string, events: PortEventInput[], source: EventSource, actor: string, now: Date = new Date(), ai?: { via: 'rules' | 'model'; calls: AiCall[]; mailRef: string | null }): Promise<ProposeResult> {
  return withTenant(db, tenantId, async (tx) => {
    const r: ProposeResult = { added: 0, unmatched: 0, duplicates: 0, rejected: [] };
    for (const e of events) {
      // Sanity first: a fact that fails is not offered to a person; it is reported with the reason.
      const bad = checkEvent(e, now);
      if (bad) { r.rejected.push({ kind: e.kind, containerNo: e.containerNo ?? null, reason: bad }); continue; }
      const shipmentId = await matchShipment(tx, e);
      const ins = await tx.query(
        `INSERT INTO port_event (tenant_id, source, kind, occurred_at, container_no, bl_no, booking_no, vessel, voyage, cause, shipment_id, status, dedupe, location)
         VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) ON CONFLICT (tenant_id, dedupe) DO NOTHING RETURNING id`,
        [source, e.kind, e.occurredAt, e.containerNo ? squash(e.containerNo) : null, e.blNo ?? null, e.bookingNo ?? null, e.vessel ?? null, e.voyage ?? null, e.cause?.slice(0, 300) ?? null, shipmentId, shipmentId ? 'proposed' : 'unmatched', dedupeKey(e), e.location?.slice(0, 120) ?? null]);
      if (!ins.rowCount) r.duplicates++; else if (shipmentId) r.added++; else r.unmatched++;
      // the AI decision trail: a status read out of a mail waits for a person to confirm it
      if (ai && ins.rows[0]) await recordSuggestion(tx, { kind: 'status_reading', subjectType: 'port_event', subjectId: ins.rows[0].id, shipmentId, source: ai.via === 'model' ? 'model' : 'rules', calls: ai.via === 'model' ? ai.calls : [], promptVersion: ai.via === 'model' ? 'status-mail-1' : 'status-parser-1', model: ai.via === 'model' ? undefined : null, inputRefs: { mail_message_id: ai.mailRef, container_no: e.containerNo ?? null, bl_no: e.blNo ?? null }, output: { kind: e.kind, occurred_at: e.occurredAt, container_no: e.containerNo ?? null }, certainty: ai.via === 'model' ? 'model read, a person confirms' : 'fixed phrase matched' });
    }
    if (r.added || r.unmatched || r.rejected.length) await audit(tx, { actor, action: 'port.events_received', entity: 'shipment', entityId: null, data: { source, added: r.added, unmatched: r.unmatched, duplicates: r.duplicates, rejected: r.rejected.length } });
    return r;
  });
}

export async function listEvents(db: Db, tenantId: string, status: 'proposed' | 'unmatched' | 'all' = 'proposed') {
  return withTenant(db, tenantId, async (tx) => (await tx.query(
    `SELECT e.id, e.source, e.kind, e.occurred_at, e.container_no, e.bl_no, e.booking_no, e.vessel, e.voyage, e.cause, e.location, e.status, e.note, e.received_at, e.shipment_id, s.reference AS shipment_reference
     FROM port_event e LEFT JOIN shipment s ON s.id = e.shipment_id WHERE ($1 = 'all' OR e.status = $1) ORDER BY e.received_at DESC LIMIT 300`, [status])).rows.map((r) => ({ ...r, label: MILESTONE_LABEL[r.kind as MilestoneKind] ?? r.kind })));
}

/** Attaches an unmatched event to a shipment a person names (it then waits like any proposed event). */
export async function assignEvent(db: Db, tenantId: string, id: string, shipmentId: string, actor: string): Promise<void> {
  await withTenant(db, tenantId, async (tx) => {
    if (!(await tx.query(`SELECT 1 FROM shipment WHERE id = $1`, [shipmentId])).rows[0]) throw new TrackingError('shipment not found');
    const r = await tx.query(`UPDATE port_event SET shipment_id = $2, status = 'proposed' WHERE id = $1 AND status = 'unmatched' RETURNING id`, [id, shipmentId]);
    if (!r.rowCount) throw new TrackingError('That event is not waiting to be assigned.');
    await audit(tx, { actor, action: 'port.event_assigned', entity: 'shipment', entityId: shipmentId, data: { event: id } });
  });
}

const SOURCE_OF: Record<string, MilestoneSource> = { email: 'email', csv: 'csv', port: 'port', sandbox: 'sandbox', manual: 'manual' };
/** A person confirms a proposed event: it becomes a milestone (same history, same alerts). A fact already on record is reported, not written twice. */
export async function confirmEvent(db: Db, tenantId: string, id: string, actor: string, now: Date = new Date()): Promise<RecordResult & { shipmentId: string; kind: MilestoneKind; location: string | null; container: string | null; at: Date }> {
  const ev = await withTenant(db, tenantId, async (tx) => (await tx.query(`SELECT * FROM port_event WHERE id = $1 FOR UPDATE`, [id])).rows[0]);
  if (!ev) throw new TrackingError('event not found');
  if (ev.status !== 'proposed' || !ev.shipment_id) throw new TrackingError(ev.status === 'unmatched' ? 'Choose the shipment first.' : 'That event was already decided.');
  const r = await recordMilestone(db, tenantId, ev.shipment_id, { kind: ev.kind, occurredAt: ev.occurred_at, containerNo: ev.container_no, source: SOURCE_OF[ev.source] ?? 'port', cause: ev.cause, location: ev.location, detail: ev.vessel ? `${ev.vessel}${ev.voyage ? ` ${ev.voyage}` : ''}` : null }, actor, now);
  await withTenant(db, tenantId, (tx) => tx.query(
    `UPDATE port_event SET status = 'applied', milestone_id = $2, decided_by = $3, decided_at = $4, note = $5 WHERE id = $1`,
    [id, r.id, actor, now, r.status === 'recorded' ? null : r.status === 'duplicate' ? 'Already on record: nothing added.' : `A different time is already on record (${r.existing?.occurredAt.toISOString().slice(0, 16)}Z from ${r.existing?.source}); not overwritten.`]));
  await withTenant(db, tenantId, (tx) => decideSuggestion(tx, { kind: 'status_reading', subjectType: 'port_event', subjectId: id, decision: 'accepted', by: actor, output: { kind: ev.kind, occurred_at: ev.occurred_at } }));
  return { ...r, shipmentId: ev.shipment_id, kind: (r.kind ?? ev.kind) as MilestoneKind, location: ev.location ?? null, container: ev.container_no ?? null, at: ev.occurred_at as Date };
}
export async function dismissEvent(db: Db, tenantId: string, id: string, actor: string, now: Date = new Date()): Promise<void> {
  const r = await withTenant(db, tenantId, (tx) => tx.query(`UPDATE port_event SET status = 'dismissed', decided_by = $2, decided_at = $3 WHERE id = $1 AND status IN ('proposed', 'unmatched') RETURNING id`, [id, actor, now]));
  if (!r.rowCount) throw new TrackingError('That event was already decided.');
  await withTenant(db, tenantId, (tx) => decideSuggestion(tx, { kind: 'status_reading', subjectType: 'port_event', subjectId: id, decision: 'overridden', by: actor, reason: 'dismissed: not a status to record' }));
}

// ───────────────────────── adapters ─────────────────────────

export interface PrenotificationPack { reference: string; direction: 'pickup' | 'delivery'; containerNo: string; pin: string | null; truckPlate: string | null; slotAt: Date | null; terminal: string | null; version: number }
export interface PrenotifyResult { exported: boolean; reference: string; pack: string; note: string }

/**
 * A port system, seen from MARSA. `pcs` (a real port community system) is NOT connected: it needs the company's access (docs/reference/EXTERNAL_DEPENDENCIES.md) and refuses
 * with a plain message. The other three never leave MARSA. Every way out takes an ApprovalGrant first.
 */
export interface PortSystemAdapter {
  readonly id: PortAdapterKind;
  readonly live: boolean;
  prenotify(grant: ApprovalGrant, pack: PrenotificationPack): Promise<PrenotifyResult>;
}
const printable = (p: PrenotificationPack) => [
  `Pre-notification ${p.reference} (version ${p.version})`, `Container: ${p.containerNo}`, `Direction: ${p.direction === 'pickup' ? 'pickup' : 'delivery'}`, `PIN: ${p.pin ?? '(not yet)'}`, `Truck plate: ${p.truckPlate ?? '(not yet)'}`,
  `Slot: ${p.slotAt ? p.slotAt.toISOString().replace('T', ' ').slice(0, 16) + ' UTC' : '(not yet)'}`, `Terminal: ${p.terminal ?? '(not yet)'}`,
].join('\n');
const csvLine = (p: PrenotificationPack) => `reference,direction,container,pin,truck_plate,slot_utc,terminal,version\n${[p.reference, p.direction, p.containerNo, p.pin, p.truckPlate, p.slotAt?.toISOString() ?? '', p.terminal, p.version].map((v) => `"${String(v ?? '').replace(/"/g, '""')}"`).join(',')}`;

abstract class OfflineAdapter implements PortSystemAdapter {
  abstract readonly id: PortAdapterKind;
  readonly live = false;
  async prenotify(grant: ApprovalGrant, pack: PrenotificationPack): Promise<PrenotifyResult> {
    requireGrant(grant, ['port_prenotification']);
    return { exported: true, reference: pack.reference, pack: `${printable(pack)}\n\n${csvLine(pack)}`, note: 'A pack for a person to enter in the port system. Nothing was sent.' };
  }
}
export class ManualPortAdapter extends OfflineAdapter { readonly id = 'manual' as const; }
export class CsvPortAdapter extends OfflineAdapter { readonly id = 'csv' as const; }
/** Plays a scripted sequence for tests and demos, and "accepts" a pre-notification with a made-up reference. Never calls anything. */
export class SandboxPortAdapter implements PortSystemAdapter {
  readonly id = 'sandbox' as const;
  readonly live = false;
  async prenotify(grant: ApprovalGrant, pack: PrenotificationPack): Promise<PrenotifyResult> {
    requireGrant(grant, ['port_prenotification']);
    return { exported: true, reference: `SANDBOX-${createHash('sha256').update(`${pack.reference}:${pack.version}`).digest('hex').slice(0, 8).toUpperCase()}`, pack: printable(pack), note: 'Accepted by the sandbox. No real port system was told.' };
  }
}
export class PcsPortAdapter implements PortSystemAdapter {
  readonly id = 'pcs' as const;
  readonly live = true;
  async prenotify(grant: ApprovalGrant, _pack: PrenotificationPack): Promise<PrenotifyResult> {
    requireGrant(grant, ['port_prenotification']);
    throw new TrackingError('The port community system is not connected: it needs your access to it (see docs/reference/EXTERNAL_DEPENDENCIES.md). Use the exported pack and enter it there.');
  }
}
export const portAdapterFor = (kind: string): PortSystemAdapter => (kind === 'sandbox' ? new SandboxPortAdapter() : kind === 'pcs' ? new PcsPortAdapter() : kind === 'csv' ? new CsvPortAdapter() : new ManualPortAdapter());

/** The sandbox's script for one container: what a port would say over a few days. Deterministic. */
export function sandboxScript(o: { containerNo: string; blNo?: string | null; start: Date }): PortEventInput[] {
  const day = (n: number) => new Date(o.start.getTime() + n * 86_400_000);
  return [
    { kind: 'discharged', occurredAt: day(0), containerNo: o.containerNo, blNo: o.blNo ?? null },
    { kind: 'customs_held', occurredAt: day(1), containerNo: o.containerNo, blNo: o.blNo ?? null, cause: 'documents to be checked' },
    { kind: 'customs_released', occurredAt: day(2), containerNo: o.containerNo, blNo: o.blNo ?? null },
    { kind: 'gate_out', occurredAt: day(3), containerNo: o.containerNo, blNo: o.blNo ?? null },
  ];
}

// ───────────────────────── settings ─────────────────────────

export async function portSettings(db: Db, tenantId: string): Promise<{ adapter: PortAdapterKind; settings: Record<string, string> }> {
  const r = (await withTenant(db, tenantId, (tx) => tx.query(`SELECT adapter, settings FROM port_config`))).rows[0];
  return { adapter: (r?.adapter as PortAdapterKind | undefined) ?? 'manual', settings: (r?.settings as Record<string, string> | undefined) ?? {} };
}
export function setPortSettingsCheck(_adapter: PortAdapterKind, settings: Record<string, string>): void {
  for (const [k, v] of Object.entries(settings)) {
    if (/_env$/.test(k) && !/^[A-Z][A-Z0-9_]{2,60}$/.test(v)) throw new TrackingError(`${k} must be the NAME of an environment variable (capitals and underscores), never the secret itself.`);
    if (!/_env$/.test(k) && !['url', 'terminal', 'port_code'].includes(k)) throw new TrackingError(`Unknown setting "${k}".`);
  }
}
/** Credentials are never stored: a setting names an environment variable (PORT_USER), and a value that looks like a secret is refused. */
export async function setPortSettings(db: Db, tenantId: string, adapter: PortAdapterKind, settings: Record<string, string>, actor: string): Promise<void> {
  setPortSettingsCheck(adapter, settings);
  await withTenant(db, tenantId, async (tx) => {
    await tx.query(`INSERT INTO port_config (tenant_id, adapter, settings, updated_by) VALUES (app_current_tenant(), $1, $2, $3) ON CONFLICT (tenant_id) DO UPDATE SET adapter = EXCLUDED.adapter, settings = EXCLUDED.settings, updated_by = EXCLUDED.updated_by, updated_at = now()`, [adapter, JSON.stringify(settings), actor]);
    await audit(tx, { actor, action: 'port.configured', entity: 'tenant', entityId: null, data: { adapter, keys: Object.keys(settings) } });
  });
}

// ───────────────────────── pre-notifications ─────────────────────────

export interface PrenotificationInput { direction: 'pickup' | 'delivery'; containerNo: string; pin?: string | null; truckPlate?: string | null; slotAt?: Date | null; terminal?: string | null }
export interface PrenotificationRow { id: string; shipmentId: string; direction: 'pickup' | 'delivery'; containerNo: string; pin: string | null; truckPlate: string | null; slotAt: Date | null; terminal: string | null; version: number; status: 'prepared' | 'exported' | 'cancelled'; exportedAt: Date | null }
const pre = (r: Record<string, any>): PrenotificationRow => ({ id: r.id, shipmentId: r.shipment_id, direction: r.direction, containerNo: r.container_no, pin: r.pin, truckPlate: r.truck_plate, slotAt: r.slot_at, terminal: r.terminal, version: r.version, status: r.status, exportedAt: r.exported_at });

/** Prepares or updates a pre-notification (one live one per shipment, direction and container). A change after it was exported puts it back to 'prepared' with a new version: the update must be exported again. */
export async function preparePrenotification(db: Db, tenantId: string, shipmentId: string, input: PrenotificationInput, actor: string): Promise<{ row: PrenotificationRow; changed: string[]; needsReexport: boolean }> {
  const container = input.containerNo.toUpperCase().replace(/[\s-]/g, '');
  if (!/^[A-Z]{3}[UJZ]\d{7}$/.test(container)) throw new TrackingError('That is not a container number.');
  if (input.slotAt && Number.isNaN(input.slotAt.getTime())) throw new TrackingError('The slot is not a date and time.');
  return withTenant(db, tenantId, async (tx) => {
    if (!(await tx.query(`SELECT 1 FROM shipment WHERE id = $1`, [shipmentId])).rows[0]) throw new TrackingError('shipment not found');
    const cur = (await tx.query(`SELECT * FROM prenotification WHERE shipment_id = $1 AND direction = $2 AND container_no = $3 AND status <> 'cancelled' FOR UPDATE`, [shipmentId, input.direction, container])).rows[0];
    const next = { pin: input.pin ?? cur?.pin ?? null, truck_plate: input.truckPlate ?? cur?.truck_plate ?? null, slot_at: input.slotAt === undefined ? cur?.slot_at ?? null : input.slotAt, terminal: input.terminal ?? cur?.terminal ?? null };
    if (!cur) {
      const r = (await tx.query(`INSERT INTO prenotification (tenant_id, shipment_id, direction, container_no, pin, truck_plate, slot_at, terminal, created_by) VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7, $8) RETURNING *`,
        [shipmentId, input.direction, container, next.pin, next.truck_plate, next.slot_at, next.terminal, actor])).rows[0];
      await tx.query(`INSERT INTO prenotification_change (tenant_id, prenotification_id, version, what, changed, actor) VALUES (app_current_tenant(), $1, 1, 'prepared', $2, $3)`, [r.id, JSON.stringify(next), actor]);
      await audit(tx, { actor, action: 'prenotification.prepared', entity: 'shipment', entityId: shipmentId, data: { container, direction: input.direction } });
      return { row: pre(r), changed: [], needsReexport: false };
    }
    const changed = (['pin', 'truck_plate', 'slot_at', 'terminal'] as const).filter((k) => (cur[k]?.getTime?.() ?? cur[k] ?? null) !== (next[k]?.getTime?.() ?? next[k] ?? null));
    if (!changed.length) return { row: pre(cur), changed: [], needsReexport: false };
    const wasExported = cur.status === 'exported';
    const r = (await tx.query(`UPDATE prenotification SET pin = $2, truck_plate = $3, slot_at = $4, terminal = $5, version = version + 1, status = 'prepared', updated_at = now() WHERE id = $1 RETURNING *`, [cur.id, next.pin, next.truck_plate, next.slot_at, next.terminal])).rows[0];
    await tx.query(`INSERT INTO prenotification_change (tenant_id, prenotification_id, version, what, changed, actor) VALUES (app_current_tenant(), $1, $2, $3, $4, $5)`,
      [cur.id, r.version, wasExported ? 'updated after it was exported: export it again' : 'updated', JSON.stringify(Object.fromEntries(changed.map((k) => [k, { from: cur[k] ?? null, to: next[k] ?? null }]))), actor]);
    await audit(tx, { actor, action: 'prenotification.updated', entity: 'shipment', entityId: shipmentId, data: { container, changed } });
    return { row: pre(r), changed: [...changed], needsReexport: wasExported };
  });
}
export async function listPrenotifications(db: Db, tenantId: string, shipmentId: string) {
  return withTenant(db, tenantId, async (tx) => {
    const rows = (await tx.query(`SELECT * FROM prenotification WHERE shipment_id = $1 AND status <> 'cancelled' ORDER BY created_at`, [shipmentId])).rows;
    const history = (await tx.query(`SELECT c.prenotification_id, c.version, c.what, c.changed, c.actor, c.at FROM prenotification_change c JOIN prenotification p ON p.id = c.prenotification_id WHERE p.shipment_id = $1 ORDER BY c.at`, [shipmentId])).rows;
    return { rows: rows.map(pre), history };
  });
}
export async function cancelPrenotification(db: Db, tenantId: string, id: string, actor: string): Promise<void> {
  await withTenant(db, tenantId, async (tx) => {
    const r = (await tx.query(`UPDATE prenotification SET status = 'cancelled', updated_at = now() WHERE id = $1 AND status <> 'cancelled' RETURNING shipment_id, version`, [id])).rows[0];
    if (!r) throw new TrackingError('That pre-notification is not active.');
    await tx.query(`INSERT INTO prenotification_change (tenant_id, prenotification_id, version, what, changed, actor) VALUES (app_current_tenant(), $1, $2, 'cancelled', '{}', $3)`, [id, r.version, actor]);
    await audit(tx, { actor, action: 'prenotification.cancelled', entity: 'shipment', entityId: r.shipment_id, data: { id } });
  });
}
/** Exports a prepared pre-notification through the company's port adapter. The grant is the approval of exactly this version; the pack is for a person to enter or send. */
export async function exportPrenotification(db: Db, tenantId: string, id: string, adapter: PortSystemAdapter, grant: ApprovalGrant, actor: string, now: Date = new Date()): Promise<PrenotifyResult> {
  const row = await withTenant(db, tenantId, async (tx) => (await tx.query(`SELECT p.*, s.reference FROM prenotification p JOIN shipment s ON s.id = p.shipment_id WHERE p.id = $1`, [id])).rows[0]);
  if (!row) throw new TrackingError('pre-notification not found');
  if (row.status !== 'prepared') throw new TrackingError(row.status === 'exported' ? 'This version was already exported. Change it first if something moved.' : 'This pre-notification is cancelled.');
  const res = await adapter.prenotify(grant, { reference: row.reference, direction: row.direction, containerNo: row.container_no, pin: row.pin, truckPlate: row.truck_plate, slotAt: row.slot_at, terminal: row.terminal, version: row.version });
  await withTenant(db, tenantId, async (tx) => {
    await tx.query(`UPDATE prenotification SET status = 'exported', exported_at = $2, exported_by = $3 WHERE id = $1`, [id, now, actor]);
    await tx.query(`INSERT INTO prenotification_change (tenant_id, prenotification_id, version, what, changed, actor) VALUES (app_current_tenant(), $1, $2, $3, $4, $5)`, [id, row.version, `exported through ${adapter.id}`, JSON.stringify({ reference: res.reference }), actor]);
    await audit(tx, { actor, action: 'prenotification.exported', entity: 'shipment', entityId: row.shipment_id, data: { adapter: adapter.id, version: row.version, reference: res.reference } });
  });
  return res;
}
