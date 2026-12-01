import type { Tx } from '@marsa/db';
import { audit } from '@marsa/kernel';
import { addCharge } from './charges.ts';
import { addEvent, dischargePortOf, jobRow, lockJob, setStage, WorkflowError, type Actor, type JobRow } from './jobs.ts';
import { EMAIL_RE, parseCsv, round2 } from './sales/text.ts';
import { companyName, companyZone, fmtDeadline, loadLine, marginFor, rankFor } from './sales/sourcing.ts';
import { composeFromTemplates, type Composed } from './email-templates/engine.ts';
import { senderVars } from './email-templates/sender.ts';

/**
 * Transport: trucks, port appointments, delivery, the empty container's return. When a released job reaches Transport:
 *   - the delivery order opens; the customer is asked (a DRAFT, reminded every 2 days, up to 3 times) where and when to deliver;
 *   - once there is an address, every haulier that serves the port and the area is asked for a price (DRAFTS), the replies are read
 *     and compared at the deadline, and a person books the one they choose (the booking is a DRAFT too);
 *   - the booking, once sent, becomes charges for Accounts (what the haulier charges, and the customer re-billed with the company's margin);
 *   - the port appointment, proof of delivery and the empty container's return are recorded by the person who did them, and the
 *     return date is watched.
 * Nothing here sends: a person sends every message.
 */

export const TRANSPORT_AUTOMATION: Actor = { label: 'service:transport-automation', userId: null, role: 'staff', functions: ['transport'] };
export const HAULAGE_WAIT_HOURS = 24;
export const DELIVERY_CHASE_DAYS = 2;
export const MAX_DELIVERY_CHASES = 3;

export interface OrderRow {
  id: string; job_id: string; status: 'planning' | 'haulier_requested' | 'compared' | 'booked' | 'appointment' | 'in_delivery' | 'delivered' | 'returned';
  pickup_port: string | null; delivery_address: string | null; delivery_area: string | null; contact_name: string | null; contact_phone: string | null; delivery_date: string | null;
  equipment: string | null; haulage_deadline: Date | null; selected_quote_id: string | null; haulier_id: string | null;
  appointment_at: Date | null; appointment_ref: string | null; gate_pass_ref: string | null; delivered_at: Date | null; pod_note: string | null;
  empty_depot: string | null; empty_return_by: string | null; empty_returned_at: Date | null;
}

const dateStr = (v: unknown): string | null => (v ? (v instanceof Date ? `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, '0')}-${String(v.getDate()).padStart(2, '0')}` : String(v).slice(0, 10)) : null);
const fixOrder = (r: Record<string, unknown>): OrderRow => ({ ...(r as unknown as OrderRow), delivery_date: dateStr(r.delivery_date), empty_return_by: dateStr(r.empty_return_by) });

export async function getOrder(tx: Tx, jobId: string): Promise<OrderRow | null> {
  const r = (await tx.query(`SELECT * FROM transport_order WHERE job_id = $1`, [jobId])).rows[0];
  return r ? fixOrder(r) : null;
}

/** Where a truck collects when the order has no pickup port: the SEA discharge port (the country is only added while it is the destination). */
const pickupFallback = (job: JobRow): string => { const d = dischargePortOf(job); return d && d !== job.destination_port ? d : place(job.destination_country, job.destination_port); };

async function ensureOrder(tx: Tx, job: JobRow): Promise<OrderRow> {
  const equipment = job.container_count ? `${job.container_count} × ${job.container_type ?? 'container'}` : job.mode === 'LCL' ? 'LCL' : null;
  // The truck collects from where the sea journey ends (the last sea or air leg's discharge port); the job's destination is where it delivers, which can be in another country. With no legs saved, the old rule.
  const sea = (await tx.query(`SELECT l.discharge_port FROM shipment_leg l JOIN job j ON j.shipment_id = l.shipment_id WHERE j.id = $1 AND l.mode IN ('sea', 'air') AND l.discharge_port IS NOT NULL ORDER BY l.sequence DESC LIMIT 1`, [job.id])).rows[0]?.discharge_port as string | undefined;
  await tx.query(`INSERT INTO transport_order (tenant_id, job_id, pickup_port, equipment) VALUES (app_current_tenant(), $1, $2, $3) ON CONFLICT DO NOTHING`, [job.id, sea ?? dischargePortOf(job), equipment]);
  return (await getOrder(tx, job.id))!;
}

