import type { Tx } from '@marsa/db';
import { audit } from '@marsa/kernel';
import { checkTarget, redact, secret, send, TmsError } from '../bookings/tms.ts';
import { createJob, WorkflowError, type Actor } from '../jobs.ts';
import { parseCsv } from '../sales/text.ts';
import { firstStage } from '../stages.ts';
import { applyFieldWrites, HUB_FIELDS, type FieldWrite } from './fields.ts';

/**
 * Connections to the company's TMS / ERP, and what comes in from them. Three adapters:
 *   file       CSV (or a spreadsheet saved as CSV) a person uploads, in a documented column format that the company maps; and a CSV of what MARSA produced
 *   rest       the company's own endpoint, GET for records and POST for what MARSA writes, with a field mapping
 *   cargowise  eAdaptor-style XML: a query message in, shipment records out, mapped by tag name. The real message comes from the customer's CargoWise test environment
 *              (docs/EXTERNAL_DEPENDENCIES.md); until credentials exist the adapter refuses ("not connected").
 * Secrets are never stored: settings name an environment variable. A sync is idempotent (the TMS's own id is kept), records are written under the source rules (fields.ts) and every one is
 * audit-logged. Inbound data keeps flowing whatever modules the company has: a licence never decides which job data is visible.
 */
export const HUB_ACTOR: Actor = { label: 'service:hub', userId: null, role: 'staff', functions: ['sales', 'documentation', 'operations', 'customs', 'transport', 'accounts'] };
export const ADAPTERS = ['file', 'rest', 'cargowise'] as const;
export type AdapterKind = (typeof ADAPTERS)[number];

export interface Mapping {
  /** The external field that holds the TMS's own id for the job. */
  id?: string;
  /** Where the list of records is (a dotted path in the JSON, or the XML element name). Empty: the answer itself is the list. */
  list?: string;
  /** MARSA field to external field (dotted path, or XML tag). Only fields of the job record. */
  fields?: Record<string, string>;
  /** REST: the query parameter that carries "changes since". */
  since_param?: string;
}
export interface ConnSettings { url?: string; secret_env?: string; header?: string; username_env?: string; password_env?: string; query_template?: string; push_url?: string; push_template?: string }
export interface Connection { auto_approve_by: string | null; id: string; name: string; adapter: AdapterKind; settings: ConnSettings; mapping: Mapping; auto_approve: string[]; entry_department: string; enabled: boolean; status: string; last_sync_at: string | null; last_error: string | null }

const row = (r: Record<string, any>): Connection => ({ id: r.id, name: r.name, adapter: r.adapter, settings: r.settings ?? {}, mapping: r.mapping ?? {}, auto_approve: r.auto_approve ?? [], auto_approve_by: r.auto_approve_by ?? null, entry_department: r.entry_department, enabled: r.enabled, status: r.status, last_sync_at: r.last_sync_at ? new Date(r.last_sync_at).toISOString() : null, last_error: r.last_error });
export async function listConnections(tx: Tx): Promise<Connection[]> { return (await tx.query(`SELECT * FROM hub_connection ORDER BY created_at`)).rows.map(row); }
export async function getConnection(tx: Tx, id: string): Promise<Connection> {
  const r = (await tx.query(`SELECT * FROM hub_connection WHERE id = $1`, [id])).rows[0];
  if (!r) throw new WorkflowError('not_found', 'Not found.');
  return row(r);
}

/** Money and customs fields are never let go without a person: the Owner can only name the groups that carry status. */
export const AUTO_APPROVABLE = ['status'] as const;
export function checkConnection(i: { name: string; adapter: string; mapping?: Mapping; autoApprove?: string[] }): void {
  if (i.name.trim().length < 2) throw new WorkflowError('invalid', 'Name the connection.');
  if (!(ADAPTERS as readonly string[]).includes(i.adapter)) throw new WorkflowError('invalid', 'The adapter is file, rest or cargowise.');
  for (const f of Object.keys(i.mapping?.fields ?? {})) if (!HUB_FIELDS[f]) throw new WorkflowError('invalid', `“${f}” is not a field of the job record.`);
  for (const g of i.autoApprove ?? []) if (!(AUTO_APPROVABLE as readonly string[]).includes(g)) throw new WorkflowError('invalid', `“${g}” always needs a person's approval: money and customs fields are never sent on their own.`);
}
export async function saveConnection(tx: Tx, actor: string, i: { id?: string; name: string; adapter: AdapterKind; settings?: ConnSettings; mapping?: Mapping; autoApprove?: string[]; entryDepartment?: string; enabled?: boolean }): Promise<string> {
  checkConnection(i);
  const auto = i.autoApprove ?? [];
  const vals = [i.name.trim(), i.adapter, JSON.stringify(i.settings ?? {}), JSON.stringify(i.mapping ?? {}), auto, i.entryDepartment ?? 'sales', i.enabled ?? true, auto.length ? actor : null];
  const id = i.id
    ? (await tx.query(`UPDATE hub_connection SET name = $2, adapter = $3, settings = $4, mapping = $5, auto_approve = $6, entry_department = $7, enabled = $8, auto_approve_by = $9 WHERE id = $1 RETURNING id`, [i.id, ...vals])).rows[0]?.id
    : (await tx.query(`INSERT INTO hub_connection (tenant_id, name, adapter, settings, mapping, auto_approve, entry_department, enabled, auto_approve_by, created_by) VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`, [...vals, actor])).rows[0].id;
  if (!id) throw new WorkflowError('not_found', 'Not found.');
  await audit(tx, { actor, action: i.id ? 'hub.connection_changed' : 'hub.connection_created', entity: 'hub_connection', entityId: id, data: { adapter: i.adapter, mapping: i.mapping ?? {}, auto_approve: i.autoApprove ?? [], entry_department: i.entryDepartment ?? 'sales' } });
  return id as string;
}

