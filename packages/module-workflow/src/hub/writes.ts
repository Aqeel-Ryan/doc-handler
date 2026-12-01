import { createHash } from 'node:crypto';
import type { Tx } from '@marsa/db';
import { ApprovalError, ApprovalGate, audit, dbEntitlements, pgApprovalStore, requireGrant, type ApprovalGrant, type ModuleName } from '@marsa/kernel';
import { checkTarget, redact, secret, send, TmsError, xmlEscape } from '../bookings/tms.ts';
import { WorkflowError } from '../jobs.ts';
import { sanctionsGuard } from '../sanctions/guard.ts';
import { AUTO_APPROVABLE, getConnection, writeSyncLog, type Connection } from './connections.ts';
import { HUB_FIELDS, normValue, valueHash } from './fields.ts';

/**
 * What MARSA writes to the company's TMS / ERP. Every write is an outbound action: it goes through the ApprovalGate (a person approves exactly what will be sent) unless the Owner has let a
 * named LOW-RISK group go on its own, which can only be `status`: money (charges) and customs fields are never sent without a person. Each group belongs to a module, and a module that is off,
 * or in its grace period, sends nothing. A value that came from the TMS is never sent back unchanged. A push is tried three times with a short backoff; if it still fails it is dead-lettered
 * and shows in Tasks > Errors with Retry (a new approval). Secrets are never stored: settings name an environment variable.
 */
export const OUT_GROUPS = ['booking', 'status', 'customs', 'transport', 'charges', 'quote'] as const;
export type OutGroup = (typeof OUT_GROUPS)[number];
/** The module that produces each group of outbound data; nothing is sent for a module that is not licensed. */
export const GROUP_MODULE: Record<OutGroup, ModuleName> = { booking: 'ops_docs', status: 'ops_docs', customs: 'customs', transport: 'transport', charges: 'accounts', quote: 'sales' };
export const BACKOFF_MS = [0, 2_000, 5_000];

export const hashPayload = (p: Record<string, unknown>) => createHash('sha256').update(JSON.stringify(Object.keys(p).sort().map((k) => [k, p[k]]))).digest('hex');

export type QueueResult = { queued: string; auto: boolean } | { skipped: 'module_off' | 'nothing_new' | 'already' | 'connection_off' };

/** Drops what came from this very connection and has not changed since (no loop), and queues the rest for approval. */
export async function queueOutbound(tx: Tx, a: { connectionId: string; jobId: string; group: OutGroup; payload: Record<string, unknown>; actor?: string; /** The module that produced it, when it is not the group's usual one (a booking made from an accepted quote is Sales'). */ module?: ModuleName }): Promise<QueueResult> {
  const c = await getConnection(tx, a.connectionId);
  if (!c.enabled) return { skipped: 'connection_off' };
  const producer = a.module ?? GROUP_MODULE[a.group];
  if (!(await dbEntitlements(tx).has(producer))) return { skipped: 'module_off' };
  const payload: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(a.payload)) {
    if (HUB_FIELDS[k]) {
      const p = (await tx.query(`SELECT source_kind, source_ref, value_hash FROM job_field_source WHERE job_id = $1 AND field = $2`, [a.jobId, k])).rows[0];
      if (p && p.source_kind === 'tms' && p.source_ref === c.id && p.value_hash === valueHash(normValue(v))) continue; // it came from there: never sent back unchanged
    }
    payload[k] = v;
  }
  if (!Object.keys(payload).length) return { skipped: 'nothing_new' };
  const hash = hashPayload(payload);
  const r = await tx.query(
    `INSERT INTO hub_outbound (tenant_id, connection_id, job_id, field_group, payload, content_hash, module) VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6) ON CONFLICT DO NOTHING RETURNING id`,
    [c.id, a.jobId, a.group, JSON.stringify(payload), hash, producer]);
  if (!r.rowCount) return { skipped: 'already' };
  const id = r.rows[0].id as string;
  await audit(tx, { actor: a.actor ?? 'service:hub', action: 'hub.outbound_queued', entity: 'job', entityId: a.jobId, data: { outbound: id, group: a.group, fields: Object.keys(payload), connection: c.id } });
  return { queued: id, auto: (AUTO_APPROVABLE as readonly string[]).includes(a.group) && c.auto_approve.includes(a.group) };
}

const gateFor = (tx: Tx, now: () => Date) => new ApprovalGate(pgApprovalStore(tx), now, undefined, sanctionsGuard(tx));

export interface PushCtx { env: NodeJS.ProcessEnv; fetch: typeof fetch; now: () => Date; sleep?: (ms: number) => Promise<void> }