async function noteOnce(tx: Tx, jobId: string, kind: string, summary: string): Promise<boolean> {
  const last = (await tx.query(`SELECT summary FROM job_event WHERE job_id = $1 AND kind = $2 ORDER BY created_at DESC LIMIT 1`, [jobId, kind])).rows[0];
  if (last?.summary === summary) return false;
  await addEvent(tx, jobId, { department: 'transport', kind, actor: TRANSPORT_AUTOMATION.label, summary });
  return true;
}

// ── hauliers ──

export interface HaulierRow { haulier: string; emails: string[]; country: string | null; port: string; area: string | null; equipment: string | null; line: number }

/** CSV columns: haulier, email(s), country, port, area, equipment. One row is one place a haulier collects from and the area it delivers to. */
export function parseHaulierCsv(text: string): { rows: HaulierRow[]; problems: Array<{ line: number; message: string }> } {
  const grid = parseCsv(text);
  const problems: Array<{ line: number; message: string }> = [];
  if (grid.length < 2) return { rows: [], problems: [{ line: 1, message: 'The file has no rows. The first row must be the column names.' }] };
  const header = grid[0]!.map((h) => h.toLowerCase().trim());
  const col = (...names: string[]) => header.findIndex((h) => names.includes(h));
  const idx = { name: col('haulier', 'trucker', 'company', 'name', 'partner'), email: col('email', 'emails', 'contact'), country: col('country'), port: col('port', 'pickup port', 'collect from'), area: col('area', 'delivers to', 'zone', 'city'), equip: col('equipment', 'truck', 'container', 'type') };
  for (const [k, label] of [['name', 'haulier'], ['email', 'email'], ['port', 'port']] as const) if (idx[k] < 0) problems.push({ line: 1, message: `Missing a “${label}” column.` });
  if (problems.length) return { rows: [], problems };
  const rows: HaulierRow[] = [];
  grid.slice(1).forEach((cells, i) => {
    const line = i + 2;
    const g = (n: number) => (n >= 0 ? (cells[n] ?? '').trim() : '');
    const emails = g(idx.email).split(/[;\s,|]+/).map((e) => e.toLowerCase()).filter(Boolean);
    if (!g(idx.name)) return void problems.push({ line, message: 'No haulier name.' });
    const bad = emails.find((e) => !EMAIL_RE.test(e));
    if (!emails.length || bad) return void problems.push({ line, message: bad ? `“${bad}” is not an email address.` : `${g(idx.name)}: no email address.` });
    if (!g(idx.port)) return void problems.push({ line, message: `${g(idx.name)}: no port.` });
    rows.push({ haulier: g(idx.name), emails, country: g(idx.country).slice(0, 2).toUpperCase() || null, port: g(idx.port), area: g(idx.area) || null, equipment: g(idx.equip) || null, line });
  });
  return { rows, problems };
}

export const HAULIER_TEMPLATE_CSV = ['haulier,email,country,port,area,equipment', 'Al Safa Trucking,dispatch@alsafa.example,QA,Hamad,Doha,', 'Al Safa Trucking,dispatch@alsafa.example,QA,Hamad,Industrial Area,40HC', 'Gulf Haulage,"ops@gulfhaul.example;rates@gulfhaul.example",QA,Hamad,,', ''].join('\n');

export async function importHauliers(tx: Tx, rows: HaulierRow[], actor: string, skipped = 0) {
  const r = { hauliers_added: 0, areas_added: 0, rows_skipped: skipped };
  const ids = new Map<string, string>();
  for (const row of rows) {
    const key = row.haulier.toLowerCase();
    let id = ids.get(key);
    if (!id) {
      const ex = (await tx.query(`SELECT id, emails FROM freight_partner WHERE lower(btrim(name)) = $1`, [key])).rows[0];
      if (ex) { id = ex.id as string; const merged = [...new Set([...(ex.emails as string[]), ...row.emails])]; await tx.query(`UPDATE freight_partner SET emails = $2, kind = CASE WHEN kind = 'other' THEN 'haulier' ELSE kind END, updated_at = now() WHERE id = $1`, [id, merged]); }
      else { id = (await tx.query(`INSERT INTO freight_partner (tenant_id, name, kind, country, emails) VALUES (app_current_tenant(), $1, 'haulier', $2, $3) RETURNING id`, [row.haulier, row.country, row.emails])).rows[0].id as string; r.hauliers_added++; }
      ids.set(key, id);
    }
    r.areas_added += (await tx.query(`INSERT INTO haulier_area (tenant_id, partner_id, port, area, equipment) VALUES (app_current_tenant(), $1, $2, $3, $4) ON CONFLICT DO NOTHING`, [id, row.port, row.area, row.equipment])).rowCount ?? 0;
  }
  await audit(tx, { actor, action: 'hauliers.imported', entity: 'partner', entityId: null, data: { ...r } });
  return r;
}

