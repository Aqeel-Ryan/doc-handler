import type { Tx } from '@marsa/db';
import { audit } from '@marsa/kernel';
import { WorkflowError } from '../jobs.ts';

/**
 * Inbox items: a mail that needs a person is an item with EXACTLY ONE owner until a person closes it.
 *  - it starts with the owner of the mailbox it arrived in (else the company Owner);
 *  - "Take it" moves it to you; "Hand over" moves it to a person, or to the member of a team with the fewest open items, with an internal note;
 *    "Hand back" returns it to whoever handed it over; the person handed an item is told in their Alerts and, if the item is on a shipment, becomes a participant of it;
 *  - closing needs a reason ("Mark as handled", "Not shipment mail", "Duplicate", or "Not something MARSA does" with a category); only the owner
 *    (or an Owner / Manager) closes, anyone else takes it first;
 *  - every step is an event (the item's audit trail). Nothing here sends anything.
 */
export const CLOSE_REASONS = ['handled', 'not_shipment', 'duplicate', 'not_marsa'] as const;
export type CloseReason = (typeof CLOSE_REASONS)[number];
export const UNMET_CATEGORIES = ['quotation_elsewhere', 'accounts_or_payment', 'customs_advice', 'hr_or_admin', 'marketing_or_sales_pitch', 'other'] as const;
export type UnmetCategory = (typeof UNMET_CATEGORIES)[number];
export const UNMET_LABEL: Record<UnmetCategory, string> = {
  quotation_elsewhere: 'Quotation done in another tool', accounts_or_payment: 'Accounts or payment question', customs_advice: 'Customs advice', hr_or_admin: 'HR or administration',
  marketing_or_sales_pitch: 'Marketing or a sales pitch to us', other: 'Something else',
};

export interface InboxActor { userId: string; label: string; role: string }
export interface InboxItem {
  id: string; status: 'open' | 'resolved' | 'dismissed'; from_addr: string | null; subject: string | null; received_at: string | null; reason: string; intent: string | null; priority: string | null;
  owner: { user_id: string; name: string } | null; handed_from: { user_id: string; name: string } | null; job_id: string | null; created_at: string; has_body: boolean;
  closed_reason: string | null; closed_category: string | null;
  summary: string | null; facts: Record<string, unknown> | null; suggested_team: { id: string; name: string } | null;
}

const NAME = `(SELECT display_name FROM app_user u WHERE u.id = %s)`;
const sel = `t.summary, t.facts, (SELECT json_build_object('id', d.id, 'name', d.name) FROM company_department d WHERE t.route_function IS NOT NULL AND t.route_function <> 'manager' AND t.route_function = ANY(d.functions) ORDER BY d.position, d.name LIMIT 1) AS suggested_team, t.id, t.status, t.from_addr, t.subject, t.received_at, t.reason, t.intent, t.priority, t.job_id, t.created_at, t.closed_reason, t.closed_category, (t.body_text IS NOT NULL) AS has_body,
  t.assignee_user_id, ${NAME.replace('%s', 't.assignee_user_id')} AS owner_name, t.handed_from_user_id, ${NAME.replace('%s', 't.handed_from_user_id')} AS handed_name`;
const view = (r: any): InboxItem => ({
  id: r.id, status: r.status, from_addr: r.from_addr, subject: r.subject, received_at: r.received_at, reason: r.reason, intent: r.intent, priority: r.priority, job_id: r.job_id, created_at: r.created_at,
  has_body: r.has_body, closed_reason: r.closed_reason, closed_category: r.closed_category, summary: r.summary, facts: r.facts ?? null, suggested_team: r.suggested_team ?? null,
  owner: r.assignee_user_id ? { user_id: r.assignee_user_id, name: r.owner_name } : null,
  handed_from: r.handed_from_user_id ? { user_id: r.handed_from_user_id, name: r.handed_name } : null,
});

