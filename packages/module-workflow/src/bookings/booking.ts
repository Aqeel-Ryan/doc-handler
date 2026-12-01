import type { Tx } from '@marsa/db';
import { audit } from '@marsa/kernel';
import { addParticipant } from '@marsa/access';
import { WorkflowError } from '../jobs.ts';
import { readFields } from '../sales/enquiry.ts';
import type { JsonReader, MailText } from '../sales/ports.ts';
import { loadPortIndex } from '../sales/ports.ts';
import { companyName } from '../sales/sourcing.ts';
import { createClient, learnContact, matchClient, type Candidate } from './clients.ts';

/**
 * Bookings: an email (or a person) becomes a booking in the company's own file system (native mode: the booking IS a shipment file), with the client
 * matched against the client master, the parties read from the text, the cargo read from the mail and the packing list, and what is missing turned into a
 * list, a task and a drafted email. Nothing is sent: the draft is for a person. Ready bookings wait in a queue for a person to push them (tms.ts).
 */
export interface BookingActor { label: string; userId: string | null; role: string }
export interface BookingRow {
  id: string; reference: string; status: 'draft' | 'needs_info' | 'ready' | 'pushed' | 'cancelled'; client_id: string | null; client_name: string | null; client_candidates: Candidate[];
  shipper_name: string | null; consignee_name: string | null; consignee_client_id: string | null; notify_name: string | null; direction: string | null; mode: 'FCL' | 'LCL' | 'AIR' | 'FTL' | 'LTL' | null;
  /** Per-piece dimensions copied from the job the booking was made from (air, part-load road). */
  pieces: Array<{ qty: number; length_cm: number; width_cm: number; height_cm: number; weight_kg?: number | null }> | null;
  origin_country: string | null; origin_port: string | null; destination_country: string | null; destination_port: string | null; incoterm: string | null; commodity: string | null;
  container_type: string | null; container_count: number | null; packages: number | null; weight_kg: number | null; volume_cbm: number | null; ready_date: string | null;
  missing: Missing[]; missing_message: { subject: string; body: string; asked_at?: string } | null; source_item_id: string | null; shipment_id: string | null; assignee_user_id: string | null;
  external_ref: string | null; pushed_at: string | null; created_by: string; created_at: string; updated_at: string;
}
export interface Missing { field: string; label: string; question: string; who: 'client' | 'person' }

export const EDITABLE = ['client_name', 'shipper_name', 'consignee_name', 'notify_name', 'direction', 'mode', 'origin_country', 'origin_port', 'destination_country', 'destination_port', 'incoterm', 'commodity',
  'container_type', 'container_count', 'packages', 'weight_kg', 'volume_cbm', 'ready_date'] as const;
export type BookingFields = Partial<Record<(typeof EDITABLE)[number], string | number | null>>;

// ───────────────────────── reading the parties out of free text ─────────────────────────

const LABELS = {
  shipper: String.raw`(?:shipper|exporter|seller|consignor|from|المرسل|الشاحن|المصدر)`,
  consignee: String.raw`(?:consignee|importer|buyer|deliver(?:ed)? to|ship to|المرسل إليه|المستورد|المستلم)`,
  notify: String.raw`(?:notify(?: party)?|إشعار|الجهة المبلغ[ةه])`,
};
const NOT_A_NAME = /^(?:same as consignee|n\/?a|tbc|tba|to be confirmed|-+|as per|see attached)$/i;
const clean = (s: string) => s.trim().replace(/^[\s:,\-–]+|[\s.,;]+$/g, '').replace(/\s{2,}/g, ' ');