export async function listHauliers(tx: Tx) {
  return (await tx.query(
    `SELECT p.id, p.name, p.emails, p.active, coalesce(json_agg(json_build_object('id', a.id, 'port', a.port, 'area', a.area, 'equipment', a.equipment) ORDER BY a.port) FILTER (WHERE a.id IS NOT NULL), '[]') AS areas
     FROM freight_partner p LEFT JOIN haulier_area a ON a.partner_id = p.id WHERE p.kind = 'haulier' GROUP BY p.id ORDER BY lower(p.name)`)).rows;
}

/** Active hauliers that collect from the port and deliver to the area, with the equipment (a blank in their row means "any"). */
export async function matchHauliers(tx: Tx, o: Pick<OrderRow, 'pickup_port' | 'delivery_area' | 'equipment'>): Promise<Array<{ id: string; name: string; emails: string[] }>> {
  return (await tx.query(
    `SELECT DISTINCT p.id, p.name, p.emails FROM freight_partner p JOIN haulier_area a ON a.partner_id = p.id
     WHERE p.active AND p.kind = 'haulier'
       AND ($1::text IS NULL OR lower(btrim(a.port)) = lower(btrim($1)))
       AND (a.area IS NULL OR lower($2) LIKE '%' || lower(btrim(a.area)) || '%')
       AND (a.equipment IS NULL OR $3::text IS NULL OR upper($3) LIKE '%' || upper(btrim(a.equipment)) || '%')
     ORDER BY p.name`, [o.pickup_port, o.delivery_area ?? '', o.equipment])).rows;
}

// ── messages ──

const place = (c: string | null, p: string | null) => [p, c].filter(Boolean).join(', ');
const fmtDay = (d: string | Date) => new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

export function deliveryRequestMessage(job: JobRow, company: string, round: number): { subject: string; body: string } {
  return {
    subject: `[${job.reference}] Delivery details needed`,
    body: [
      `Dear ${job.customer_name ?? 'Sir/Madam'},`, '',
      `Your shipment ${job.reference} has cleared customs and is ready to be delivered. To book the truck we need:`, '',
      '  - the full delivery address (and the area or city)', '  - a contact name and phone number at the site', '  - the date you want it delivered', '  - whether you have a forklift or need us to arrange unloading', '',
      round > 1 ? `This is our ${['', 'first', 'second', 'third'][round] ?? `${round}th`} reminder. Storage and container detention charges grow every day the cargo waits at the port.` : 'Storage and container detention charges grow every day the cargo waits at the port, so a quick answer saves you money.',
      `Please reply to this email, keeping ${job.reference} in the subject line.`, '', 'Best regards,', company,
    ].join('\n'),
  };
}

export function truckRequestMessage(job: JobRow, o: OrderRow, haulier: string, company: string, deadline: Date, zone: { zone: string; label: string }): { subject: string; body: string } {
  return {
    subject: `[${job.reference}] Truck request: ${o.pickup_port ?? 'port'} to ${o.delivery_area ?? 'delivery address'}`,
    body: [
      `Dear ${haulier} team,`, '', 'Please quote for this delivery:', '',
      `Collect from: ${o.pickup_port ?? pickupFallback(job)}`,
      `Deliver to: ${o.delivery_address ?? o.delivery_area}`,
      `Equipment: ${o.equipment ?? loadLine(job)}`,
      `Cargo: ${job.commodity ?? 'General cargo'}${job.weight_kg ? `, ${Number(job.weight_kg).toLocaleString('en-US')} kg` : ''}`,
      ...(o.delivery_date ? [`Delivery wanted: ${fmtDay(o.delivery_date)}`] : []), '',
      'Please give your all-in price and its currency (per truck or in total), whether waiting time and unloading are included, and the earliest you can collect.', '',
      `We would be grateful for your reply by ${fmtDeadline(deadline, zone)}. Please keep ${job.reference} in the subject line.`, '', 'Best regards,', company,
    ].join('\n'),
  };
}