export async function listItems(tx: Tx, a: { userId: string }, opts: { scope: 'mine' | 'all'; status?: 'open' | 'closed'; q?: string } = { scope: 'all' }): Promise<InboxItem[]> {
  const where = [opts.status === 'closed' ? `t.status <> 'open'` : `t.status = 'open'`];
  const args: unknown[] = [];
  if (opts.scope === 'mine') { args.push(a.userId); where.push(`t.assignee_user_id = $1`); }
  const q = (opts.q ?? '').trim().slice(0, 100);
  if (q) {
    args.push(`%${q.split('%').join('').split('_').join('')}%`);
    where.push(`(t.subject ILIKE $${args.length} OR t.from_addr ILIKE $${args.length})`);
  }
  const rows = (await tx.query(
    `SELECT ${sel} FROM inbound_triage t WHERE ${where.join(' AND ')}
     ORDER BY (t.priority = 'urgent') DESC, t.created_at DESC LIMIT 200`, args)).rows;
  return rows.map(view);
}

/** The numbers on the Inbox badge and module home. Counted through the same row-level visibility as the list, so they never reveal an item the person cannot open. */
export async function countItems(tx: Tx, a: { userId: string }) {
  const r = (await tx.query(
    `SELECT count(*)::int AS open, count(*) FILTER (WHERE assignee_user_id = $1)::int AS mine, count(*) FILTER (WHERE priority = 'urgent')::int AS urgent FROM inbound_triage WHERE status = 'open'`, [a.userId])).rows[0];
  return { open: r.open as number, mine: r.mine as number, urgent: r.urgent as number };
}

async function load(tx: Tx, id: string): Promise<any> {
  const r = (await tx.query(`SELECT t.*, j.shipment_id FROM inbound_triage t LEFT JOIN job j ON j.tenant_id = t.tenant_id AND j.id = t.job_id WHERE t.id = $1 FOR UPDATE OF t`, [id])).rows[0];
  if (!r) throw new WorkflowError('not_found', 'Not found.');
  if (r.status !== 'open') throw new WorkflowError('conflict', 'This item is already closed.');
  return r;
}
async function event(tx: Tx, id: string, kind: string, by: string, to: string | null, note: string | null, data: Record<string, unknown> = {}) {
  await tx.query(`INSERT INTO inbox_item_event (tenant_id, item_id, kind, by_actor, to_user_id, note, data) VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6)`, [id, kind, by, to, note, JSON.stringify(data)]);
}
const clean = (s: string | null | undefined) => { const t = (s ?? '').trim(); return t ? t.slice(0, 500) : null; };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The one owner an item starts with: the owner of the mailbox it came in, else the oldest active Owner. Called once, when the item is made. */
export async function startItem(tx: Tx, id: string, o: { mailboxUserId?: string | null; mailboxId?: string | null; intent?: string | null; priority?: string | null; body?: string | null; summary?: string | null; facts?: unknown; route?: string | null }): Promise<void> {
  const owner = (await tx.query(
    `SELECT COALESCE(
       (SELECT u.id FROM app_user u WHERE $2::uuid IS NOT NULL AND u.id = $2::uuid AND u.status = 'active'),
       (SELECT mb.user_id FROM mailbox mb JOIN app_user u ON u.id = mb.user_id AND u.status = 'active' WHERE $1::text IS NOT NULL AND mb.id::text = $1),
       (SELECT u.id FROM app_user u WHERE u.role = 'owner' AND u.status = 'active' ORDER BY u.created_at LIMIT 1)) AS id`, [o.mailboxId ?? null, UUID.test(o.mailboxUserId ?? '') ? o.mailboxUserId : null])).rows[0]?.id as string | undefined;
  await tx.query(`UPDATE inbound_triage SET assignee_user_id = $2, owner_set_at = now(), intent = $3, priority = $4, body_text = $5, summary = $6, facts = $7, route_function = $8 WHERE id = $1`,
    [id, owner ?? null, o.intent ?? null, o.priority ?? null, o.body ?? null, o.summary ?? null, o.facts ? JSON.stringify(o.facts) : null, o.route ?? null]);
  await event(tx, id, 'created', 'system:inbox', owner ?? null, null, { intent: o.intent ?? null, priority: o.priority ?? null });
}