/** The adapter's write. Takes the grant and checks it before anything else (apps/api/test/approval-gate.unit.test.ts reads the source). */
export async function pushTo(c: Connection, grant: ApprovalGrant, o: { group: OutGroup; reference: string; payload: Record<string, unknown>; key: string }, ctx: PushCtx): Promise<{ externalRef: string; text: string }> {
  requireGrant(grant, ['tms_push']);
  const body = { group: o.group, job: { reference: o.reference }, fields: o.payload };
  if (c.adapter === 'file') {
    const q = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const keys = Object.keys(o.payload);
    return { externalRef: `file:${o.key.slice(-8)}`, text: [['job', 'group', ...keys].map(q).join(','), [o.reference, o.group, ...keys.map((k) => o.payload[k])].map(q).join(',')].join('\n') };
  }
  const url = checkTarget(c.settings.push_url ?? c.settings.url, ctx.env);
  if (c.adapter === 'rest') {
    const key = secret(c.settings.secret_env, ctx.env);
    const r = await send(ctx.fetch, url, { 'content-type': 'application/json', 'idempotency-key': o.key, ...(key ? { [c.settings.header ?? 'authorization']: c.settings.header ? key : `Bearer ${key}` } : {}) }, JSON.stringify(body), o.reference);
    return { externalRef: r.externalRef, text: r.response };
  }
  if (!c.settings.push_template) throw new TmsError('not_configured', 'CargoWise needs the XML message from the customer\'s CargoWise test environment (see docs/reference/EXTERNAL_DEPENDENCIES.md). None is set.');
  const flat: Record<string, unknown> = { reference: o.reference, group: o.group, ...o.payload };
  const unknown = [...c.settings.push_template.matchAll(/\{\{\s*([a-z_]+)\s*\}\}/g)].map((m) => m[1]!).filter((k) => !(k in flat));
  if (unknown.length) throw new TmsError('not_configured', `The message uses placeholders MARSA has no value for: ${[...new Set(unknown)].join(', ')}.`);
  const xml = c.settings.push_template.replace(/\{\{\s*([a-z_]+)\s*\}\}/g, (_m, k: string) => xmlEscape(flat[k]));
  const user = secret(c.settings.username_env, ctx.env), pass = secret(c.settings.password_env, ctx.env);
  const r = await send(ctx.fetch, url, { 'content-type': 'application/xml', 'idempotency-key': o.key, ...(user && pass ? { authorization: `Basic ${Buffer.from(`${user}:${pass}`).toString('base64')}` } : {}) }, xml, o.reference);
  return { externalRef: r.externalRef, text: r.response };
}

/**
 * A person approved this exact outbound (or the Owner's low-risk rule did): push it. Idempotent (a sent one is returned as it was). Tried up to three times with a short backoff on the one
 * approval; a refusal or the third failure dead-letters it with the reason, and a person presses Retry (a new approval).
 */
export async function approveAndPush(tx: Tx, actor: string, outboundId: string, ctx: PushCtx, o: { automatic?: boolean } = {}): Promise<{ status: 'sent' | 'dead'; error?: string }> {
  const ob = (await tx.query(`SELECT o.*, j.reference FROM hub_outbound o JOIN job j ON j.id = o.job_id WHERE o.id = $1 FOR UPDATE OF o`, [outboundId])).rows[0];
  if (!ob) throw new WorkflowError('not_found', 'Not found.');
  if (ob.status === 'sent') return { status: 'sent' };
  if (ob.status === 'cancelled') throw new WorkflowError('conflict', 'This was cancelled.');
  if (!(await dbEntitlements(tx).has((ob.module as ModuleName | null) ?? GROUP_MODULE[ob.field_group as OutGroup]))) throw new WorkflowError('conflict', 'That module is not active, so nothing is sent for it.');
  const c = await getConnection(tx, ob.connection_id);
  if (o.automatic && !((AUTO_APPROVABLE as readonly string[]).includes(ob.field_group) && c.auto_approve.includes(ob.field_group))) throw new WorkflowError('forbidden', 'This group always needs a person.');
  // A low-risk group the Owner let go: the approval recorded is the Owner's standing one (the person who set the rule); a service can never approve.
  const approver = o.automatic ? c.auto_approve_by : actor;
  if (!approver) throw new WorkflowError('forbidden', 'Nobody has approved this group to go on its own.');
  let grant: ApprovalGrant;
  try { grant = await gateFor(tx, ctx.now).approveAndConsume({ kind: 'tms_push', subjectType: 'hub_outbound', subjectId: outboundId, contentHash: ob.content_hash, actor: approver, requestedBy: actor }); }
  catch (e) { if (e instanceof ApprovalError) throw new WorkflowError('conflict', e.message); throw e; }
  const sleep = ctx.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  let lastErr: string | null = null;
  for (let attempt = 0; attempt < BACKOFF_MS.length; attempt++) {
    if (BACKOFF_MS[attempt]) await sleep(BACKOFF_MS[attempt]!);
    try {
      const r = await pushTo(c, grant, { group: ob.field_group, reference: ob.reference, payload: ob.payload, key: `${outboundId}:${ob.content_hash.slice(0, 16)}` }, ctx);
      await tx.query(`UPDATE hub_outbound SET status = 'sent', attempts = $2, error = NULL, approved_by = $3, external_ref = $4, sent_at = now() WHERE id = $1`, [outboundId, attempt + 1, approver, r.externalRef]);
      await writeSyncLog(tx, c.id, ob.job_id, 'out', Object.entries(ob.payload as Record<string, unknown>).map(([field, after]) => ({ field, after })), 'sent');
      await audit(tx, { actor, action: 'hub.sync_out', entity: 'job', entityId: ob.job_id, data: { outbound: outboundId, group: ob.field_group, fields: Object.keys(ob.payload), connection: c.id, automatic: !!o.automatic, response: redact(r.text).slice(0, 300) } });
      await tx.query(`UPDATE hub_connection SET status = 'connected', last_error = NULL WHERE id = $1`, [c.id]);
      return { status: 'sent' };
    } catch (e) {
      lastErr = e instanceof TmsError || e instanceof WorkflowError ? e.message : `Could not send: ${String((e as Error).message).slice(0, 160)}`;
      if (!(e instanceof TmsError && e.transient)) break; // a refusal is not tried again
    }
  }
  await tx.query(`UPDATE hub_outbound SET status = 'dead', attempts = attempts + 3, error = $2 WHERE id = $1`, [outboundId, lastErr]);
  await tx.query(`UPDATE hub_connection SET status = 'error', last_error = $2 WHERE id = $1`, [c.id, lastErr]);
  await writeSyncLog(tx, c.id, ob.job_id, 'out', [], 'failed', lastErr);
  await audit(tx, { actor, action: 'hub.sync_out_failed', entity: 'job', entityId: ob.job_id, data: { outbound: outboundId, group: ob.field_group, reason: lastErr } });
  return { status: 'dead', error: lastErr ?? 'failed' };
}