/** The merge fields of a truck request to a haulier. */
export function truckRequestFields(job: JobRow, o: OrderRow, haulier: string, company: string, deadline: Date, zone: { zone: string; label: string }): Record<string, string | null> {
  return {
    job_number: job.reference, haulier_name: haulier, partner_name: haulier, company_name: company, pickup_port: o.pickup_port ?? 'port', delivery_area: o.delivery_area ?? 'delivery address',
    collect_from: o.pickup_port ?? pickupFallback(job), deliver_to: o.delivery_address ?? o.delivery_area, equipment: o.equipment ?? loadLine(job),
    cargo_summary: `${job.commodity ?? 'General cargo'}${job.weight_kg ? `, ${Number(job.weight_kg).toLocaleString('en-US')} kg` : ''}`,
    delivery_wanted: o.delivery_date ? `Delivery wanted: ${fmtDay(o.delivery_date)}` : null, reply_deadline: fmtDeadline(deadline, zone),
  };
}

/** The truck request as a draft: the sender's own template, else the company's, else the code's wording (truckRequestMessage). */
export async function composeTruckRequestEmail(tx: Tx, userId: string | null, job: JobRow, o: OrderRow, haulier: string, company: string, deadline: Date, zone: { zone: string; label: string }): Promise<Composed> {
  const sender = await senderVars(tx, userId);
  return composeFromTemplates(tx, { kind: 'truck_request', lang: 'en', userId, fallback: { en: () => truckRequestMessage(job, o, haulier, company, deadline, zone) }, vars: () => ({ ...truckRequestFields(job, o, haulier, company, deadline, zone), ...sender }) });
}

export function truckBookingMessage(job: JobRow, o: OrderRow, haulier: string, company: string, price: string): { subject: string; body: string } {
  return {
    subject: `[${job.reference}] Truck booking: ${o.pickup_port ?? 'port'} to ${o.delivery_area ?? 'delivery address'}`,
    body: [
      `Dear ${haulier} team,`, '', `Thank you for your quote. Please book this delivery at ${price}:`, '',
      `Our reference: ${job.reference}`, `Collect from: ${o.pickup_port ?? pickupFallback(job)}`, `Deliver to: ${o.delivery_address}`,
      `Contact on site: ${[o.contact_name, o.contact_phone].filter(Boolean).join(', ') || 'to follow'}`, `Equipment: ${o.equipment ?? loadLine(job)}`,
      ...(o.delivery_date ? [`Delivery wanted: ${fmtDay(o.delivery_date)}`] : []),
      ...(o.appointment_at ? [`Port appointment: ${new Date(o.appointment_at).toISOString().slice(0, 16).replace('T', ' ')} UTC${o.appointment_ref ? `, ref ${o.appointment_ref}` : ''}`] : []), '',
      'Please confirm the booking with the truck and driver details and the planned collection time.', '', 'Best regards,', company,
    ].join('\n'),
  };
}

// ── the person's inputs ──

async function inTransport(tx: Tx, actor: Actor, jobId: string) {
  const job = jobRow(await lockJob(tx, actor, jobId));
  if (job.current_department !== 'transport') throw new WorkflowError('invalid', 'This is done while the job is in Transport.');
  if (job.status !== 'open') throw new WorkflowError('conflict', 'This job is closed.');
  return { job, order: await ensureOrder(tx, job) };
}

export interface DeliveryDetails { address: string; area: string; contactName?: string | null; contactPhone?: string | null; deliveryDate?: string | null; equipment?: string | null; pickupPort?: string | null }

/** The delivery details (from the customer's reply, or a call). Saving them asks the hauliers for prices. */
export async function setDeliveryDetails(tx: Tx, actor: Actor, jobId: string, d: DeliveryDetails, now = new Date()): Promise<{ drafted: number; hauliers: string[] }> {
  const { job, order } = await inTransport(tx, actor, jobId);
  if (!d.address.trim() || !d.area.trim()) throw new WorkflowError('invalid', 'Enter the delivery address and the area or city.');
  if (d.deliveryDate && !/^\d{4}-\d{2}-\d{2}$/.test(d.deliveryDate)) throw new WorkflowError('invalid', 'Dates look like 2026-12-31.');
  if (['booked', 'appointment', 'in_delivery', 'delivered', 'returned'].includes(order.status)) throw new WorkflowError('conflict', 'The truck is already booked. Changes go to the haulier directly.');
  await tx.query(
    `UPDATE transport_order SET delivery_address = $2, delivery_area = $3, contact_name = $4, contact_phone = $5, delivery_date = $6, equipment = coalesce($7, equipment), pickup_port = coalesce($8, pickup_port), updated_at = now() WHERE job_id = $1`,
    [jobId, d.address.trim(), d.area.trim(), d.contactName?.trim() || null, d.contactPhone?.trim() || null, d.deliveryDate || null, d.equipment?.trim() || null, d.pickupPort?.trim() || null]);
  // The address is known now: the draft that asks the customer for it is no longer needed (a customer must not be asked for what we already hold).
  await tx.query(`UPDATE job_message SET status = 'cancelled' WHERE job_id = $1 AND kind = 'delivery_request' AND status = 'draft'`, [jobId]);
  await addEvent(tx, jobId, { department: 'transport', kind: 'transport.details', actor: actor.label, summary: `Delivery details recorded: ${d.address.trim()}${d.deliveryDate ? `, wanted ${fmtDay(d.deliveryDate)}` : ''}.` });
  return prepareHaulage(tx, actor, job.id, now);
}