export async function takeItem(tx: Tx, a: InboxActor, id: string): Promise<InboxItem> {
  const t = await load(tx, id);
  if (t.assignee_user_id === a.userId) return (await getItem(tx, id))!;
  await tx.query(`UPDATE inbound_triage SET assignee_user_id = $2, handed_from_user_id = $3, owner_set_at = now() WHERE id = $1`, [id, a.userId, t.assignee_user_id]);
  await event(tx, id, 'taken', a.label, a.userId, null, { from: t.assignee_user_id });
  await audit(tx, { actor: a.label, action: 'inbox.taken', entity: 'inbox_item', entityId: id });
  return (await getItem(tx, id))!;
}

/** To a person, or to a team (a company department): then to its active member with the fewest open items. */
export async function handOver(tx: Tx, a: InboxActor, id: string, to: { userId?: string; teamId?: string }, note: string | null): Promise<InboxItem> {
  const t = await load(tx, id);
  if (t.assignee_user_id !== a.userId && !['owner', 'manager'].includes(a.role)) throw new WorkflowError('forbidden', 'Only the person who has it can hand it over. Take it first.');
  let target = to.userId ?? null;
  if (!target && to.teamId) {
    target = (await tx.query(
      `SELECT u.id FROM app_user u WHERE u.company_department_id = $1 AND u.status = 'active' AND u.id <> $2
       ORDER BY (SELECT count(*) FROM inbound_triage x WHERE x.status = 'open' AND x.assignee_user_id = u.id), u.created_at LIMIT 1`, [to.teamId, a.userId])).rows[0]?.id ?? null;
    if (!target) throw new WorkflowError('invalid', 'There is nobody active in that team to hand it to.');
  }
  if (!target) throw new WorkflowError('invalid', 'Choose a person or a team.');
  if (target === t.assignee_user_id) throw new WorkflowError('invalid', 'They already have it.');
  const who = (await tx.query(`SELECT display_name FROM app_user WHERE id = $1 AND status = 'active'`, [target])).rows[0];
  if (!who) throw new WorkflowError('invalid', 'That person is not an active member of your team.');
  await tx.query(`UPDATE inbound_triage SET assignee_user_id = $2, handed_from_user_id = $3, owner_set_at = now() WHERE id = $1`, [id, target, t.assignee_user_id]);
  await event(tx, id, 'handed_over', a.label, target, clean(note), { from: t.assignee_user_id });
  // The person handed it becomes a participant of the shipment it is about, so they can see it, and is told.
  if (t.shipment_id) {
    await tx.query(
      `INSERT INTO shipment_participant (tenant_id, shipment_id, user_id, source, added_by) SELECT app_current_tenant(), $1, $2, 'manual', $3
       WHERE NOT EXISTS (SELECT 1 FROM shipment_participant WHERE shipment_id = $1 AND user_id = $2 AND removed_at IS NULL)`, [t.shipment_id, target, a.label]);
  }
  await tx.query(
    `INSERT INTO user_alert (tenant_id, user_id, kind, shipment_id, data) VALUES (app_current_tenant(), $1, 'mail_handed_over', $2, $3)`,
    [target, t.shipment_id ?? null, JSON.stringify({ item_id: id, subject: t.subject, from: t.from_addr, note: clean(note), by_user_id: a.userId })]);
  await audit(tx, { actor: a.label, action: 'inbox.handed_over', entity: 'inbox_item', entityId: id, data: { to: target } });
  return (await getItem(tx, id))!;
}

/** Back to whoever handed it over. */
export async function handBack(tx: Tx, a: InboxActor, id: string, note: string | null): Promise<InboxItem> {
  const t = await load(tx, id);
  if (t.assignee_user_id !== a.userId) throw new WorkflowError('forbidden', 'Only the person who has it can hand it back.');
  if (!t.handed_from_user_id) throw new WorkflowError('invalid', 'Nobody handed this to you, so there is nobody to hand it back to.');
  const back = t.handed_from_user_id as string;
  if (!(await tx.query(`SELECT 1 FROM app_user WHERE id = $1 AND status = 'active'`, [back])).rows[0]) throw new WorkflowError('invalid', 'The person who handed it over is no longer active. Hand it to someone else.');
  await tx.query(`UPDATE inbound_triage SET assignee_user_id = $2, handed_from_user_id = NULL, owner_set_at = now() WHERE id = $1`, [id, back]);
  await event(tx, id, 'handed_back', a.label, back, clean(note));
  await tx.query(`INSERT INTO user_alert (tenant_id, user_id, kind, data) VALUES (app_current_tenant(), $1, 'mail_handed_over', $2)`, [back, JSON.stringify({ item_id: id, subject: t.subject, from: t.from_addr, note: clean(note), by_user_id: a.userId, handed_back: true })]);
  await audit(tx, { actor: a.label, action: 'inbox.handed_back', entity: 'inbox_item', entityId: id, data: { to: back } });
  return (await getItem(tx, id))!;
}