// ───────────────────────── reading records ─────────────────────────
export const getPath = (o: unknown, path: string): unknown => path.split('.').reduce<unknown>((a, k) => (a && typeof a === 'object' ? (a as Record<string, unknown>)[k] : undefined), o);
export interface Raw { [k: string]: unknown }
export interface Mapped { externalId: string | null; fields: Record<string, unknown>; raw: Raw }

/** Pure: a raw record to the job record's fields, by the company's mapping. Only mapped fields come through. */
export function mapRecord(raw: Raw, m: Mapping): Mapped {
  const fields: Record<string, unknown> = {};
  for (const [f, path] of Object.entries(m.fields ?? {})) { const v = getPath(raw, path); if (v !== undefined && v !== null && v !== '') fields[f] = v; }
  const id = m.id ? getPath(raw, m.id) : undefined;
  return { externalId: id === undefined || id === null || id === '' ? null : String(id), fields, raw };
}

/** CSV with a header row to records. Documented format: one row per job, one column per external field; the company maps columns to job fields. */
export function csvRecords(text: string): Raw[] {
  const [head, ...rows] = parseCsv(text);
  if (!head) return [];
  return rows.filter((r) => r.some((c) => c.trim())).map((r) => Object.fromEntries(head.map((h, i) => [h.trim(), (r[i] ?? '').trim()])));
}

/** One level of XML: every <tag>…</tag> becomes a record, its child elements become fields (child text only). The adapter is for eAdaptor-style messages, not arbitrary XML. */
export function xmlRecords(xml: string, tag: string): Raw[] {
  const out: Raw[] = [];
  for (const m of xml.matchAll(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, 'g'))) {
    const rec: Raw = {};
    for (const c of m[1]!.matchAll(/<([A-Za-z_][\w.-]*)(?:\s[^>]*)?>([^<]*)<\/\1>/g)) rec[c[1]!] = c[2]!.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&').trim();
    out.push(rec);
  }
  return out;
}

export interface PullCtx { env: NodeJS.ProcessEnv; fetch: typeof fetch; now: Date; text?: string; since?: Date | null }
/** The adapter's records. Refuses with TmsError('not_configured') until it is set up; never guesses. */
export async function fetchRecords(c: Connection, ctx: PullCtx): Promise<Raw[]> {
  if (c.adapter === 'file') {
    if (ctx.text === undefined) throw new TmsError('not_configured', 'A file connection reads the file a person uploads.');
    return csvRecords(ctx.text);
  }
  const url = checkTarget(c.settings.url, ctx.env);
  const key = secret(c.settings.secret_env, ctx.env);
  if (c.adapter === 'rest') {
    if (c.mapping.since_param && ctx.since) url.searchParams.set(c.mapping.since_param, ctx.since.toISOString());
    let res: Response;
    try { res = await ctx.fetch(url, { headers: { accept: 'application/json', ...(key ? { [c.settings.header ?? 'authorization']: c.settings.header ? key : `Bearer ${key}` } : {}) }, redirect: 'error', signal: AbortSignal.timeout(15_000) }); }
    catch (e) { throw new TmsError('unreachable', `Could not reach the endpoint: ${String((e as Error).message).slice(0, 100)}`, true); }
    const text = (await res.text().catch(() => '')).slice(0, 2_000_000);
    if (res.status >= 500 || res.status === 429) throw new TmsError('unreachable', `The endpoint answered ${res.status}.`, true);
    if (!res.ok) throw new TmsError('rejected', `The endpoint refused the request (${res.status}): ${redact(text).slice(0, 200)}`);
    let j: unknown;
    try { j = JSON.parse(text); } catch { throw new TmsError('rejected', 'The endpoint did not answer with JSON.'); }
    const list = c.mapping.list ? getPath(j, c.mapping.list) : j;
    if (!Array.isArray(list)) throw new TmsError('rejected', 'The answer has no list of records where the mapping says.');
    return list as Raw[];
  }
  // cargowise
  if (!c.settings.query_template) throw new TmsError('not_configured', 'CargoWise needs the XML query message from the customer\'s CargoWise test environment (see docs/EXTERNAL_DEPENDENCIES.md). None is set.');
  const user = secret(c.settings.username_env, ctx.env), pass = secret(c.settings.password_env, ctx.env);
  const body = c.settings.query_template.replace(/\{\{\s*since\s*\}\}/g, ctx.since ? ctx.since.toISOString() : '');
  const r = await send(ctx.fetch, url, { 'content-type': 'application/xml', ...(user && pass ? { authorization: `Basic ${Buffer.from(`${user}:${pass}`).toString('base64')}` } : {}) }, body, 'query');
  return xmlRecords(r.response.replace(/^\d+\n/, ''), c.mapping.list || 'Shipment');
}

