import { withoutTenant, withTenant, type Db, type Tx } from '@spot/db';
import { addTimeline, audit, AUTOMATION, enCount, isWorkingNow, workingHoursPassed, type WorkingCalendar } from '@spot/kernel';

/**
 * An RFQ nobody has claimed for the company's set time (working hours: Friday and Saturday off, holidays) alerts every coordinator (and an Owner marked also a coordinator), ONCE. Nobody else: the Owner, the Managers and the Admin do not work RFQs.
 * The once is a database fact: the row's unclaimed_alerted_at is set by the same statement that decides (UPDATE ... WHERE unclaimed_alerted_at IS NULL), so two
 * passes at the same moment, or a pass after a restart, never alert twice. Writes alerts and a timeline entry only; nothing is sent.
 */
export async function alertUnclaimedAll(db: Db, now = new Date()): Promise<number> {
  const tenants = await withoutTenant(db, async (tx) => (await tx.query(`SELECT tenant_id FROM company_directory`)).rows.map((r) => r.tenant_id as string));
  let n = 0;
  for (const t of tenants) n += await withTenant(db, t, (tx) => alertUnclaimed(tx, now));
  return n;
}

/** The company's unclaimed time and working calendar. */
async function unclaimedClock(tx: Tx): Promise<{ hours: number; cal: WorkingCalendar } | null> {
  const s = (await tx.query(`SELECT unclaimed_alert_hours AS hours, working_days, working_start, working_end, timezone FROM company_setting`)).rows[0];
  if (!s) return null;
  const holidays = new Set((await tx.query(`SELECT to_char(day, 'YYYY-MM-DD') AS d FROM company_holiday`)).rows.map((r) => r.d as string));
  return { hours: s.hours, cal: { workingDays: s.working_days, start: String(s.working_start).slice(0, 5), end: String(s.working_end).slice(0, 5), timeZone: s.timezone, holidays } };
}

export async function alertUnclaimed(tx: Tx, now = new Date()): Promise<number> {
  const clock = await unclaimedClock(tx);
  if (!clock) return 0;
  const { hours, cal } = clock;
  const open = (await tx.query(`SELECT id, reference, created_at FROM rfq WHERE status = 'open' AND assignee_id IS NULL AND unclaimed_alerted_at IS NULL ORDER BY created_at`)).rows;
  let sent = 0;
  for (const r of open) {
    if (!workingHoursPassed(new Date(r.created_at), now, hours, cal)) continue;
    const won = await tx.query(`UPDATE rfq SET unclaimed_alerted_at = $2 WHERE id = $1 AND assignee_id IS NULL AND unclaimed_alerted_at IS NULL RETURNING id`, [r.id, now]);
    if (!won.rowCount) continue;
    const people = (await tx.query(`SELECT id FROM app_user WHERE status = 'active' AND (role = 'coordinator' OR (role = 'owner' AND also_coordinator))`)).rows;
    for (const p of people) {
      await tx.query(`INSERT INTO alert (tenant_id, user_id, kind, rfq_id, text) VALUES (app_current_tenant(), $1, 'rfq_unclaimed', $2, $3)`, [p.id, r.id, `${r.reference} has waited ${enCount(hours, 'workhour')} and nobody has claimed it.`]);
    }
    await addTimeline(tx, { rfqId: r.id, actor: AUTOMATION, kind: 'rfq.unclaimed_alert', data: { hours, notified: people.length } });
    sent++;
  }
  return sent;
}

/**
 * A Possible RFQ whose reason is "reading it failed" gets its alert when it is made (inbound.ts alertProcessingFailed). This pass is the safety net: one that somehow has no alert yet, and
 * has waited the company's unclaimed time (working hours), alerts ONCE (triage_item.unhandled_alerted_at, set by the statement that decides): the mailbox's own person for a personal
 * mailbox, every coordinator for the common mailbox. Never the Owner, a Manager or the Admin. Every other Possible RFQ is quiet: nobody is waiting on it (decision 37 item 7). No sender, no subject.
 */
export async function alertUnhandledMailAll(db: Db, now = new Date()): Promise<number> {
  const tenants = await withoutTenant(db, async (tx) => (await tx.query(`SELECT tenant_id FROM company_directory`)).rows.map((r) => r.tenant_id as string));
  let n = 0;
  for (const t of tenants) n += await withTenant(db, t, (tx) => alertUnhandledMail(tx, now));
  return n;
}