/** One truck request per matching haulier, as drafts, with a deadline. Safe to repeat: a haulier already asked is not asked twice. */
export async function prepareHaulage(tx: Tx, actor: Actor, jobId: string, now = new Date()): Promise<{ drafted: number; hauliers: string[] }> {
  const { job, order } = await inTransport(tx, actor, jobId);
  if (!order.delivery_address || !order.delivery_area) throw new WorkflowError('invalid', 'Enter the delivery address first.');
  const hauliers = await matchHauliers(tx, order);
  if (!hauliers.length) {
    await noteOnce(tx, jobId, 'transport.no_hauliers', `No haulier on file collects from ${order.pickup_port ?? 'this port'} and delivers to ${order.delivery_area}. Add one on the Freight partners page, or arrange the truck yourself.`);
    return { drafted: 0, hauliers: [] };
  }
  const deadline = order.haulage_deadline && new Date(order.haulage_deadline) > now ? new Date(order.haulage_deadline) : new Date(now.getTime() + HAULAGE_WAIT_HOURS * 3_600_000);
  const [company, zone] = [await companyName(tx), await companyZone(tx)];
  const names: string[] = [];
  for (const h of hauliers) {
    const m = await composeTruckRequestEmail(tx, actor.userId ?? null, job, order, h.name, company, deadline, zone);
    const r = await tx.query(
      `INSERT INTO job_message (tenant_id, job_id, kind, partner_id, to_addrs, cc_addrs, subject, body, created_by, spec) VALUES (app_current_tenant(), $1, 'truck_request', $2, $3, $4, $5, $6, $7, $8)
       ON CONFLICT (tenant_id, job_id, partner_id) WHERE kind = 'truck_request' AND status IN ('draft', 'sending', 'sent') DO NOTHING`,
      [jobId, h.id, h.emails, m.defaultCc, m.subject, m.body, actor.label, JSON.stringify({ template: m.used, ...(m.empty.length ? { blocked_fields: m.empty } : {}) })]);
    if (r.rowCount) names.push(h.name);
  }
  if (names.length) {
    await tx.query(`UPDATE transport_order SET status = CASE WHEN status = 'planning' THEN 'haulier_requested' ELSE status END, haulage_deadline = $2, updated_at = now() WHERE job_id = $1`, [jobId, deadline]);
    await addEvent(tx, jobId, { department: 'transport', kind: 'transport.drafted', actor: actor.label, summary: `Prepared ${names.length} truck request${names.length === 1 ? '' : 's'} (${names.join(', ')}). Review and send them. Replies are collected until ${fmtDeadline(deadline, zone)}.` });
  }
  return { drafted: names.length, hauliers: names };
}

/** Compare the haulage prices that came in and suggest the cheapest. Called at the deadline, when everyone has answered, or by a person. */
export async function closeHaulage(tx: Tx, actor: Actor, jobId: string, reason: 'deadline' | 'all_answered' | 'manual', now = new Date()) {
  const { job, order } = await inTransport(tx, actor, jobId);
  if (!['haulier_requested', 'compared'].includes(order.status)) throw new WorkflowError('conflict', 'No haulage prices are being collected.');
  const { ranked, best, currency } = await rankFor(tx, { ...job, ready_date: null, required_by: null } as JobRow, now, 'haulage');
  await tx.query(`UPDATE transport_order SET status = 'compared', selected_quote_id = $2, updated_at = now() WHERE job_id = $1`, [jobId, best?.stored.id ?? null]);
  const why = reason === 'deadline' ? 'The deadline passed.' : reason === 'all_answered' ? 'Every haulier has answered.' : 'Compared on request.';
  await addEvent(tx, jobId, { department: 'transport', kind: 'transport.compared', actor: actor.label,
    summary: best ? `${why} ${ranked.length} haulage price${ranked.length === 1 ? '' : 's'} compared. Cheapest: ${best.stored.partner_name}, ${currency} ${best.converted}. Book it, or choose another.` : `${why} ${ranked.length ? 'No price is usable.' : 'No price has come in.'} Ask again or arrange the truck yourself.` });
  return { best, received: ranked.length };
}

