import type { Tx } from '@marsa/db';
import { mayWorkIn, ROLE_LABEL, visibleDepartments, type Department, type Role } from '@marsa/access';
import { functionsOf } from '@marsa/access';
import { audit } from '@marsa/kernel';
import { addEvent, getJob, WorkflowError, type Actor } from './jobs.ts';
import { alertTask } from './phase8/notices.ts';

/**
 * Who a piece of work can be given to by name.
 *  - Allocation: a new enquiry is allocated to a Sales manager (the role only) who oversees it. Owner, Manager and Sales manager allocate and reassign; nobody else.
 *  - Hand-over: when a job goes to another department it can go to one named person of that department (who must be able to see it), else to the department's queue.
 * Both make a task for the person, are audit-logged and are written on the job's history. Nothing here sends anything or changes who may see what.
 */
export const ALLOCATORS: readonly Role[] = ['owner', 'manager', 'sales_manager'];
export const mayAllocate = (role: Role): boolean => ALLOCATORS.includes(role);

export interface PersonRow { id: string; name: string; role: Role; role_label: string; open_items: number }

/** Open items a person has: jobs assigned or handed to them, tasks made for them, review and problem items assigned to them. */
const OPEN_ITEMS = `(SELECT count(*)::int FROM job j WHERE j.status = 'open' AND (j.assignee_user_id = u.id OR j.handed_to_user_id = u.id))
  + (SELECT count(*)::int FROM user_task t WHERE t.user_id = u.id AND t.status = 'open')
  + (SELECT count(*)::int FROM review_task r WHERE r.assignee_user_id = u.id AND r.state = 'open')
  + (SELECT count(*)::int FROM finding f WHERE f.assignee_user_id = u.id AND f.state = 'open')`;

/** The active Sales managers, with how many open enquiries each is overseeing. */
export async function salesManagers(tx: Tx): Promise<PersonRow[]> {
  const rows = (await tx.query(
    `SELECT u.id, u.display_name, u.role, ${OPEN_ITEMS} AS open_items FROM app_user u WHERE u.status = 'active' AND u.role = 'sales_manager' ORDER BY u.display_name`)).rows;
  return rows.map((r) => ({ id: r.id, name: r.display_name, role: r.role, role_label: ROLE_LABEL[r.role as Role], open_items: r.open_items }));
}

async function newTask(tx: Tx, actor: Actor, userId: string, title: string, detail: string, link: string): Promise<void> {
  await tx.query(`INSERT INTO user_task (tenant_id, user_id, title, detail, link, created_by) VALUES (app_current_tenant(), $1, $2, $3, $4, $5)`, [userId, title.slice(0, 300), detail.slice(0, 2000), link, actor.label]);
  await alertTask(tx, userId, title, link);   // the person's own channels (Telegram, email) if they chose them; the Tasks list shows the task itself
}
const closeTasks = (tx: Tx, link: string, titleLike: string, exceptUser?: string) =>
  tx.query(`UPDATE user_task SET status = 'done', done_at = now() WHERE link = $1 AND status = 'open' AND title LIKE $2 AND ($3::uuid IS NULL OR user_id <> $3)`, [link, titleLike, exceptUser ?? null]);

export interface Allocation { user_id: string | null; name: string | null; by: string | null; at: string | null }

/** Allocates (or reassigns) an enquiry to a Sales manager; `null` clears it. The job must be visible to the caller and open. */
export async function allocateEnquiry(tx: Tx, actor: Actor, jobId: string, userId: string | null, now = new Date()): Promise<Allocation> {
  if (!mayAllocate(actor.role)) throw new WorkflowError('forbidden', 'Only an Owner, a Manager or a Sales manager can allocate an enquiry.');
  const seen = await getJob(tx, actor, jobId);
  if (!seen) throw new WorkflowError('not_found', 'Not found.');
  const row = (await tx.query(`SELECT id, reference, customer_name, status, allocated_to_user_id FROM job WHERE id = $1 FOR UPDATE`, [jobId])).rows[0];
  if (row.status !== 'open') throw new WorkflowError('conflict', 'This job is closed.');
  let name: string | null = null;
  if (userId) {
    const who = (await tx.query(`SELECT display_name, role FROM app_user WHERE id = $1 AND status = 'active'`, [userId])).rows[0];
    if (!who) throw new WorkflowError('invalid', 'That person is not an active member of your team.');
    if (who.role !== 'sales_manager') throw new WorkflowError('invalid', 'An enquiry is allocated to a Sales manager.');
    name = who.display_name;
  }
  if ((row.allocated_to_user_id ?? null) === userId) return { user_id: userId, name, by: null, at: null };
  const link = `/jobs/${jobId}`;
  await tx.query(`UPDATE job SET allocated_to_user_id = $2, allocated_by = $3, allocated_at = $4, updated_at = now() WHERE id = $1`, [jobId, userId, userId ? actor.label : null, userId ? now : null]);
  await closeTasks(tx, link, 'Oversee enquiry %');
  const previous = row.allocated_to_user_id as string | null;
  if (userId) await newTask(tx, actor, userId, `Oversee enquiry ${row.reference}${row.customer_name ? ` (${row.customer_name})` : ''}`, `${row.reference} was allocated to you. Look after it until the quotation is accepted or the enquiry is lost.`, link);
  await addEvent(tx, jobId, { department: 'sales', kind: 'job.allocated', actor: actor.label, summary: userId ? `Allocated to ${name}.` : 'Allocation removed.', data: { from: previous, to: userId } });
  await audit(tx, { actor: actor.label, action: 'job.allocated', entity: 'job', entityId: jobId, data: { from: previous, to: userId, at: now.toISOString() } });
  return { user_id: userId, name, by: actor.label, at: now.toISOString() };
}