export async function alertUnhandledMail(tx: Tx, now = new Date()): Promise<number> {
  const clock = await unclaimedClock(tx);
  if (!clock) return 0;
  const workers = (await tx.query(`SELECT id FROM app_user WHERE status = 'active' AND (role = 'coordinator' OR (role = 'owner' AND also_coordinator))`)).rows.map((r) => r.id as string);
  const open = (await tx.query(
    `SELECT t.id, t.created_at, m.kind AS mailbox_kind, m.user_id AS mailbox_user FROM triage_item t
     LEFT JOIN mailbox m ON m.id = t.mailbox_id AND m.tenant_id = t.tenant_id
     WHERE t.state = 'open' AND t.kind = 'processing_failed' AND t.unhandled_alerted_at IS NULL ORDER BY t.created_at`)).rows;
  let sent = 0;
  for (const r of open) {
    if (!workingHoursPassed(new Date(r.created_at), now, clock.hours, clock.cal)) continue;
    const won = await tx.query(`UPDATE triage_item SET unhandled_alerted_at = $2 WHERE id = $1 AND state = 'open' AND unhandled_alerted_at IS NULL RETURNING id`, [r.id, now]);
    if (!won.rowCount) continue;
    const to = r.mailbox_kind === 'personal' ? [r.mailbox_user as string] : workers;
    for (const id of to) {
      await tx.query(`INSERT INTO alert (tenant_id, user_id, kind, text) VALUES (app_current_tenant(), $1, 'mail_unhandled', $2)`, [id, 'A mail could not be read. Open your inbox: it is marked as a possible RFQ.']);
    }
    sent++;
  }
  return sent;
}

/**
 * A request for a manager's approval that has waited the company's approval time (company_setting.approval_wait_hours, in WORKING hours: the working days, hours and holidays above) reminds the manager ONCE,
 * and only while it is working time. The once is a database fact (approval_request.reminder_at, set by the statement that decides). No auto-approve, no auto-decline, no escalation: a reminder is an alert and a
 * timeline line, nothing else. (The same shape as alertUnclaimed; it lives here so the worker needs nothing new.)
 */
export async function remindApprovalsAll(db: Db, now = new Date()): Promise<number> {
  const tenants = await withoutTenant(db, async (tx) => (await tx.query(`SELECT tenant_id FROM company_directory`)).rows.map((r) => r.tenant_id as string));
  let n = 0;
  for (const t of tenants) n += await withTenant(db, t, (tx) => remindApprovals(tx, now));
  return n;
}

export async function remindApprovals(tx: Tx, now = new Date()): Promise<number> {
  const clock = await unclaimedClock(tx);
  if (!clock) return 0;
  if (!isWorkingNow(now, clock.cal)) return 0;
  const hours = Number((await tx.query(`SELECT approval_wait_hours AS h FROM company_setting`)).rows[0]?.h ?? 4);
  const open = (await tx.query(
    `SELECT a.id, a.rfq_id, a.kind, a.manager_id, a.requested_at, r.reference FROM approval_request a JOIN rfq r ON r.id = a.rfq_id AND r.tenant_id = a.tenant_id
      WHERE a.status = 'pending' AND a.reminder_at IS NULL ORDER BY a.requested_at`)).rows;
  let sent = 0;
  for (const r of open) {
    if (!workingHoursPassed(new Date(r.requested_at), now, hours, clock.cal)) continue;
    const won = await tx.query(`UPDATE approval_request SET reminder_at = $2 WHERE id = $1 AND status = 'pending' AND reminder_at IS NULL RETURNING id`, [r.id, now]);
    if (!won.rowCount) continue;
    await tx.query(`INSERT INTO alert (tenant_id, user_id, kind, rfq_id, text) VALUES (app_current_tenant(), $1, 'approval_reminder', $2, $3)`, [r.manager_id, r.rfq_id, `${r.reference} has waited ${enCount(hours, 'workhour')} for your approval.`]);
    await addTimeline(tx, { rfqId: r.rfq_id, actor: AUTOMATION, kind: 'approval.reminded', data: { kind: r.kind, hours } });
    await audit(tx, { actor: AUTOMATION, action: 'approval.reminded', entity: 'approval_request', entityId: r.id, data: { rfq: r.rfq_id, kind: r.kind, hours } });
    sent++;
  }
  return sent;
}