export async function selectHaulage(tx: Tx, actor: Actor, jobId: string, quoteId: string) {
  const { order } = await inTransport(tx, actor, jobId);
  if (!['compared', 'haulier_requested'].includes(order.status)) throw new WorkflowError('conflict', 'The truck is already booked.');
  const q = (await tx.query(`SELECT p.name FROM partner_quote q JOIN freight_partner p ON p.id = q.partner_id WHERE q.id = $1 AND q.job_id = $2 AND q.purpose = 'haulage'`, [quoteId, jobId])).rows[0];
  if (!q) throw new WorkflowError('not_found', 'No such haulage price on this job.');
  await tx.query(`UPDATE transport_order SET selected_quote_id = $2, status = 'compared', updated_at = now() WHERE job_id = $1`, [jobId, quoteId]);
  await addEvent(tx, jobId, { department: 'transport', kind: 'transport.selected', actor: actor.label, summary: `Chose ${q.name} for the delivery.` });
}

/** Drafts the booking to the chosen haulier. Sending it (a person's click) commits the money. */
export async function bookHaulier(tx: Tx, actor: Actor, jobId: string): Promise<string> {
  const { job, order } = await inTransport(tx, actor, jobId);
  if (!order.selected_quote_id) throw new WorkflowError('invalid', 'Choose a haulage price first.');
  if (!['compared', 'haulier_requested'].includes(order.status)) throw new WorkflowError('conflict', 'The truck is already booked.');
  const q = (await tx.query(`SELECT q.currency, q.unit_amount, q.unit, p.id AS partner_id, p.name, p.emails FROM partner_quote q JOIN freight_partner p ON p.id = q.partner_id WHERE q.id = $1`, [order.selected_quote_id])).rows[0];
  const price = `${q.currency.trim()} ${Number(q.unit_amount).toLocaleString('en-US')} ${q.unit === 'per_container' ? 'per container' : q.unit === 'per_cbm' ? 'per cbm' : 'all-in'}`;
  const m = truckBookingMessage(job, order, q.name, await companyName(tx), price);
  const r = await tx.query(`INSERT INTO job_message (tenant_id, job_id, kind, partner_id, to_addrs, subject, body, created_by) VALUES (app_current_tenant(), $1, 'truck_booking', $2, $3, $4, $5, $6) ON CONFLICT DO NOTHING RETURNING id`, [jobId, q.partner_id, q.emails, m.subject, m.body, actor.label]);
  if (!r.rowCount) throw new WorkflowError('conflict', 'A booking is already drafted.');
  await tx.query(`UPDATE transport_order SET haulier_id = $2, updated_at = now() WHERE job_id = $1`, [jobId, q.partner_id]);
  // One haulier is chosen: truck requests still waiting as drafts to the others must not go out any more.
  await tx.query(`UPDATE job_message SET status = 'cancelled' WHERE job_id = $1 AND kind = 'truck_request' AND status = 'draft'`, [jobId]);
  await addEvent(tx, jobId, { department: 'transport', kind: 'transport.booking_drafted', actor: actor.label, summary: `Booking to ${q.name} drafted (${price}). Review it and send it.` });
  return r.rows[0].id as string;
}

