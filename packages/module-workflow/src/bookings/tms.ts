import { createHash } from 'node:crypto';
import type { Tx } from '@marsa/db';
import { audit, requireGrant, type ApprovalGrant } from '@marsa/kernel';
import { WorkflowError } from '../jobs.ts';
import { getBooking, type BookingActor, type BookingRow } from './booking.ts';

/**
 * Pushing a booking to the company's TMS, or to a file. Every adapter's `pushBooking` takes an ApprovalGrant and checks it before it does anything
 * (apps/api/test/approval-gate.unit.test.ts looks at the source). A push is idempotent (one row per booking and exact content), is tried three times
 * with a short backoff on the one approval, and then dead-lettered: the booking shows "Sync failed" and a person presses Retry, which is a new approval.
 * Secrets are never stored or logged: settings name an environment variable, and the logs hide the headers.
 *
 *   native     MARSA is the system of record: the booking is booked, and its shipment file is what the rest of MARSA works on.
 *   file       a JSON and a CSV of the booking, for a TMS that imports files; nothing leaves MARSA.
 *   rest       POSTs the booking as JSON to the company's own endpoint, with an Idempotency-Key.
 *   cargowise  POSTs an XML message to the customer's CargoWise eAdaptor. The XML message itself comes from the customer's CargoWise test environment
 *              (docs/reference/EXTERNAL_DEPENDENCIES.md): it is a template with {{placeholders}}, because MARSA does not invent another company's schema.
 */
export interface BookingPayload {
  reference: string; client: string | null; shipper: string | null; consignee: string | null; notify: string | null; direction: string | null; mode: string | null;
  origin: { country: string | null; port: string | null }; destination: { country: string | null; port: string | null }; incoterm: string | null; commodity: string | null;
  containers: { type: string | null; count: number | null }; packages: number | null; weight_kg: number | null; volume_cbm: number | null; ready_date: string | null;
  lines: Array<{ line_no: number; description: string | null; hs_code: string | null; packages: number | null; gross_kg: number | null; net_kg: number | null; volume_cbm: number | null }>;
}
export interface PushResult { externalRef: string; request: string; response: string }
export interface TmsSettings { url?: string; secret_env?: string; header?: string; template?: string; username_env?: string; password_env?: string; enterprise?: string; server?: string; company?: string }

export class TmsError extends Error {
  constructor(readonly code: 'not_configured' | 'rejected' | 'unreachable' | 'unsafe_target', message: string, readonly transient = false) { super(message); }
}

export const payloadOf = (b: BookingRow, lines: BookingPayload['lines']): BookingPayload => ({
  reference: b.reference, client: b.client_name, shipper: b.shipper_name, consignee: b.consignee_name, notify: b.notify_name, direction: b.direction, mode: b.mode,
  origin: { country: b.origin_country, port: b.origin_port }, destination: { country: b.destination_country, port: b.destination_port }, incoterm: b.incoterm, commodity: b.commodity,
  containers: { type: b.container_type, count: b.container_count }, packages: b.packages, weight_kg: b.weight_kg, volume_cbm: b.volume_cbm, ready_date: b.ready_date, lines,
});
export const payloadHash = (p: BookingPayload) => createHash('sha256').update(JSON.stringify(p)).digest('hex');

const csv = (p: BookingPayload) => {
  const q = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const head = ['reference', 'client', 'shipper', 'consignee', 'mode', 'origin', 'destination', 'incoterm', 'commodity', 'packages', 'weight_kg', 'volume_cbm', 'ready_date'];
  const row = [p.reference, p.client, p.shipper, p.consignee, p.mode, [p.origin.port, p.origin.country].filter(Boolean).join(', '), [p.destination.port, p.destination.country].filter(Boolean).join(', '), p.incoterm, p.commodity, p.packages, p.weight_kg, p.volume_cbm, p.ready_date];
  const lines = ['', 'line_no,description,hs_code,packages,gross_kg,net_kg,volume_cbm', ...p.lines.map((l) => [l.line_no, l.description, l.hs_code, l.packages, l.gross_kg, l.net_kg, l.volume_cbm].map(q).join(','))];
  return [head.join(','), row.map(q).join(','), ...lines].join('\n');
};
export const xmlEscape = (s: unknown) => String(s ?? '').replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' })[c]!);
export function fillTemplate(template: string, p: BookingPayload): string {
  const flat: Record<string, unknown> = { reference: p.reference, client: p.client, shipper: p.shipper, consignee: p.consignee, notify: p.notify, direction: p.direction, mode: p.mode,
    origin_country: p.origin.country, origin_port: p.origin.port, destination_country: p.destination.country, destination_port: p.destination.port, incoterm: p.incoterm, commodity: p.commodity,
    container_type: p.containers.type, container_count: p.containers.count, packages: p.packages, weight_kg: p.weight_kg, volume_cbm: p.volume_cbm, ready_date: p.ready_date };
  const unknown = [...template.matchAll(/\{\{\s*([a-z_]+)\s*\}\}/g)].map((m) => m[1]!).filter((k) => !(k in flat));
  if (unknown.length) throw new TmsError('not_configured', `The template uses placeholders MARSA does not have: ${[...new Set(unknown)].join(', ')}.`);
  return template.replace(/\{\{\s*([a-z_]+)\s*\}\}/g, (_m, k: string) => xmlEscape(flat[k]));
}

