import { withoutTenant, withTenant, type Db, type Tx } from '@spot/db';
import { isWorkingNow, waAlertKey, type WorkingCalendar } from '@spot/kernel';
import type { WaTransport } from '../whatsapp/transport.ts';
import { identityOfUser, staffLine } from './identity.ts';
import { sendStaff, type StaffMessage } from './door.ts';
import { approvalFor, approvalWords, expirePresses, makePress, pendingApprovalOn } from './press.ts';
import { approvalShowId, limitState, pressButtonId, staffDate, windowOpen } from './rules.ts';
import { fillStaff, KIND_TEMPLATE, MORE_UPDATES, NEVER_ON_STAFF_LINE, STAFF_KINDS, type StaffTemplateName } from './templates.ts';

/**
 * THE ALERT DISPATCHER OF THE STAFF LINE (decision 67: "Updates follow ALERTS-QUIET.md: only when someone is waiting on that person"; WHATSAPP-TEMPLATES 3.1 and 3.4; WHATSAPP-RECONCILE 4.4 step 5).
 * It never raises an alert (ALERTS-QUIET decides that, unchanged) and never writes one: it COPIES an alert row that exists to the person's linked number, when ALL hold:
 *  - the person linked a number on the staff line, did not send STOP, and answered "on" for that kind (the ask-once choice wa_alert_<kind>, round 5.0; off until answered) before the alert was raised;
 *  - the kind may go on the staff line (never `sanctions`: the owner's ruling; never `account_locked`: the Admin has no staff line);
 *  - it is the company's working time (Owner's calendar); outside it the copy WAITS (queued) and goes at the next working moment, oldest first;
 *  - at most 6 copies an hour and 30 a working day per person; past either, ONE `spot_more_updates` with the count waiting (not counted in the limits);
 *  - at the moment of sending, someone is STILL waiting on the person (the alert is unread, the RFQ is still theirs and open, the request still pending...): otherwise the copy is dropped, not sent.
 * Words: the template's own fixed words (inside the window as a session message with a link; outside it as the template), never the alert row's text. Parameters: a reference, hours, a date or a count.
 */
export interface Dispatched { queued: number; sent: number; dropped: number; failed: number; more: number; outsideHours: boolean }
const ZERO: Dispatched = { queued: 0, sent: 0, dropped: 0, failed: 0, more: 0, outsideHours: false };

const ASSIGNEE_KINDS = new Set(['rfq_new', 'mail_on_rfq', 'partner_replied', 'customer_answered', 'review_open', 'draft_ready', 'chase_exhausted', 'approval_decided', 'approval_withdrawn']);
const APPROVAL_KINDS = new Set(['approval_needed', 'approval_reminder']);

async function calendarOf(tx: Tx): Promise<WorkingCalendar & { unclaimedHours: number; approvalHours: number; prices: boolean }> {
  const s = (await tx.query(`SELECT working_days, working_start, working_end, timezone, unclaimed_alert_hours, approval_wait_hours, whatsapp_prices_enabled FROM company_setting`)).rows[0];
  const holidays = new Set((await tx.query(`SELECT to_char(day, 'YYYY-MM-DD') AS d FROM company_holiday`)).rows.map((r) => r.d as string));
  return { workingDays: s.working_days, start: String(s.working_start).slice(0, 5), end: String(s.working_end).slice(0, 5), timeZone: s.timezone, holidays, unclaimedHours: Number(s.unclaimed_alert_hours), approvalHours: Number(s.approval_wait_hours), prices: s.whatsapp_prices_enabled === true };
}