/** After the booking was sent: the haulier is booked and the money is committed. What the haulier charges is a cost; the customer is re-billed with the company's margin. */
export async function onTruckBookingSent(tx: Tx, actor: Actor, jobId: string): Promise<void> {
  const order = (await getOrder(tx, jobId))!;
  const q = order.selected_quote_id ? (await tx.query(`SELECT q.currency, q.total_amount, p.name FROM partner_quote q JOIN freight_partner p ON p.id = q.partner_id WHERE q.id = $1`, [order.selected_quote_id])).rows[0] : null;
  await tx.query(`UPDATE transport_order SET status = 'booked', updated_at = now() WHERE job_id = $1 AND status IN ('compared', 'haulier_requested', 'planning')`, [jobId]);
  if (!q) return;
  const cost = Number(q.total_amount);
  const cur = q.currency.trim();
  const margin = await marginFor(tx, jobId); // the margin Sales confirmed for this shipment, else the company default
  const customer = (await tx.query(`SELECT customer_name FROM job WHERE id = $1`, [jobId])).rows[0]?.customer_name ?? null;
  await addCharge(tx, jobId, { kind: 'transport', direction: 'payable', description: `Haulage, ${q.name}`, counterparty: q.name, amount: cost, currency: cur, dept: 'transport', sourceRef: `haulage:${order.id}`, by: actor.label });
  await addCharge(tx, jobId, { kind: 'transport', direction: 'receivable', description: 'Delivery by truck', counterparty: customer, amount: round2(cost * (1 + margin / 100)), currency: cur, dept: 'transport', sourceRef: `haulage-rebill:${order.id}`, by: actor.label });
}

export async function recordAppointment(tx: Tx, actor: Actor, jobId: string, a: { at: string; ref?: string | null; gatePass?: string | null }) {
  const { order } = await inTransport(tx, actor, jobId);
  const at = new Date(a.at);
  if (Number.isNaN(at.getTime())) throw new WorkflowError('invalid', 'Enter the date and time of the port appointment.');
  if (!['booked', 'appointment'].includes(order.status)) throw new WorkflowError('conflict', 'Book the truck first.');
  await tx.query(`UPDATE transport_order SET status = 'appointment', appointment_at = $2, appointment_ref = $3, gate_pass_ref = $4, updated_at = now() WHERE job_id = $1`, [jobId, at, a.ref?.trim() || null, a.gatePass?.trim() || null]);
  await setStage(tx, actor, jobId, 'port_appointment', `appointment ${at.toISOString().slice(0, 16).replace('T', ' ')} UTC${a.ref ? `, ref ${a.ref}` : ''}`);
}

export async function recordTruckLeft(tx: Tx, actor: Actor, jobId: string) {
  const { order } = await inTransport(tx, actor, jobId);
  if (!['booked', 'appointment', 'in_delivery'].includes(order.status)) throw new WorkflowError('conflict', 'Book the truck first.');
  await tx.query(`UPDATE transport_order SET status = 'in_delivery', updated_at = now() WHERE job_id = $1`, [jobId]);
  await setStage(tx, actor, jobId, 'in_delivery', 'the truck is on the road');
}

/** Delivered, with proof of delivery. Sets when and where the empty container has to go back. */
export async function recordDelivered(tx: Tx, actor: Actor, jobId: string, a: { note: string; emptyDepot?: string | null; emptyReturnBy?: string | null }) {
  const { order } = await inTransport(tx, actor, jobId);
  if (!['in_delivery', 'appointment', 'booked'].includes(order.status)) throw new WorkflowError('conflict', 'Record that the truck left first.');
  if (!a.note.trim()) throw new WorkflowError('invalid', 'Say who signed for it, or attach the proof of delivery to the shipment and note it here.');
  if (a.emptyReturnBy && !/^\d{4}-\d{2}-\d{2}$/.test(a.emptyReturnBy)) throw new WorkflowError('invalid', 'Dates look like 2026-12-31.');
  await tx.query(`UPDATE transport_order SET status = 'delivered', delivered_at = now(), pod_note = $2, empty_depot = $3, empty_return_by = $4, updated_at = now() WHERE job_id = $1`, [jobId, a.note.trim().slice(0, 500), a.emptyDepot?.trim() || null, a.emptyReturnBy || null]);
  await setStage(tx, actor, jobId, 'delivered', a.note.trim().slice(0, 150));
}

export async function recordEmptyReturned(tx: Tx, actor: Actor, jobId: string) {
  const { order } = await inTransport(tx, actor, jobId);
  if (order.status !== 'delivered') throw new WorkflowError('conflict', 'Record the delivery first.');
  await tx.query(`UPDATE transport_order SET status = 'returned', empty_returned_at = now(), updated_at = now() WHERE job_id = $1`, [jobId]);
  await setStage(tx, actor, jobId, 'empty_return', 'the empty container is back at the depot');
}

// ── the timer ──

