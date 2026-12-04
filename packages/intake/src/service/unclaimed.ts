import { withoutTenant, withTenant, type Db, type Tx } from '@spot/db';
import { addTimeline, AUTOMATION, enCount, workingHoursPassed, type WorkingCalendar } from '@spot/kernel';

/**
 * An RFQ nobody has claimed for the company's set time (working hours: Friday and Saturday off, holidays) alerts every coordinator and the Owner, ONCE.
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
    const people = (await tx.query(`SELECT id FROM app_user WHERE status = 'active'`)).rows;
    for (const p of people) {
      await tx.query(`INSERT INTO alert (tenant_id, user_id, kind, rfq_id, text) VALUES (app_current_tenant(), $1, 'rfq_unclaimed', $2, $3)`, [p.id, r.id, `${r.reference} has waited ${enCount(hours, 'workhour')} and nobody has claimed it.`]);
    }
    await addTimeline(tx, { rfqId: r.id, actor: AUTOMATION, kind: 'rfq.unclaimed_alert', data: { hours, notified: people.length } });
    sent++;
  }
  return sent;
}

/**
 * A card under "Mail that needs a person" that nobody has decided for the company's unclaimed time (working hours, from when the card was made) alerts the Owner, ONCE per card
 * (triage_item.unhandled_alerted_at, set by the statement that decides). The line names no sender and no subject; for a personal mailbox it names the person, so the Owner knows whose it is.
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
  const owners = (await tx.query(`SELECT id FROM app_user WHERE status = 'active' AND role = 'owner'`)).rows;
  if (!owners.length) return 0;
  const open = (await tx.query(
    `SELECT t.id, t.created_at, u.display_name AS person FROM triage_item t
     LEFT JOIN mailbox m ON m.id = t.mailbox_id AND m.tenant_id = t.tenant_id AND m.kind = 'personal'
     LEFT JOIN app_user u ON u.id = m.user_id AND u.tenant_id = m.tenant_id
     WHERE t.state = 'open' AND t.unhandled_alerted_at IS NULL ORDER BY t.created_at`)).rows;
  let sent = 0;
  for (const r of open) {
    if (!workingHoursPassed(new Date(r.created_at), now, clock.hours, clock.cal)) continue;
    const won = await tx.query(`UPDATE triage_item SET unhandled_alerted_at = $2 WHERE id = $1 AND state = 'open' AND unhandled_alerted_at IS NULL RETURNING id`, [r.id, now]);
    if (!won.rowCount) continue;
    const where = r.person ? `in the mailbox of ${r.person as string}` : 'that needs a person';
    for (const o of owners) {
      await tx.query(`INSERT INTO alert (tenant_id, user_id, kind, text) VALUES (app_current_tenant(), $1, 'mail_unhandled', $2)`, [o.id, `A mail ${where} has waited ${enCount(clock.hours, 'workhour')} with no decision.`]);
    }
    sent++;
  }
  return sent;
}