/** Makes the queued copies of the alerts raised since the person answered "on" for the kind. Never a sanctions alert. */
export async function queueStaffAlerts(tx: Tx, connectionId: string, now: Date): Promise<number> {
  return (await tx.query(
    `INSERT INTO wa_staff_out (tenant_id, user_id, alert_id, kind, status, created_at)
     SELECT app_current_tenant(), a.user_id, a.id, 'alert', 'queued', $1
       FROM alert a JOIN whatsapp_identity i ON i.user_id = a.user_id AND i.tenant_id = a.tenant_id AND i.connection_id = $2
       JOIN unnest($5::text[], $6::text[]) AS k(kind, key) ON k.kind = a.kind
       JOIN user_choice p ON p.user_id = a.user_id AND p.tenant_id = a.tenant_id AND p.key = k.key AND p.value = 'on'
      WHERE a.kind = ANY($3::text[]) AND NOT (a.kind = ANY($4::text[])) AND a.read_at IS NULL AND a.created_at > $1::timestamptz - interval '2 days'
        AND a.created_at >= i.linked_at AND a.created_at >= p.answered_at AND i.stopped_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM wa_staff_out o WHERE o.alert_id = a.id AND o.tenant_id = a.tenant_id)
     ON CONFLICT DO NOTHING`, [now, connectionId, [...STAFF_KINDS], [...NEVER_ON_STAFF_LINE], [...STAFF_KINDS], STAFF_KINDS.map(waAlertKey)])).rowCount ?? 0;
}

interface Row { id: string; user_id: string; alert_id: string | null; kind: string | null; rfq_id: string | null; read_at: Date | null; alert_user: string | null; created: Date; status: string | null; assignee_id: string | null; reference: string | null }
/** Why nobody waits on the person any more (the copy is dropped), or null: someone still does. */
async function noLongerWaiting(tx: Tx, r: Row, now: Date): Promise<string | null> {
  if (!r.alert_id || !r.kind) return 'alert_gone';
  if (NEVER_ON_STAFF_LINE.has(r.kind) || !KIND_TEMPLATE[r.kind]) return 'never_on_staff_line';
  if (r.read_at) return 'read';
  if (r.alert_user !== r.user_id) return 'not_theirs';
  const me = await identityOfUser(tx, r.user_id, now);
  if (!me) return 'not_linked';
  if (me.stoppedAt) return 'stopped';
  if (!(await tx.query(`SELECT 1 FROM user_choice WHERE user_id = $1 AND key = $2 AND value = 'on'`, [r.user_id, waAlertKey(r.kind)])).rowCount) return 'switched_off';
  const open = r.status === 'open' || r.status === 'paused';
  if (ASSIGNEE_KINDS.has(r.kind) && (!r.rfq_id || !open || r.assignee_id !== r.user_id)) return 'moved_on';
  // colleague_answered (ALERTS-QUIET): the coordinator who holds the RFQ, else the one who asked: it still waits on this person while the RFQ is open and either theirs or held by nobody
  if (r.kind === 'colleague_answered' && (!r.rfq_id || !open || (r.assignee_id !== null && r.assignee_id !== r.user_id))) return 'moved_on';
  if (r.kind === 'rfq_unclaimed' && (!r.rfq_id || r.status !== 'open' || r.assignee_id)) return 'claimed';
  if (APPROVAL_KINDS.has(r.kind) && (!r.rfq_id || !(await pendingApprovalOn(tx, r.rfq_id, r.user_id)))) return 'decided';
  return null;
}

const linkFor = (who: { role: string; alsoCoordinator: boolean }, r: Row, env: NodeJS.ProcessEnv): string => {
  const origin = (env.WEB_ORIGIN || '').replace(/\/+$/, '');
  const works = who.role === 'coordinator' || (who.role === 'owner' && who.alsoCoordinator);
  const path = r.kind === 'lcl_digest_ready' ? '/account/lcl-digest' : !r.rfq_id ? (works ? '/inbox' : '/') : works ? `/inbox?rfq=${r.rfq_id}` : `/rfqs/${r.rfq_id}`;
  return origin ? `${origin}${path}` : path;
};
const dayOf = (iso: string): string => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso); return m ? staffDate(`${m[1]}-${m[2]}-${m[3]}T12:00:00Z`, 'UTC') : iso; };