/** A company's own endpoint must be https and public, unless an operator set TMS_ALLOW_PRIVATE=1 for a test. No redirects are followed. */
export function checkTarget(raw: string | undefined, env: NodeJS.ProcessEnv = process.env): URL {
  if (!raw) throw new TmsError('not_configured', 'No endpoint is set for this adapter.');
  let u: URL;
  try { u = new URL(raw); } catch { throw new TmsError('not_configured', 'The endpoint is not a web address.'); }
  const priv = /^(localhost|127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|0\.|\[?::1\]?$|.*\.local$|.*\.internal$)/i.test(u.hostname);
  if (env.TMS_ALLOW_PRIVATE !== '1' && (u.protocol !== 'https:' || priv)) throw new TmsError('unsafe_target', 'The endpoint must be an https address on the internet.');
  return u;
}
export const secret = (name: string | undefined, env: NodeJS.ProcessEnv) => { const v = name ? env[name] : undefined; if (name && !v) throw new TmsError('not_configured', `The environment variable ${name} is not set.`); return v; };
export const redact = (s: string) => s.replace(/(authorization|x-api-key|api[-_]?key|token|password)\s*[:=][^\r\n]*/gi, '$1: ***');

export interface TmsAdapter { readonly id: 'native' | 'file' | 'rest' | 'cargowise'; pushBooking(grant: ApprovalGrant, payload: BookingPayload, idempotencyKey: string): Promise<PushResult> }

export class NativeAdapter implements TmsAdapter {
  readonly id = 'native' as const;
  async pushBooking(grant: ApprovalGrant, payload: BookingPayload, _idempotencyKey: string): Promise<PushResult> {
    requireGrant(grant, ['tms_push']);
    return { externalRef: payload.reference, request: `native: ${payload.reference}`, response: 'The booking is the shipment file in MARSA.' };
  }
}
export class FileExportAdapter implements TmsAdapter {
  readonly id = 'file' as const;
  async pushBooking(grant: ApprovalGrant, payload: BookingPayload, idempotencyKey: string): Promise<PushResult> {
    requireGrant(grant, ['tms_push']);
    const text = csv(payload);
    return { externalRef: `file:${idempotencyKey.slice(-8)}`, request: JSON.stringify(payload, null, 2), response: text };
  }
}
export class RestAdapter implements TmsAdapter {
  readonly id = 'rest' as const;
  constructor(private readonly s: TmsSettings, private readonly env: NodeJS.ProcessEnv = process.env, private readonly doFetch: typeof fetch = fetch) {}
  async pushBooking(grant: ApprovalGrant, payload: BookingPayload, idempotencyKey: string): Promise<PushResult> {
    requireGrant(grant, ['tms_push']);
    const url = checkTarget(this.s.url, this.env);
    const key = secret(this.s.secret_env, this.env);
    const body = JSON.stringify(payload);
    return send(this.doFetch, url, { 'content-type': 'application/json', 'idempotency-key': idempotencyKey, ...(key ? { [this.s.header ?? 'authorization']: this.s.header ? key : `Bearer ${key}` } : {}) }, body, payload.reference);
  }
}
export class CargoWiseAdapter implements TmsAdapter {
  readonly id = 'cargowise' as const;
  constructor(private readonly s: TmsSettings, private readonly env: NodeJS.ProcessEnv = process.env, private readonly doFetch: typeof fetch = fetch) {}
  async pushBooking(grant: ApprovalGrant, payload: BookingPayload, idempotencyKey: string): Promise<PushResult> {
    requireGrant(grant, ['tms_push']);
    if (!this.s.template) throw new TmsError('not_configured', 'CargoWise needs the XML message from the customer\'s CargoWise test environment (see docs/reference/EXTERNAL_DEPENDENCIES.md). None is set.');
    const url = checkTarget(this.s.url, this.env);
    const user = secret(this.s.username_env, this.env), pass = secret(this.s.password_env, this.env);
    const xml = fillTemplate(this.s.template, payload);
    return send(this.doFetch, url, { 'content-type': 'application/xml', 'idempotency-key': idempotencyKey, ...(user && pass ? { authorization: `Basic ${Buffer.from(`${user}:${pass}`).toString('base64')}` } : {}) }, xml, payload.reference);
  }
}
export async function send(doFetch: typeof fetch, url: URL, headers: Record<string, string>, body: string, reference: string): Promise<PushResult> {
  const request = redact(`POST ${url.origin}${url.pathname}\n${Object.entries(headers).map(([k, v]) => `${k}: ${/auth|key|token/i.test(k) ? '***' : v}`).join('\n')}\n\n${body}`);
  let res: Response;
  try { res = await doFetch(url, { method: 'POST', headers, body, redirect: 'error', signal: AbortSignal.timeout(15_000) }); } catch (e) { throw new TmsError('unreachable', `Could not reach the endpoint: ${String((e as Error).message).slice(0, 120)}`, true); }
  const text = (await res.text().catch(() => '')).slice(0, 4000);
  if (res.status >= 500 || res.status === 429) throw new TmsError('unreachable', `The endpoint answered ${res.status}.`, true);
  if (!res.ok) throw new TmsError('rejected', `The endpoint refused the booking (${res.status}): ${redact(text).slice(0, 200)}`);
  const ref = (() => { try { const j = JSON.parse(text) as Record<string, unknown>; return String(j.id ?? j.reference ?? j.shipment_id ?? '') || null; } catch { return /<(?:ShipmentNumber|Reference|Key)>([^<]+)</.exec(text)?.[1] ?? null; } })();
  return { externalRef: ref ?? reference, request, response: redact(`${res.status}\n${text}`) };
}