export async function closeItem(tx: Tx, a: InboxActor, id: string, c: { reason: CloseReason; category?: UnmetCategory | null; note?: string | null }): Promise<InboxItem> {
  if (!(CLOSE_REASONS as readonly string[]).includes(c.reason)) throw new WorkflowError('invalid', 'Choose why you are closing it.');
  if (c.reason === 'not_marsa' && !(UNMET_CATEGORIES as readonly string[]).includes(c.category ?? '')) throw new WorkflowError('invalid', 'Say what kind of request it was, so we can see what people ask for that MARSA does not do.');
  const t = await load(tx, id);
  if (t.assignee_user_id !== a.userId && !['owner', 'manager'].includes(a.role)) throw new WorkflowError('forbidden', 'Only the person who has it can close it. Take it first.');
  await tx.query(
    `UPDATE inbound_triage SET status = $2, resolved_by = $3, resolved_at = now(), closed_reason = $4, closed_category = $5, closed_note = $6 WHERE id = $1`,
    [id, c.reason === 'handled' ? 'resolved' : 'dismissed', a.label, c.reason, c.reason === 'not_marsa' ? c.category : null, clean(c.note)]);
  await event(tx, id, 'closed', a.label, null, clean(c.note), { reason: c.reason, category: c.category ?? null });
  await audit(tx, { actor: a.label, action: 'inbox.closed', entity: 'inbox_item', entityId: id, data: { reason: c.reason, category: c.category ?? null } });
  return (await getItem(tx, id))!;
}

export async function getItem(tx: Tx, id: string): Promise<InboxItem | null> {
  const r = (await tx.query(`SELECT ${sel} FROM inbound_triage t WHERE t.id = $1`, [id])).rows[0];
  return r ? view(r) : null;
}

export async function itemHistory(tx: Tx, id: string) {
  return (await tx.query(
    `SELECT e.kind, e.by_actor, e.to_user_id, (SELECT display_name FROM app_user u WHERE u.id = e.to_user_id) AS to_name, e.note, e.data, e.at FROM inbox_item_event e WHERE e.item_id = $1 ORDER BY e.at, e.id`, [id])).rows;
}

export interface Unmet { month: string; total: number; byCategory: Array<{ category: UnmetCategory; label: string; n: number }>; items: Array<{ closed_at: string; category: string; subject: string | null; from_addr: string | null; note: string | null }> }

/** The month's requests people closed as "Not something MARSA does", by kind: what customers ask for that the product does not cover. month = YYYY-MM. */
export async function unmetRequests(tx: Tx, month: string): Promise<Unmet> {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new WorkflowError('invalid', 'The month must look like 2026-11.');
  const rows = (await tx.query(
    `SELECT closed_category, resolved_at, subject, from_addr, closed_note FROM inbound_triage
     WHERE closed_reason = 'not_marsa' AND to_char(resolved_at AT TIME ZONE 'UTC', 'YYYY-MM') = $1 ORDER BY resolved_at DESC`, [month])).rows;
  const counts = new Map<UnmetCategory, number>();
  for (const r of rows) counts.set(r.closed_category, (counts.get(r.closed_category) ?? 0) + 1);
  return {
    month, total: rows.length,
    byCategory: UNMET_CATEGORIES.filter((c) => counts.has(c)).map((c) => ({ category: c, label: UNMET_LABEL[c], n: counts.get(c)! })).sort((a, b) => b.n - a.n),
    items: rows.map((r) => ({ closed_at: r.resolved_at, category: r.closed_category, subject: r.subject, from_addr: r.from_addr, note: r.closed_note })),
  };
}