// ───────────────────────── hand-over to a department, optionally to one person ─────────────────────────

/** Active people whose department covers `dept`, with their role and open items: the picker for "Hand to a specific person". */
export async function departmentPeople(tx: Tx, dept: Department): Promise<PersonRow[]> {
  const rows = (await tx.query(
    `SELECT u.id, u.display_name, u.role, u.department, cd.functions, ${OPEN_ITEMS} AS open_items
     FROM app_user u LEFT JOIN company_department cd ON cd.id = u.company_department_id WHERE u.status = 'active' ORDER BY u.display_name`)).rows;
  return rows
    .filter((r) => { const functions = functionsOf(r.functions, r.department); return !['owner', 'manager', 'viewer', 'finance'].includes(r.role) && functions.includes(dept) && mayWorkIn({ role: r.role, functions }, dept); })
    .map((r) => ({ id: r.id, name: r.display_name, role: r.role, role_label: ROLE_LABEL[r.role as Role], open_items: r.open_items }));
}

/** May this person see (and work) a job that is in `dept`? Used when a hand-over names someone. */
export async function mayReceive(tx: Tx, userId: string, dept: Department): Promise<{ name: string } | null> {
  const r = (await tx.query(
    `SELECT u.display_name, u.role, u.department, cd.functions FROM app_user u LEFT JOIN company_department cd ON cd.id = u.company_department_id WHERE u.id = $1 AND u.status = 'active'`, [userId])).rows[0];
  if (!r) return null;
  const a = { role: r.role as Role, functions: functionsOf(r.functions, r.department) };
  return visibleDepartments(a).includes(dept) && mayWorkIn(a, dept) ? { name: r.display_name } : null;
}

/** Records a hand-over to one person (after the department change): the person becomes the job's assignee, gets a task, and the history and audit log say so. */
export async function handToPerson(tx: Tx, actor: Actor, jobId: string, dept: Department, userId: string, now = new Date()): Promise<{ name: string }> {
  const who = await mayReceive(tx, userId, dept);
  if (!who) throw new WorkflowError('invalid', 'That person cannot see jobs in that department.');
  const row = (await tx.query(`SELECT reference, customer_name FROM job WHERE id = $1`, [jobId])).rows[0];
  await tx.query(`UPDATE job SET handed_to_user_id = $2, handed_to_dept = $3, handed_by = $4, handed_at = $5, assignee_user_id = $2 WHERE id = $1`, [jobId, userId, dept, actor.label, now]);
  await newTask(tx, actor, userId, `Job ${row.reference} was handed to you${row.customer_name ? ` (${row.customer_name})` : ''}`, `${row.reference} was handed to you personally. It is also in the department's list.`, `/jobs/${jobId}`);
  await addEvent(tx, jobId, { department: dept, kind: 'job.handed_to_person', actor: actor.label, summary: `Handed to ${who.name}.`, data: { to: userId, department: dept } });
  await audit(tx, { actor: actor.label, action: 'job.handed_to_person', entity: 'job', entityId: jobId, data: { to: userId, department: dept } });
  return who;
}

/**
 * A person a job was handed to is no longer active (or cannot see it any more): the job goes back to the department's queue and its history says so, so the department sees a note.
 * Idempotent: safe to run on every read of a job or of the Tasks list. Returns how many jobs fell back.
 */
export async function fallBackDeactivatedHandovers(tx: Tx, only?: { jobId?: string; userId?: string }): Promise<number> {
  const rows = (await tx.query(
    `SELECT j.id, j.reference, j.handed_to_dept, u.display_name FROM job j JOIN app_user u ON u.id = j.handed_to_user_id
     WHERE j.handed_to_user_id IS NOT NULL AND u.status <> 'active' AND j.status = 'open' AND ($1::uuid IS NULL OR j.id = $1) AND ($2::uuid IS NULL OR j.handed_to_user_id = $2) FOR UPDATE OF j`,
    [only?.jobId ?? null, only?.userId ?? null])).rows;
  for (const j of rows) {
    await tx.query(`UPDATE job SET assignee_user_id = CASE WHEN assignee_user_id = handed_to_user_id THEN NULL ELSE assignee_user_id END, handed_to_user_id = NULL WHERE id = $1`, [j.id]);
    await closeTasks(tx, `/jobs/${j.id}`, 'Job % was handed to you%');
    await addEvent(tx, j.id, { department: j.handed_to_dept, kind: 'job.handover_fell_back', actor: 'system:handover', summary: `${j.display_name} is no longer active: the job is back in the department's list.`, data: {} });
    await audit(tx, { actor: 'system:handover', action: 'job.handover_fell_back', entity: 'job', entityId: j.id, data: { was: j.display_name } });
  }
  return rows.length;
}
