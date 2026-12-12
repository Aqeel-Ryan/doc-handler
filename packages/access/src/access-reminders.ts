import { withoutTenant, withTenant, type Db } from '@spot/db';
import { audit } from '@spot/kernel';
import { dayOf, readAccessPeriod, reminderDue, type ReminderDay } from './access-period.ts';

/**
 * The access-end reminders (decision 74): 14, 7 and 1 days before a company's end date, an in-app notice (the bell) for each active Owner and Admin of that company, once per step.
 * A row in company_access_reminder records each one, so a second pass the same day makes nothing, and round 7.2's system email can send the same reminder later (rows whose email_sent_at is empty).
 * Nothing is sent from here and no mail is read. Run by the worker (a few times a day is enough).
 */
export function reminderText(end: string, days: ReminderDay): string {
  return days === 1
    ? `Your company's access to MARSA Spot ends tomorrow, ${end}. After that you can still look at your RFQs and export your data for 30 days.`
    : `Your company's access to MARSA Spot ends in ${days} days, on ${end}. After that you can still look at your RFQs and export your data for 30 days.`;
}

export async function accessRemindersAll(db: Db, now = new Date()): Promise<number> {
  const tenants = await withoutTenant(db, async (tx) => (await tx.query(`SELECT tenant_id FROM company_directory`)).rows.map((r) => r.tenant_id as string));
  let made = 0;
  for (const t of tenants) {
    try {
      made += await withTenant(db, t, async (tx) => {
        const p = await readAccessPeriod(tx);
        if (!p) return 0;
        const due = reminderDue(p.end, dayOf(now));
        if (due === null) return 0;
        const row = await tx.query(`INSERT INTO company_access_reminder (tenant_id, access_end, days_before) VALUES (app_current_tenant(), $1, $2) ON CONFLICT DO NOTHING RETURNING days_before`, [p.end, due]);
        if (!row.rowCount) return 0;
        const n = (await tx.query(
          `INSERT INTO alert (tenant_id, user_id, kind, text) SELECT app_current_tenant(), id, 'access_ending', $1 FROM app_user WHERE role IN ('owner', 'admin') AND status = 'active'`, [reminderText(p.end, due)])).rowCount ?? 0;
        await audit(tx, { actor: 'system:access', action: 'access.reminder', entity: 'company', entityId: null, data: { access_end: p.end, days_before: due, notified: n } });
        return 1;
      });
    } catch (e) { console.error(`[worker] access reminder for a company failed: ${e instanceof Error ? e.message : 'failed'}`); }
  }
  return made;
}