/** "Consignee: Qatar Sample Imports WLL" and the Arabic labels. A name only: the rest of the line (address, phone) is dropped. Null when it is not stated. */
export function parseParties(text: string): { shipper: string | null; consignee: string | null; notify: string | null } {
  const grab = (label: string) => {
    for (const line of text.split(/\r?\n/)) {
      const m = new RegExp(String.raw`^\s*[-*•]?\s*${label}\s*(?:name)?\s*[:：\-–]\s*(.+)$`, 'iu').exec(line);
      if (!m) continue;
      const name = clean(m[1]!.split(/[|;]|\s{3,}|,\s*(?:tel|phone|address|cr|vat|tax|p\.?o\.?\s*box)/i)[0]!);
      if (name.length >= 2 && !NOT_A_NAME.test(name)) return name.slice(0, 200);
    }
    return null;
  };
  return { shipper: grab(LABELS.shipper), consignee: grab(LABELS.consignee), notify: grab(LABELS.notify) };
}
export function parseNumbers(text: string): { cr: string | null; tax: string | null; packages: number | null } {
  const cr = /\b(?:C\.?R\.?(?:\s*(?:no|number))?|commercial registration(?: no\.?| number)?|السجل التجاري)\s*[:#.-]?\s*([0-9A-Z-]{4,20})/i.exec(text)?.[1] ?? null;
  const tax = /\b(?:VAT|TRN|tax(?:\s*(?:id|no|number))?|الرقم الضريبي)\s*[:#.-]?\s*([0-9A-Z-]{6,20})/i.exec(text)?.[1] ?? null;
  const pk = /\b(\d{1,6})\s*(?:cartons?|ctns?|packages?|pkgs?|pallets?|plts?|crates?|drums?|bags?|boxes)\b/i.exec(text)?.[1];
  return { cr, tax, packages: pk ? Number(pk) : null };
}

// ───────────────────────── what is missing ─────────────────────────

/** The rules for "ready to book". `who` says whose answer it is: the client's (an email is drafted) or a person's here (a task). */
export function missingFor(b: Pick<BookingRow, 'client_id' | 'consignee_name' | 'origin_port' | 'origin_country' | 'destination_port' | 'destination_country' | 'mode' | 'commodity' | 'incoterm' | 'container_type' | 'container_count' | 'volume_cbm' | 'packages' | 'weight_kg' | 'client_candidates'>): Missing[] {
  const m: Missing[] = [];
  const need = (field: string, label: string, question: string, who: 'client' | 'person' = 'client') => m.push({ field, label, question, who });
  if (!b.client_id) need('client_id', 'which client this is', b.client_candidates.length ? 'Which of the clients we know is this?' : 'Is this a new client? Check the details and add them.', 'person');
  if (!b.consignee_name) need('consignee_name', 'the consignee', 'Who is the consignee (the company the cargo is delivered to)?');
  if (!b.origin_country && !b.origin_port) need('origin_port', 'where it ships from', 'Which port or city will the cargo ship from?');
  if (!b.destination_country && !b.destination_port) need('destination_port', 'where it ships to', 'Which port or city should it be delivered to?');
  if (!b.mode) need('mode', 'FCL or LCL', 'Is it a full container (FCL) or a part load (LCL)?');
  if (!b.commodity) need('commodity', 'what the cargo is', 'What is the cargo?');
  if (!b.incoterm) need('incoterm', 'the Incoterm', 'Which Incoterm applies (for example FOB, CIF, EXW)?');
  if (b.mode === 'FCL' && !(b.container_type && b.container_count)) need('container_count', 'the containers', 'How many containers, and of which type (20GP, 40GP, 40HC)?');
  if (b.mode === 'LCL' && !(b.volume_cbm || b.weight_kg || b.packages)) need('volume_cbm', 'the size of the load', 'What is the volume (cbm), the weight and the number of packages?');
  if (b.mode !== 'LCL' && !b.weight_kg && !b.packages) need('weight_kg', 'the weight', 'What is the total gross weight (kg) and the number of packages?');
  return m;
}

/** The email to the client asking for what is missing (theirs only). A draft: a person reads it and sends it. */
export function askMessage(b: Pick<BookingRow, 'reference' | 'origin_port' | 'destination_port'>, missing: Missing[], company: string, greeting: string): { subject: string; body: string } | null {
  const ask = missing.filter((x) => x.who === 'client');
  if (!ask.length) return null;
  const route = b.origin_port && b.destination_port ? ` (${b.origin_port} to ${b.destination_port})` : '';
  return {
    subject: `[${b.reference}] Details needed for your booking`,
    body: [`Dear ${greeting},`, '', `Thank you for your booking request${route}. To prepare it we still need:`, '', ...ask.map((x, i) => `${i + 1}. ${x.question}`), '', 'You can reply to this email with the details. We will take it from there.', '', 'Best regards,', company].join('\n'),
  };
}

// ───────────────────────── creating and changing ─────────────────────────

/** A date column as YYYY-MM-DD, without the time zone moving it a day (pg gives a Date at local midnight). */
const dateText = (d: Date | string) => (typeof d === 'string' ? d.slice(0, 10) : `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`);
const view = (r: Record<string, unknown>): BookingRow => ({ ...(r as unknown as BookingRow), weight_kg: r.weight_kg == null ? null : Number(r.weight_kg), volume_cbm: r.volume_cbm == null ? null : Number(r.volume_cbm), ready_date: r.ready_date ? dateText(r.ready_date as Date | string) : null });

export async function nextReference(tx: Tx, prefix: string, now: Date): Promise<string> {
  const yy = now.getUTCFullYear() % 100;
  const n = (await tx.query(`SELECT app_next_reference($1, $2) AS n`, [prefix, now.getUTCFullYear()])).rows[0].n as number;
  return `${prefix}-${String(yy).padStart(2, '0')}-${String(n).padStart(5, '0')}`;
}
async function event(tx: Tx, bookingId: string, actor: string, kind: string, summary: string, data: Record<string, unknown> = {}) {
  await tx.query(`INSERT INTO booking_event (tenant_id, booking_id, kind, summary, actor, data) VALUES (app_current_tenant(), $1, $2, $3, $4, $5)`, [bookingId, kind, summary, actor, JSON.stringify(data)]);
}

/** Re-checks what is missing, writes the status and the drafted question for the client, and re-matches the client when none is chosen yet. */
export async function reassess(tx: Tx, actor: string, id: string, now: Date, opts: { rematch?: boolean } = {}): Promise<BookingRow> {
  let b = view((await tx.query(`SELECT * FROM booking WHERE id = $1 FOR UPDATE`, [id])).rows[0]);
  if (!b.id) throw new WorkflowError('not_found', 'Not found.');
  if (b.status === 'pushed' || b.status === 'cancelled') return b;
  if (!b.client_id && (opts.rematch ?? true) && b.client_name) {
    const cands = await matchClient(tx, { name: b.client_name });
    // Only a number that is the client's own is trusted without a person: a similar name is a candidate, shown and chosen.
    const certain = cands.find((c) => c.level === 'certain');
    if (certain) { await tx.query(`UPDATE booking SET client_id = $2, client_candidates = '[]' WHERE id = $1`, [id, certain.client.id]); }
    else await tx.query(`UPDATE booking SET client_candidates = $2 WHERE id = $1`, [id, JSON.stringify(cands)]);
    b = view((await tx.query(`SELECT * FROM booking WHERE id = $1`, [id])).rows[0]);
  }
  const missing = missingFor(b);
  const status = missing.length ? 'needs_info' : 'ready';
  const msg = askMessage(b, missing, await companyName(tx), b.consignee_name ? 'Sir/Madam' : 'Sir/Madam');
  // A question already sent (asked_at) is kept as it was; a changed list gets a fresh draft.
  // (Only what the CLIENT owes decides this: a person choosing the client does not make them answer again.)
  const owed = (l: Missing[]) => JSON.stringify(l.filter((x) => x.who === 'client').map((x) => x.field));
  const keep = b.missing_message?.asked_at && owed(b.missing) === owed(missing) ? b.missing_message : msg;
  await tx.query(`UPDATE booking SET missing = $2, status = $3, missing_message = $4, updated_at = now() WHERE id = $1`, [id, JSON.stringify(missing), status, keep ? JSON.stringify(keep) : null]);
  if (b.status !== status) await event(tx, id, actor, 'status', status === 'ready' ? 'Everything needed is there: ready to book.' : `${missing.length} thing(s) still needed.`, { missing: missing.map((m) => m.field) });
  return view((await tx.query(`SELECT * FROM booking WHERE id = $1`, [id])).rows[0]);
}

export interface FromText { text: MailText; reader: JsonReader | null; now: Date }

/**
 * A booking from a mail (an Inbox item or a mail read live): the cargo and route read by the same reader Sales uses, the parties from the text, the client
 * matched. Creates the shipment file in the same step (native mode) so documents attach to it from the start.
 */
export async function createFromMail(tx: Tx, a: BookingActor, input: FromText & { itemId?: string | null }): Promise<BookingRow> {
  const { text, now } = input;
  if (input.itemId) {
    const have = (await tx.query(`SELECT id FROM booking WHERE source_item_id = $1 AND status <> 'cancelled'`, [input.itemId])).rows[0];
    if (have) throw new WorkflowError('conflict', 'A booking was already made from this mail.');
  }
  const tenantCountry = ((await tx.query(`SELECT country FROM tenant LIMIT 1`)).rows[0]?.country ?? 'QA').trim() as string;
  const full = `${text.subject}\n${text.body}`;
  const read = await readFields(text, { reader: input.reader, ports: await loadPortIndex(tx), tenantCountry, today: now });
  const f = read?.fields ?? {};
  const parties = parseParties(full);
  const nums = parseNumbers(full);
  const fromAddr = text.from?.toLowerCase() ?? null;
  const clientName = parties.shipper ?? (f as { customer_name?: string | null }).customer_name ?? text.fromName ?? null;
  const cands = clientName || fromAddr || nums.cr || nums.tax ? await matchClient(tx, { name: clientName, cr: nums.cr, tax: nums.tax, email: fromAddr }) : [];
  // A CR or tax number settles it. A known address does too, unless the mail names another company (then a person chooses).
  const certain = cands.find((c) => c.level === 'certain' || (c.level === 'strong' && c.reasons.some((r) => r.startsWith('known address')) && (!clientName || c.reasons.some((r) => r.startsWith('name') || r === 'same name'))));
  const reference = await nextReference(tx, 'BK', now);
  const shipment = (await tx.query(
    `INSERT INTO shipment (tenant_id, reference, direction, mode, origin_country, destination_country) VALUES (app_current_tenant(), $1, $2, $3, $4, $5) RETURNING id`,
    [reference, f.direction ?? null, f.mode ?? null, f.origin_country ?? null, f.destination_country ?? null])).rows[0].id as string;
  if (a.userId) await addParticipant(tx, { shipmentId: shipment, userId: a.userId, source: 'creator', actor: a.label });
  const b = (await tx.query(
    `INSERT INTO booking (tenant_id, reference, client_id, client_name, client_candidates, shipper_name, consignee_name, notify_name, direction, mode, origin_country, origin_port, destination_country, destination_port,
       incoterm, commodity, container_type, container_count, packages, weight_kg, volume_cbm, ready_date, source_item_id, shipment_id, assignee_user_id, created_by)
     VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24, $25) RETURNING id`,
    [reference, certain?.client.id ?? null, clientName, JSON.stringify(certain ? [] : cands), parties.shipper, parties.consignee, parties.notify, f.direction ?? null, f.mode ?? null, f.origin_country ?? null, f.origin_port ?? null,
      f.destination_country ?? null, f.destination_port ?? null, f.incoterm ?? null, f.commodity ?? null, f.container_type ?? null, f.container_count ?? null, nums.packages, f.weight_kg ?? null, f.volume_cbm ?? null,
      f.ready_date ?? null, input.itemId ?? null, shipment, a.userId, a.label])).rows[0].id as string;
  await event(tx, b, a.label, 'created', `Booking ${reference} started from ${input.itemId ? 'an Inbox item' : 'a mail'}${certain ? `; client ${certain.client.name} matched by ${certain.reasons[0]}` : ''}.`, { read_by: read?.read_by ?? null, from: fromAddr });
  if (certain && fromAddr) await learnContact(tx, certain.client.id, fromAddr);
  await audit(tx, { actor: a.label, action: 'booking.created', entity: 'booking', entityId: b, data: { reference, source_item_id: input.itemId ?? null } });
  return reassess(tx, a.label, b, now, { rematch: false });
}

export async function createManual(tx: Tx, a: BookingActor, fields: BookingFields, now: Date): Promise<BookingRow> {
  const reference = await nextReference(tx, 'BK', now);
  const shipment = (await tx.query(`INSERT INTO shipment (tenant_id, reference, direction, mode, origin_country, destination_country) VALUES (app_current_tenant(), $1, $2, $3, $4, $5) RETURNING id`,
    [reference, fields.direction ?? null, fields.mode ?? null, fields.origin_country ?? null, fields.destination_country ?? null])).rows[0].id as string;
  if (a.userId) await addParticipant(tx, { shipmentId: shipment, userId: a.userId, source: 'creator', actor: a.label });
  const id = (await tx.query(`INSERT INTO booking (tenant_id, reference, shipment_id, assignee_user_id, created_by) VALUES (app_current_tenant(), $1, $2, $3, $4) RETURNING id`, [reference, shipment, a.userId, a.label])).rows[0].id as string;
  await event(tx, id, a.label, 'created', `Booking ${reference} started by hand.`);
  await audit(tx, { actor: a.label, action: 'booking.created', entity: 'booking', entityId: id, data: { reference, manual: true } });
  return Object.keys(fields).length ? update(tx, a, id, fields, now) : reassess(tx, a.label, id, now);
}

export async function update(tx: Tx, a: BookingActor, id: string, fields: BookingFields, now: Date): Promise<BookingRow> {
  const cur = view((await tx.query(`SELECT * FROM booking WHERE id = $1 FOR UPDATE`, [id])).rows[0] ?? {});
  if (!cur.id) throw new WorkflowError('not_found', 'Not found.');
  if (cur.status === 'pushed' || cur.status === 'cancelled') throw new WorkflowError('conflict', cur.status === 'pushed' ? 'This booking was already pushed; change it in the TMS.' : 'This booking is cancelled.');
  const keys = EDITABLE.filter((k) => k in fields && fields[k] !== (cur as unknown as Record<string, unknown>)[k]);
  if (!keys.length) return reassess(tx, a.label, id, now);
  const clean = (k: string, v: unknown) => (v === '' ? null : v);
  await tx.query(`UPDATE booking SET ${keys.map((k, i) => `${k} = $${i + 2}`).join(', ')}, updated_at = now() WHERE id = $1`, [id, ...keys.map((k) => clean(k, fields[k]))]);
  if (keys.some((k) => ['direction', 'mode', 'origin_country', 'destination_country'].includes(k)) && cur.shipment_id) {
    await tx.query(`UPDATE shipment SET direction = $2, mode = $3, origin_country = $4, destination_country = $5 WHERE id = $1`,
      [cur.shipment_id, fields.direction ?? cur.direction, fields.mode ?? cur.mode, fields.origin_country ?? cur.origin_country, fields.destination_country ?? cur.destination_country]);
  }
  await event(tx, id, a.label, 'edited', `Changed ${keys.join(', ')}.`, Object.fromEntries(keys.map((k) => [k, { from: (cur as unknown as Record<string, unknown>)[k], to: fields[k] }])));
  await audit(tx, { actor: a.label, action: 'booking.updated', entity: 'booking', entityId: id, data: { keys } });
  return reassess(tx, a.label, id, now, { rematch: keys.includes('client_name') });
}

/** A person chooses which client this is (one of the candidates, or a client they create from the details). */
export async function chooseClient(tx: Tx, a: BookingActor, id: string, choice: { clientId: string } | { create: { name: string; cr_no?: string | null; tax_no?: string | null; domain?: string | null } }, now: Date): Promise<BookingRow> {
  let clientId: string;
  if ('clientId' in choice) {
    if (!(await tx.query(`SELECT 1 FROM client WHERE id = $1 AND merged_into IS NULL`, [choice.clientId])).rows[0]) throw new WorkflowError('not_found', 'That client does not exist.');
    clientId = choice.clientId;
  } else {
    clientId = (await createClient(tx, a.label, { name: choice.create.name, cr_no: choice.create.cr_no, tax_no: choice.create.tax_no, domains: choice.create.domain ? [choice.create.domain] : [] })).id;
  }
  await tx.query(`UPDATE booking SET client_id = $2, client_candidates = '[]', updated_at = now() WHERE id = $1 AND status NOT IN ('pushed', 'cancelled')`, [id, clientId]);
  const name = (await tx.query(`SELECT name FROM client WHERE id = $1`, [clientId])).rows[0].name as string;
  await event(tx, id, a.label, 'client', `Client set to ${name}.`, { client_id: clientId });
  const mail = ((await tx.query(`SELECT data->>'from' AS f FROM booking_event WHERE booking_id = $1 AND kind = 'created' ORDER BY at LIMIT 1`, [id])).rows[0]?.f as string | null | undefined) ?? undefined;
  await learnContact(tx, clientId, mail);
  return reassess(tx, a.label, id, now, { rematch: false });
}

/** The person sent (or will send) the drafted question: the booking waits on the client. */
export async function markAsked(tx: Tx, a: BookingActor, id: string): Promise<BookingRow> {
  const b = view((await tx.query(`SELECT * FROM booking WHERE id = $1 FOR UPDATE`, [id])).rows[0] ?? {});
  if (!b.id) throw new WorkflowError('not_found', 'Not found.');
  if (b.status !== 'needs_info' || !b.missing_message) throw new WorkflowError('conflict', 'There is no question to the client waiting.');
  await tx.query(`UPDATE booking SET missing_message = missing_message || jsonb_build_object('asked_at', now()::text) WHERE id = $1`, [id]);
  await event(tx, id, a.label, 'asked', 'The questions were sent to the client; waiting for their answer.');
  return view((await tx.query(`SELECT * FROM booking WHERE id = $1`, [id])).rows[0]);
}

export async function cancel(tx: Tx, a: BookingActor, id: string, reason: string): Promise<void> {
  const r = await tx.query(`UPDATE booking SET status = 'cancelled', updated_at = now() WHERE id = $1 AND status NOT IN ('pushed', 'cancelled') RETURNING id`, [id]);
  if (!r.rowCount) throw new WorkflowError('conflict', 'This booking cannot be cancelled now.');
  await event(tx, id, a.label, 'cancelled', `Cancelled: ${reason.slice(0, 300)}`);
  await audit(tx, { actor: a.label, action: 'booking.cancelled', entity: 'booking', entityId: id, data: { reason } });
}

export type Tab = 'to_review' | 'waiting_client' | 'ready';
/** Brief tabs: To review (a person has something to do), Waiting on client (all that is missing is theirs and they were asked), Ready to book. */
export async function listBookings(tx: Tx, tab: Tab | 'all' = 'all'): Promise<Array<BookingRow & { tab: Tab | 'done' }>> {
  const rows = (await tx.query(`SELECT b.*, c.name AS client_matched FROM booking b LEFT JOIN client c ON c.id = b.client_id WHERE b.status <> 'cancelled' ORDER BY b.created_at DESC LIMIT 300`)).rows;
  const out = rows.map((r) => {
    const b = view(r);
    const waitingOnClient = b.status === 'needs_info' && b.missing.length > 0 && b.missing.every((m) => m.who === 'client') && !!b.missing_message?.asked_at;
    const t: Tab | 'done' = b.status === 'pushed' ? 'done' : b.status === 'ready' ? 'ready' : waitingOnClient ? 'waiting_client' : 'to_review';
    return { ...b, client_name: (r.client_matched as string | null) ?? b.client_name, tab: t };
  });
  return tab === 'all' ? out : out.filter((b) => b.tab === tab);
}
export async function getBooking(tx: Tx, id: string) {
  const r = (await tx.query(`SELECT b.*, c.name AS client_matched FROM booking b LEFT JOIN client c ON c.id = b.client_id WHERE b.id = $1`, [id])).rows[0];
  if (!r) return null;
  const lines = (await tx.query(`SELECT line_no, description, hs_code, packages, gross_kg, net_kg, volume_cbm, dimensions FROM booking_line WHERE booking_id = $1 ORDER BY line_no`, [id])).rows;
  const events = (await tx.query(`SELECT kind, summary, actor, at FROM booking_event WHERE booking_id = $1 ORDER BY at, id`, [id])).rows;
  const pushes = (await tx.query(`SELECT id, adapter, status, attempts, next_attempt_at, last_error, external_ref, created_at FROM tms_push WHERE booking_id = $1 ORDER BY created_at DESC`, [id])).rows;
  const b = view(r);
  return { booking: { ...b, client_matched: (r.client_matched as string | null) ?? null }, lines, events, pushes };
}

/** Cargo lines from the packing list read on the booking's file (v2 line groups when there are, else the totals). Replaces earlier lines. */
export async function linesFromPackingList(tx: Tx, a: BookingActor, id: string, now: Date): Promise<number> {
  const b = view((await tx.query(`SELECT * FROM booking WHERE id = $1`, [id])).rows[0] ?? {});
  if (!b.id || !b.shipment_id) throw new WorkflowError('not_found', 'Not found.');
  const rows = (await tx.query(
    `SELECT f.path, f.value_raw AS raw FROM extracted_field f JOIN document_version v ON v.id = f.document_version_id JOIN document d ON d.id = v.document_id
     WHERE d.shipment_id = $1 AND d.doc_type = 'packing_list' AND f.superseded_at IS NULL`, [b.shipment_id])).rows as Array<{ path: string; raw: string | null }>;
  if (!rows.length) return 0;
  const num = (s: string | null | undefined) => { const m = (s ?? '').replace(/,/g, '').match(/-?\d+(?:\.\d+)?/); return m ? Number(m[0]) : null; };
  const by = new Map<number, Record<string, string | null>>();
  for (const r of rows) { const m = /^packing\.lines\[(\d+)\]\.([a-z_]+)$/.exec(r.path); if (m) (by.get(Number(m[1])) ?? by.set(Number(m[1]), {}).get(Number(m[1]))!)[m[2]!] = r.raw; }
  await tx.query(`DELETE FROM booking_line WHERE booking_id = $1`, [id]);
  let n = 0;
  for (const [, l] of [...by].sort((x, y) => x[0] - y[0])) {
    await tx.query(`INSERT INTO booking_line (tenant_id, booking_id, line_no, description, hs_code, packages, gross_kg, net_kg) VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7)`,
      [id, ++n, l.description ?? null, l.hs_code ?? null, num(l.packages), num(l.gross_weight_kg), num(l.net_weight_kg)]);
  }
  const total = (p: string) => num(rows.find((r) => r.path === p)?.raw);
  const patch: BookingFields = {};
  if (!b.packages && total('cargo.package_count')) patch.packages = total('cargo.package_count');
  if (!b.weight_kg && total('cargo.gross_weight_kg')) patch.weight_kg = total('cargo.gross_weight_kg');
  if (!b.volume_cbm && total('cargo.volume_cbm')) patch.volume_cbm = total('cargo.volume_cbm');
  await event(tx, id, a.label, 'packing_list', n ? `Read ${n} cargo line(s) from the packing list.` : 'Read the totals from the packing list.');
  if (Object.keys(patch).length) await update(tx, a, id, patch, now); else await reassess(tx, a.label, id, now);
  return n;
}

/**
 * A customer accepted a quotation: the booking is made from the job and the quotation, once (a second acceptance finds the first). It reuses the job's shipment file if there is
 * one. It starts as a draft for a person to review, with whatever the job lacks listed as missing; nothing is pushed anywhere until a person approves the push (ApprovalGate).
 */
export async function createFromQuote(tx: Tx, a: BookingActor, job: Record<string, any>, quote: { id: string; sell_amount: number; currency: string }, now: Date): Promise<BookingRow> {
  const have = (await tx.query(`SELECT * FROM booking WHERE customer_quote_id = $1 AND status <> 'cancelled'`, [quote.id])).rows[0];
  if (have) return view(have);
  const reference = await nextReference(tx, 'BK', now);
  const shipment = job.shipment_id ?? (await tx.query(`INSERT INTO shipment (tenant_id, reference, direction, mode, origin_country, destination_country) VALUES (app_current_tenant(), $1, $2, $3, $4, $5) RETURNING id`,
    [reference, job.direction ?? null, job.mode ?? null, job.origin_country ?? null, job.destination_country ?? null])).rows[0].id as string;
  if (a.userId) await addParticipant(tx, { shipmentId: shipment, userId: a.userId, source: 'creator', actor: a.label }).catch(() => undefined);
  const id = (await tx.query(`INSERT INTO booking (tenant_id, reference, shipment_id, assignee_user_id, created_by, job_id, customer_quote_id) VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6) RETURNING id`,
    [reference, shipment, a.userId, a.label, job.id, quote.id])).rows[0].id as string;
  await event(tx, id, a.label, 'created', `Booking ${reference} made because the customer accepted the quotation (${quote.sell_amount} ${quote.currency}) on job ${job.reference}.`);
  await audit(tx, { actor: a.label, action: 'booking.created', entity: 'booking', entityId: id, data: { reference, from_quote: quote.id, job: job.id } });
  if (Array.isArray(job.pieces) && job.pieces.length) await tx.query(`UPDATE booking SET pieces = $2 WHERE id = $1`, [id, JSON.stringify(job.pieces)]);
  const dayStr = (v: unknown) => (v instanceof Date ? `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, '0')}-${String(v.getDate()).padStart(2, '0')}` : v ? String(v).slice(0, 10) : null);
  return update(tx, a, id, {
    client_name: job.customer_name ?? null, direction: job.direction ?? null, mode: job.mode ?? null, origin_country: job.origin_country ?? null, origin_port: job.origin_port ?? null,
    destination_country: job.destination_country ?? null, destination_port: job.destination_port ?? null, incoterm: job.incoterm ?? null, commodity: job.commodity ?? null,
    container_type: job.container_type ?? null, container_count: job.container_count ?? null, weight_kg: job.weight_kg == null ? null : Number(job.weight_kg), volume_cbm: job.volume_cbm == null ? null : Number(job.volume_cbm), ready_date: dayStr(job.ready_date),
  }, now);
}