/** The copy of one alert: inside the window the fixed words and a link (and, for an approval where prices are allowed, the request with Approve and Decline); outside it the template. */
async function copyOf(tx: Tx, r: Row, cal: Awaited<ReturnType<typeof calendarOf>>, now: Date, env: NodeJS.ProcessEnv): Promise<StaffMessage | null> {
  const name = KIND_TEMPLATE[r.kind!] as StaffTemplateName;
  const me = (await identityOfUser(tx, r.user_id, now))!;
  let params: string[];
  if (r.kind === 'mail_unhandled') params = [staffDate(r.created, cal.timeZone, true)];
  else if (r.kind === 'lcl_digest_ready') {
    const w = (await tx.query(`SELECT to_char(week_start, 'YYYY-MM-DD') AS w FROM lcl_digest WHERE user_id = $1 AND created_at <= $2::timestamptz + interval '1 minute' ORDER BY week_start DESC LIMIT 1`, [r.user_id, r.created])).rows[0]?.w as string | undefined;
    params = [w ? dayOf(w) : staffDate(r.created, cal.timeZone)];
  } else {
    if (!r.reference) return null;
    params = [r.reference, ...(r.kind === 'rfq_unclaimed' ? [String(cal.unclaimedHours)] : r.kind === 'approval_reminder' ? [String(cal.approvalHours)] : [])];
  }
  const requestId = APPROVAL_KINDS.has(r.kind!) && r.rfq_id ? await pendingApprovalOn(tx, r.rfq_id, r.user_id) : null;
  if (!windowOpen(me.lastInboundAt, now)) return { kind: 'template', name, params, buttonPayloads: requestId ? [approvalShowId(requestId)] : [] };
  const words = fillStaff(name, params);
  if (requestId && cal.prices) {
    const ask = await approvalFor(tx, requestId, r.user_id);
    if (ask) {
      const press = await makePress(tx, { userId: r.user_id, kind: 'approval', approvalId: ask.id, now });
      return { kind: 'buttons', text: `${approvalWords(ask)}\n${linkFor(me, r, env)}`, buttons: [{ id: pressButtonId(press, 'approve'), title: 'Approve' }, { id: pressButtonId(press, 'decline'), title: 'Decline' }] };
    }
  }
  return { kind: 'text', text: `${words}\n${linkFor(me, r, env)}` };
}

/** One company's pass: queue what is new, then (in working time only) send within the limits, re-checking each copy at the moment of sending. */
export async function dispatchStaff(tx: Tx, transport: WaTransport, now: Date, env: NodeJS.ProcessEnv = process.env): Promise<Dispatched> {
  const line = await staffLine(tx);
  if (!line?.enabled) return { ...ZERO };
  await expirePresses(tx, now);
  const out: Dispatched = { ...ZERO, queued: await queueStaffAlerts(tx, line.id, now) };
  const cal = await calendarOf(tx);
  if (!isWorkingNow(now, cal)) return { ...out, outsideHours: true };
  const since = (await tx.query(`SELECT (date_trunc('day', $1::timestamptz AT TIME ZONE $2) AT TIME ZONE $2) AS d`, [now, cal.timeZone])).rows[0].d as Date;
  const people = (await tx.query(`SELECT DISTINCT user_id FROM wa_staff_out WHERE status = 'queued' ORDER BY user_id`)).rows.map((x) => x.user_id as string);
  for (const userId of people) {
    const rows = (await tx.query(
      `SELECT o.id, o.user_id, o.alert_id, a.kind, a.rfq_id, a.read_at, a.user_id AS alert_user, coalesce(a.created_at, o.created_at) AS created, r.status, r.assignee_id, r.reference
         FROM wa_staff_out o LEFT JOIN alert a ON a.id = o.alert_id AND a.tenant_id = o.tenant_id LEFT JOIN rfq r ON r.id = a.rfq_id AND r.tenant_id = a.tenant_id
        WHERE o.user_id = $1 AND o.status = 'queued' ORDER BY coalesce(a.created_at, o.created_at), o.id FOR UPDATE OF o SKIP LOCKED`, [userId])).rows as Row[];
    const live: Row[] = [];
    for (const r of rows) {
      const why = await noLongerWaiting(tx, r, now);
      if (why) { await tx.query(`UPDATE wa_staff_out SET status = 'dropped', reason = $2 WHERE id = $1`, [r.id, why]); out.dropped++; }
      else live.push(r);
    }
    if (!live.length) continue;
    const c = (await tx.query(
      `SELECT count(*) FILTER (WHERE kind = 'alert' AND sent_at > $2::timestamptz - interval '1 hour')::int AS hour, count(*) FILTER (WHERE kind = 'alert' AND sent_at >= $3)::int AS today,
              count(*) FILTER (WHERE kind = 'more' AND sent_at > $2::timestamptz - interval '1 hour')::int AS more_hour,
              count(*) FILTER (WHERE kind = 'more' AND sent_at >= coalesce((SELECT x.sent_at FROM wa_staff_out x WHERE x.user_id = $1 AND x.kind = 'alert' AND x.status = 'sent' AND x.sent_at >= $3 ORDER BY x.sent_at OFFSET 29 LIMIT 1), 'infinity'))::int AS more_full
         FROM wa_staff_out WHERE user_id = $1 AND status = 'sent'`, [userId, now, since])).rows[0];
    const plan = limitState({ lastHour: c.hour, today: c.today, moreLastHour: c.more_hour, moreAfterDayFull: c.more_full, waiting: live.length });
    let sent = 0;
    for (const r of live.slice(0, plan.send)) {
      const m = await copyOf(tx, r, cal, now, env);
      if (!m) { await tx.query(`UPDATE wa_staff_out SET status = 'dropped', reason = 'no_reference' WHERE id = $1`, [r.id]); out.dropped++; continue; }
      const res = await sendStaff(tx, transport, { userId, message: m, now, out: { kind: 'alert', rowId: r.id }, env });
      if (res.ok) { out.sent++; sent++; } else out.failed++;
    }
    if (plan.more) {
      const waiting = live.length - sent;
      const me = await identityOfUser(tx, userId, now);
      if (me && waiting > 0) {
        const m: StaffMessage = windowOpen(me.lastInboundAt, now) ? { kind: 'text', text: fillStaff(MORE_UPDATES, [String(waiting)]) } : { kind: 'template', name: MORE_UPDATES, params: [String(waiting)] };
        if ((await sendStaff(tx, transport, { userId, message: m, now, out: { kind: 'more' }, env })).ok) out.more++;
      }
    }
  }
  return out;
}