export const adapterFor = (kind: string, s: TmsSettings, env: NodeJS.ProcessEnv = process.env, doFetch: typeof fetch = fetch): TmsAdapter => {
  switch (kind) {
    case 'file': return new FileExportAdapter();
    case 'rest': return new RestAdapter(s, env, doFetch);
    case 'cargowise': return new CargoWiseAdapter(s, env, doFetch);
    default: return new NativeAdapter();
  }
};

export const BACKOFF_MS = [0, 2_000, 5_000];

/**
 * A person approved this exact booking: push it. Idempotent: the same content is never pushed twice (a sent push is returned as it was). Tried up to three
 * times with a short backoff on that one approval; if it still fails the push is dead-lettered and a person presses Retry (a new approval).
 * `sleep` is injectable so tests do not wait.
 */
export async function pushApprovedBooking(tx: Tx, a: BookingActor, bookingId: string, adapter: TmsAdapter, grant: ApprovalGrant, o: { sleep?: (ms: number) => Promise<void>; approvalId?: string | null } = {}): Promise<{ status: 'sent' | 'dead'; externalRef: string | null; error: string | null; attempts: number }> {
  const got = await getBooking(tx, bookingId);
  if (!got) throw new WorkflowError('not_found', 'Not found.');
  const b = got.booking;
  if (b.status === 'cancelled') throw new WorkflowError('conflict', 'This booking is cancelled.');
  if (b.status !== 'ready' && !(b.status === 'pushed' && got.pushes.some((p) => p.status === 'dead'))) throw new WorkflowError('conflict', b.status === 'pushed' ? 'This booking was already pushed.' : 'This booking is not ready to book: something is still missing.');
  const payload = payloadOf(b, got.lines.map((l) => ({ line_no: l.line_no, description: l.description, hs_code: l.hs_code, packages: l.packages, gross_kg: l.gross_kg == null ? null : Number(l.gross_kg), net_kg: l.net_kg == null ? null : Number(l.net_kg), volume_cbm: l.volume_cbm == null ? null : Number(l.volume_cbm) })));
  const hash = payloadHash(payload);
  const key = `booking:${bookingId}:${adapter.id}:${hash}`;
  const existing = (await tx.query(`SELECT id, status, external_ref, last_error, attempts FROM tms_push WHERE idempotency_key = $1 FOR UPDATE`, [key])).rows[0];
  if (existing?.status === 'sent') return { status: 'sent', externalRef: existing.external_ref, error: null, attempts: existing.attempts };
  const id = existing?.id as string | undefined ?? (await tx.query(
    `INSERT INTO tms_push (tenant_id, booking_id, adapter, idempotency_key, approved_by, approval_id, payload_hash) VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6) RETURNING id`,
    [bookingId, adapter.id, key, a.label, o.approvalId ?? null, hash])).rows[0].id as string;
  await tx.query(`UPDATE tms_push SET status = 'queued', approved_by = $2, approval_id = COALESCE($3, approval_id), updated_at = now() WHERE id = $1`, [id, a.label, o.approvalId ?? null]);
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  let attempts = existing?.attempts ?? 0, lastError = '';
  for (const wait of BACKOFF_MS) {
    if (wait) await sleep(wait);
    attempts++;
    try {
      const r = await adapter.pushBooking(grant, payload, key);
      await tx.query(`UPDATE tms_push SET status = 'sent', attempts = $2, request_log = $3, response_log = $4, external_ref = $5, last_error = NULL, next_attempt_at = NULL, updated_at = now() WHERE id = $1`, [id, attempts, r.request, r.response, r.externalRef]);
      await tx.query(`UPDATE booking SET status = 'pushed', external_ref = $2, pushed_at = now(), updated_at = now() WHERE id = $1`, [bookingId, r.externalRef]);
      await tx.query(`INSERT INTO booking_event (tenant_id, booking_id, kind, summary, actor, data) VALUES (app_current_tenant(), $1, 'pushed', $2, $3, $4)`, [bookingId, `Booked through ${adapter.id}: ${r.externalRef}.`, a.label, JSON.stringify({ adapter: adapter.id, push_id: id })]);
      await audit(tx, { actor: a.label, action: 'booking.pushed', entity: 'booking', entityId: bookingId, data: { adapter: adapter.id, external_ref: r.externalRef, payload_hash: hash } });
      return { status: 'sent', externalRef: r.externalRef, error: null, attempts };
    } catch (e) {
      lastError = e instanceof TmsError ? e.message : String((e as Error).message ?? e).slice(0, 200);
      await tx.query(`UPDATE tms_push SET status = 'failed', attempts = $2, last_error = $3, updated_at = now() WHERE id = $1`, [id, attempts, lastError]);
      if (!(e instanceof TmsError) || !e.transient) break; // a refusal or a missing setting will not get better by waiting
    }
  }
  await tx.query(`UPDATE tms_push SET status = 'dead', updated_at = now() WHERE id = $1`, [id]);
  await tx.query(`INSERT INTO booking_event (tenant_id, booking_id, kind, summary, actor, data) VALUES (app_current_tenant(), $1, 'push_failed', $2, $3, $4)`, [bookingId, `Sync failed: ${lastError}`, a.label, JSON.stringify({ adapter: adapter.id, push_id: id })]);
  await audit(tx, { actor: a.label, action: 'booking.push_failed', entity: 'booking', entityId: bookingId, data: { adapter: adapter.id, error: lastError } });
  return { status: 'dead', externalRef: null, error: lastError, attempts };
}