/** Retry after "Sync failed": a fresh outbound row for the same content, so it is a new approval. */
export async function retryOutbound(tx: Tx, actor: string, outboundId: string, ctx: PushCtx) {
  const ob = (await tx.query(`SELECT * FROM hub_outbound WHERE id = $1`, [outboundId])).rows[0];
  if (!ob) throw new WorkflowError('not_found', 'Not found.');
  if (ob.status !== 'dead') throw new WorkflowError('conflict', 'Only a sync that failed can be tried again.');
  await tx.query(`UPDATE hub_outbound SET status = 'cancelled' WHERE id = $1`, [outboundId]);
  const q = await queueOutbound(tx, { connectionId: ob.connection_id, jobId: ob.job_id, group: ob.field_group, payload: ob.payload, actor });
  if (!('queued' in q)) throw new WorkflowError('conflict', 'There is nothing to send again.');
  return approveAndPush(tx, actor, q.queued, ctx);
}

/** Queued ones the Owner's low-risk rule lets go: sent now. Anything that needs a person stays waiting. */
export async function sendAutomatic(tx: Tx, ctx: PushCtx): Promise<number> {
  let n = 0;
  for (const o of (await tx.query(`SELECT o.id FROM hub_outbound o JOIN hub_connection c ON c.id = o.connection_id WHERE o.status = 'pending_approval' AND o.field_group = ANY(c.auto_approve) AND o.field_group = ANY($1)`, [AUTO_APPROVABLE])).rows) {
    try { if ((await approveAndPush(tx, 'system:hub-auto', o.id, ctx, { automatic: true })).status === 'sent') n++; } catch { /* left for a person */ }
  }
  return n;
}

/** The ones a person has to look at: dead (failed) for Tasks > Errors, waiting for approval for Tasks > Needs permission to send. */
export async function outboundView(tx: Tx, status: 'dead' | 'pending_approval') {
  return (await tx.query(
    `SELECT o.id, o.job_id, j.reference, o.field_group, o.payload, o.error, o.created_at, c.name AS connection FROM hub_outbound o JOIN job j ON j.id = o.job_id JOIN hub_connection c ON c.id = o.connection_id WHERE o.status = $1 ORDER BY o.created_at`, [status])).rows;
}

/**
 * What a module produced goes to every enabled TMS connection of the company (each write waiting for a person's approval), but only when the module that would normally take it is OFF
 * (when it is on, MARSA keeps it itself). Returns how many were queued.
 */
export async function pushToConnections(tx: Tx, a: { jobId: string; group: OutGroup; payload: Record<string, unknown>; producedBy: ModuleName; actor?: string }): Promise<number> {
  let n = 0;
  for (const c of (await tx.query(`SELECT id FROM hub_connection WHERE enabled`)).rows) {
    const r = await queueOutbound(tx, { connectionId: c.id, jobId: a.jobId, group: a.group, payload: a.payload, module: a.producedBy, actor: a.actor });
    if ('queued' in r) n++;
  }
  return n;
}