/** Every company with a staff line switched on. One company failing never stops the others. */
export async function dispatchStaffAll(db: Db, transport: WaTransport, now: Date = new Date()): Promise<Dispatched[]> {
  const tenants = await withoutTenant(db, async (tx) => (await tx.query(`SELECT tenant_id FROM company_directory`)).rows.map((r) => r.tenant_id as string));
  const all: Dispatched[] = [];
  for (const t of tenants) {
    try { all.push(await withTenant(db, t, (tx) => dispatchStaff(tx, transport, now))); } catch (e) { console.error(`[worker] staff-line updates for a company failed: ${e instanceof Error ? e.message : 'failed'}`); }
  }
  return all;
}

/** The staff line's daily clean-up: answered messages after 14 days, failed link tries after a day, old codes and buttons, outgoing records after 30 days, and links idle for 90 days. */
export async function purgeStaffLine(tx: Tx, now: Date): Promise<void> {
  await tx.query(`DELETE FROM wa_staff_event WHERE created_at < $1::timestamptz - interval '14 days'`, [now]);
  await tx.query(`UPDATE wa_staff_event SET body_sealed = NULL, number_sealed = NULL WHERE handled_at IS NOT NULL AND (body_sealed IS NOT NULL OR number_sealed IS NOT NULL)`);
  await tx.query(`DELETE FROM whatsapp_link_try WHERE at < $1::timestamptz - interval '1 day'`, [now]);
  await tx.query(`DELETE FROM whatsapp_link_code WHERE expires_at < $1::timestamptz - interval '1 day'`, [now]);
  await tx.query(`DELETE FROM wa_staff_press WHERE expires_at < $1::timestamptz - interval '1 day'`, [now]);
  await tx.query(`DELETE FROM wa_staff_out WHERE created_at < $1::timestamptz - interval '30 days'`, [now]);
  await tx.query(`DELETE FROM whatsapp_identity WHERE coalesce(last_inbound_at, linked_at) < $1::timestamptz - interval '90 days'`, [now]);
}
export async function purgeStaffLineAll(db: Db, now: Date = new Date()): Promise<void> {
  const tenants = await withoutTenant(db, async (tx) => (await tx.query(`SELECT tenant_id FROM company_directory`)).rows.map((r) => r.tenant_id as string));
  for (const t of tenants) {
    try { await withTenant(db, t, (tx) => purgeStaffLine(tx, now)); } catch (e) { console.error(`[worker] staff-line purge for a company failed: ${e instanceof Error ? e.message : 'failed'}`); }
  }
}