export async function tmsSettings(tx: Tx): Promise<{ adapter: string; settings: TmsSettings }> {
  const r = (await tx.query(`SELECT adapter, settings FROM tms_config`)).rows[0];
  return { adapter: (r?.adapter as string | undefined) ?? 'native', settings: (r?.settings as TmsSettings | undefined) ?? {} };
}
export async function setTmsSettings(tx: Tx, actor: string, adapter: string, settings: TmsSettings): Promise<void> {
  // Secrets are never stored: only the NAME of an environment variable. A value that looks like a secret is refused.
  for (const k of ['secret_env', 'username_env', 'password_env'] as const) if (settings[k] && !/^[A-Z][A-Z0-9_]{2,60}$/.test(settings[k]!)) throw new WorkflowError('invalid', `${k} must be the NAME of an environment variable (capitals and underscores), never the secret itself.`);
  await tx.query(`INSERT INTO tms_config (tenant_id, adapter, settings, updated_by) VALUES (app_current_tenant(), $1, $2, $3) ON CONFLICT (tenant_id) DO UPDATE SET adapter = EXCLUDED.adapter, settings = EXCLUDED.settings, updated_by = EXCLUDED.updated_by, updated_at = now()`, [adapter, JSON.stringify(settings), actor]);
  await audit(tx, { actor, action: 'tms.configured', entity: 'tenant', entityId: null, data: { adapter, keys: Object.keys(settings) } });
}
