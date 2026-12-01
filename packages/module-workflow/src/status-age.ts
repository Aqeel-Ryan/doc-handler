import type { Tx } from '@marsa/db';
import { holidaySet } from './working-calendar.ts';
import { audit, endOfDayPassed, weekendNumbers, workingHoursBetween } from '@marsa/kernel';
import { escalationPeople, raiseTask } from './followups/checklist.ts';
import { rulesForJob } from './customs-country.ts';
import { addEvent } from './jobs.ts';

/**
 * Status-age escalation, the same for every country: the country profile lists rules of the form "the declaration's national status S has been held longer than N working hours (or past the end
 * of the day), and the thing it waits for has not happened" and the people to tell. A rule is one line of the profile's `status_age_rules`:
 *
 *   status | within | unless | to | title | action
 *   within: 24h (working hours, the country's weekend skipped) or eod (the end of the local day)
 *   unless: inspection_slot_recorded, duty_paid, port_charges_paid, gate_out, or - for none
 *   to:     declarants, owners, job: joined with +
 *
 * Each rule fires once for each time the declaration entered the status. Nothing here names a country.
 */
export interface AgeRule { status: string; hours: number | null; endOfDay: boolean; unless: string | null; to: Array<'declarants' | 'owners' | 'job'>; title: string; action: string }
const UNLESS = ['inspection_slot_recorded', 'duty_paid', 'port_charges_paid', 'gate_out'] as const;

export function parseAgeRule(line: string): AgeRule | null {
  const p = line.split('|').map((x) => x.trim());
  if (p.length < 6 || !p[0]) return null;
  const within = /^(\d{1,3})h$/i.exec(p[1]!), eod = /^eod$/i.test(p[1]!);
  if (!within && !eod) return null;
  const unless = p[2] === '-' || !p[2] ? null : p[2]!;
  if (unless && !(UNLESS as readonly string[]).includes(unless)) return null;
  const to = p[3]!.split('+').map((x) => x.trim()).filter((x): x is 'declarants' | 'owners' | 'job' => x === 'declarants' || x === 'owners' || x === 'job');
  if (!to.length) return null;
  return { status: p[0]!, hours: within ? Number(within[1]) : null, endOfDay: eod, unless, to, title: p[4]!, action: p.slice(5).join(' | ') };
}

async function satisfied(tx: Tx, jobId: string, unless: string | null): Promise<boolean> {
  if (!unless) return false;
  const q = {
    inspection_slot_recorded: `SELECT 1 FROM customs_declaration WHERE job_id = $1 AND inspection_at IS NOT NULL`,
    duty_paid: `SELECT 1 FROM customs_declaration WHERE job_id = $1 AND duty_paid_at IS NOT NULL`,
    port_charges_paid: `SELECT 1 FROM payment_request WHERE job_id = $1 AND purpose = 'port' AND status = 'paid'`,
    gate_out: `SELECT 1 FROM release_chain WHERE job_id = $1 AND gate_out_at IS NOT NULL`,
  }[unless as (typeof UNLESS)[number]];
  return !!(await tx.query(q, [jobId])).rows[0];
}

/** One look at one job: raises the tasks for the rules whose time has come. Returns what it did. */
export async function statusAgeTick(tx: Tx, jobId: string, now = new Date()): Promise<string[]> {
  const did: string[] = [];
  const j = (await tx.query(`SELECT reference, status, assignee_user_id, handed_to_user_id FROM job WHERE id = $1`, [jobId])).rows[0];
  if (!j || j.status !== 'open') return did;
  const d = (await tx.query(`SELECT national_status, national_status_at FROM customs_declaration WHERE job_id = $1`, [jobId])).rows[0] as { national_status: string | null; national_status_at: Date | null } | undefined;
  if (!d?.national_status || !d.national_status_at) return did;
  const rules = await rulesForJob(tx, jobId);
  if (rules.status !== 'ok') return did;
  const f = rules.profile.fields;
  const lines = Array.isArray(f.status_age_rules?.value) ? (f.status_age_rules!.value as unknown[]).map(String) : [];
  const weekend = weekendNumbers(f.weekend_days?.value), tz = typeof f.timezone?.value === 'string' ? (f.timezone.value as string) : 'UTC';
  const holidays = await holidaySet(tx);
  for (const line of lines) {
    const r = parseAgeRule(line);
    if (!r || r.status.toLowerCase() !== d.national_status.trim().toLowerCase()) continue;
    const at = new Date(d.national_status_at);
    const due = r.endOfDay ? endOfDayPassed(at, now, tz) : workingHoursBetween(at, now, weekend, tz, holidays) >= (r.hours ?? 0);
    if (!due || await satisfied(tx, jobId, r.unless)) continue;
    const key = `${r.title}@${at.toISOString()}`;
    if ((await tx.query(`SELECT 1 FROM job_event WHERE job_id = $1 AND kind = 'customs.status_age' AND data->>'key' = $2`, [jobId, key])).rows[0]) continue;
    const people = new Set<string>();
    for (const t of r.to) {
      if (t === 'declarants') for (const u of (await tx.query(`SELECT id FROM app_user WHERE status = 'active' AND role = 'customs_declarant'`)).rows) people.add(u.id);
      else if (t === 'owners') for (const u of (await tx.query(`SELECT id FROM app_user WHERE status = 'active' AND role IN ('owner', 'manager')`)).rows) people.add(u.id);
      else for (const u of await escalationPeople(tx, { assignee_user_id: j.assignee_user_id ?? null, handed_to_user_id: j.handed_to_user_id ?? null })) people.add(u);
    }
    await raiseTask(tx, [...people], `${j.reference}: ${r.title}`, `${d.national_status} since ${at.toISOString().slice(0, 16).replace('T', ' ')} UTC. ${r.action}`, `/jobs/${jobId}`, 'service:status-age');
    await addEvent(tx, jobId, { department: 'customs', kind: 'customs.status_age', actor: 'service:status-age', summary: `${r.title} (${d.national_status})`, data: { key } });
    await audit(tx, { actor: 'service:status-age', action: 'customs.status_age_escalated', entity: 'job', entityId: jobId, data: { status: d.national_status, rule: r.title } });
    did.push(`escalated: ${r.title}`);
  }
  return did;
}