/** What the mapping makes of some records, without writing anything (the test run before saving). */
export const previewMapping = (records: Raw[], m: Mapping, limit = 5) => records.slice(0, limit).map((r) => { const x = mapRecord(r, m); return { external_id: x.externalId, fields: x.fields, problems: [...(x.externalId ? [] : ['no id found where the mapping says']), ...(Object.keys(x.fields).length ? [] : ['no mapped field has a value'])] }; });

// ───────────────────────── writing them into the job record ─────────────────────────
export interface PullResult { records: number; created: number; updated: number; conflicts: number; applied: number; skipped: number }

async function log(tx: Tx, connectionId: string, jobId: string | null, direction: 'in' | 'out', fields: unknown[], result: string, error?: string | null) {
  await tx.query(`INSERT INTO hub_sync_log (tenant_id, connection_id, direction, job_id, fields, result, error) VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6)`, [connectionId, direction, jobId, JSON.stringify(fields), result, error ?? null]);
}
export const writeSyncLog = log;

/** Writes the mapped records into the job record: a known TMS id updates its job, a new one makes a job in the connection's entry department. Idempotent. */
export async function ingestRecords(tx: Tx, c: Connection, records: Raw[], now: Date): Promise<PullResult> {
  const res: PullResult = { records: records.length, created: 0, updated: 0, conflicts: 0, applied: 0, skipped: 0 };
  for (const raw of records) {
    const m = mapRecord(raw, c.mapping);
    if (!m.externalId) { res.skipped++; continue; }
    const ref = (await tx.query(`SELECT job_id FROM hub_external_ref WHERE connection_id = $1 AND entity = 'job' AND external_id = $2`, [c.id, m.externalId])).rows[0];
    let jobId = ref?.job_id as string | undefined;
    if (!jobId) {
      if (!Object.keys(m.fields).length) { res.skipped++; continue; }
      const job = await createJob(tx, HUB_ACTOR, {}, { source: 'manual', now });
      jobId = job.id;
      if (c.entry_department !== 'sales') await tx.query(`UPDATE job SET current_department = $2, stage = $3 WHERE id = $1`, [jobId, c.entry_department, firstStage(c.entry_department as never)]);
      await tx.query(`INSERT INTO hub_external_ref (tenant_id, connection_id, entity, external_id, job_id) VALUES (app_current_tenant(), $1, 'job', $2, $3)`, [c.id, m.externalId, jobId]);
      res.created++;
    } else res.updated++;
    const writes: FieldWrite[] = Object.entries(m.fields).map(([field, value]) => ({ field, value, source: { kind: 'tms', ref: c.id, evidence: { adapter: c.adapter, external_id: m.externalId } } }));
    const w = await applyFieldWrites(tx, 'service:hub', jobId, writes);
    res.applied += w.applied.length; res.conflicts += w.conflicts.length;
    await log(tx, c.id, jobId, 'in', [...w.applied.map((f) => ({ field: f, result: 'applied' })), ...w.conflicts.map((f) => ({ field: f, result: 'conflict' }))], w.conflicts.length ? 'conflict' : 'ok');
  }
  await tx.query(`UPDATE hub_connection SET status = 'connected', last_sync_at = $2, last_error = NULL WHERE id = $1`, [c.id, now]);
  await audit(tx, { actor: 'service:hub', action: 'hub.sync_in', entity: 'hub_connection', entityId: c.id, data: res as unknown as Record<string, unknown> });
  return res;
}

/** One pull: fetch, write, record the outcome. A failure marks the connection and is reported, never thrown at the caller of the schedule. */
export async function pullConnection(tx: Tx, c: Connection, ctx: PullCtx): Promise<PullResult | { error: string }> {
  try {
    const records = await fetchRecords(c, ctx);
    return await ingestRecords(tx, c, records, ctx.now);
  } catch (e) {
    const msg = e instanceof TmsError || e instanceof WorkflowError ? e.message : `Sync failed: ${String((e as Error).message).slice(0, 160)}`;
    await tx.query(`UPDATE hub_connection SET status = 'error', last_error = $2 WHERE id = $1`, [c.id, msg]);
    await log(tx, c.id, null, 'in', [], 'failed', msg);
    return { error: msg };
  }
}