/** One look at one job in Transport. Returns what it did. */
export async function transportTick(tx: Tx, jobId: string, now = new Date()): Promise<string[]> {
  const did: string[] = [];
  const job = await lockJob(tx, TRANSPORT_AUTOMATION, jobId).then(jobRow).catch(() => null);
  if (!job || job.current_department !== 'transport' || job.status !== 'open') return did;
  let order = await ensureOrder(tx, job);
  const A = TRANSPORT_AUTOMATION;

  if (order.status === 'planning' && (!order.delivery_address || !order.delivery_area)) {
    const open = (await tx.query(`SELECT 1 FROM job_message WHERE job_id = $1 AND kind = 'delivery_request' AND status IN ('draft', 'sending')`, [jobId])).rows[0];
    const sent = (await tx.query(`SELECT sent_at, replied_at FROM job_message WHERE job_id = $1 AND kind = 'delivery_request' AND status = 'sent' ORDER BY sent_at DESC`, [jobId])).rows;
    const due = !sent.length || now.getTime() >= new Date(sent[0].replied_at ?? sent[0].sent_at).getTime() + DELIVERY_CHASE_DAYS * 86_400_000;
    if (!open && sent.length >= MAX_DELIVERY_CHASES) { if (await noteOnce(tx, jobId, 'transport.chase_limit', 'Asked 3 times for the delivery details. Please call the customer.')) did.push('noted the limit'); }
    else if (!open && due) {
      const m = deliveryRequestMessage(job, await companyName(tx), sent.length + 1);
      const r = await tx.query(`INSERT INTO job_message (tenant_id, job_id, kind, to_addrs, subject, body, created_by) VALUES (app_current_tenant(), $1, 'delivery_request', $2, $3, $4, $5) ON CONFLICT DO NOTHING`, [jobId, job.customer_email ? [job.customer_email] : [], m.subject, m.body, A.label]);
      if (r.rowCount) { await addEvent(tx, jobId, { department: 'transport', kind: 'transport.delivery_drafted', actor: A.label, summary: `The delivery address is not known. A ${sent.length ? 'reminder' : 'request'} to the customer is drafted${job.customer_email ? '' : ' (no customer email on the job: add one)'}. Review it and send it.` }); did.push('drafted delivery request'); }
    }
  } else if (order.status === 'planning') {
    const n = (await prepareHaulage(tx, A, jobId, now)).drafted;
    if (n) did.push(`drafted ${n} truck request${n === 1 ? '' : 's'}`);
  }
  if (order.status === 'haulier_requested') {
    const open = (await tx.query(`SELECT count(*)::int AS n FROM job_message WHERE job_id = $1 AND kind = 'truck_request' AND status = 'sent' AND replied_at IS NULL`, [jobId])).rows[0].n as number;
    const sentAny = (await tx.query(`SELECT 1 FROM job_message WHERE job_id = $1 AND kind = 'truck_request' AND status = 'sent' LIMIT 1`, [jobId])).rows[0];
    if (sentAny && (open === 0 || (order.haulage_deadline && new Date(order.haulage_deadline) <= now))) { await closeHaulage(tx, A, jobId, open === 0 ? 'all_answered' : 'deadline', now); did.push('compared haulage prices'); }
  }
  order = (await getOrder(tx, jobId))!;
  if (order.empty_return_by && !order.empty_returned_at) {
    const days = Math.ceil((Date.parse(order.empty_return_by) - now.getTime()) / 86_400_000);
    if (days <= 2) {
      const t = days < 0 ? `The empty container was due back on ${fmtDay(order.empty_return_by)}: detention charges are running. Return it${order.empty_depot ? ` to ${order.empty_depot}` : ''}.` : `The empty container is due back on ${fmtDay(order.empty_return_by)} (${days} day${days === 1 ? '' : 's'} left).`;
      if (await noteOnce(tx, jobId, 'transport.empty_due', t)) did.push('warned about the empty return');
    }
  }
  if (order.appointment_at && order.status === 'appointment' && new Date(order.appointment_at).getTime() - now.getTime() < 86_400_000 && new Date(order.appointment_at) > now) {
    if (await noteOnce(tx, jobId, 'transport.appointment_soon', `The port appointment is within 24 hours (${new Date(order.appointment_at).toISOString().slice(0, 16).replace('T', ' ')} UTC${order.appointment_ref ? `, ref ${order.appointment_ref}` : ''}).`)) did.push('reminded of the appointment');
  }
  if (did.length) await audit(tx, { actor: A.label, action: 'transport.tick', entity: 'job', entityId: jobId, data: { did } });
  return did;
}
