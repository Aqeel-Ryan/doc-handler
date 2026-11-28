import { viewer, withTenant, withoutViewer, type Db, type Tx } from '@marsa/db';
import { audit, dbEntitlements, type ModuleName } from '@marsa/kernel';
import { receivables } from '../accounts.ts';
import { WorkflowError } from '../jobs.ts';

/**
 * Alert delivery, INTERNAL ONLY. An alert MARSA already holds for a person (user_alert) can also go to THAT person's own linked Telegram chat and/or their own verified email address,
 * when they asked for it (off by default, per kind), and a daily digest at the hour they chose. Nothing here can reach a customer or any address that is not the person's own: the
 * recipient is always read from the person's account (app_user.email, person_channel), never from the alert. Messages carry the reference and a short line, never a document or an attachment.
 */
export const NOTICE_KINDS = ['rule_alert', 'report_ready', 'task_assigned', 'customs_hold', 'arrival_moved', 'sanctions_hit', 'draft_ready'] as const;
export type NoticeKind = (typeof NOTICE_KINDS)[number];
export const TELEGRAM_APPROVABLE = ['status_update', 'payment_reminder'] as const;
const PER_HOUR = 20;

export interface Pref { telegram: boolean; email: boolean; kinds: NoticeKind[]; lang: 'en' | 'ar'; digest: boolean; digestHour: number }
const DEFAULT: Pref = { telegram: false, email: false, kinds: [], lang: 'en', digest: false, digestHour: 8 };

export async function getPref(tx: Tx, userId: string): Promise<Pref & { telegramLinked: boolean; emailVerified: boolean }> {
  const p = (await tx.query(`SELECT telegram, email, kinds, lang, digest, digest_hour FROM notice_pref WHERE user_id = $1`, [userId])).rows[0];
  // The language is the person's own (app_user.language, set when they switch language in the app), not a second setting (D-64).
  const userLang = ((await tx.query(`SELECT language FROM app_user WHERE id = $1`, [userId])).rows[0]?.language ?? 'en') as 'en' | 'ar';
  const tg = !!(await tx.query(`SELECT 1 FROM person_channel WHERE user_id = $1 AND kind = 'telegram' AND verified_at IS NOT NULL AND opted_in_at IS NOT NULL`, [userId])).rows[0];
  const em = !!(await tx.query(`SELECT 1 FROM app_user WHERE id = $1 AND email_verified_at IS NOT NULL`, [userId])).rows[0];
  return { ...(p ? { telegram: p.telegram, email: p.email, kinds: p.kinds, lang: userLang, digest: p.digest, digestHour: p.digest_hour } : { ...DEFAULT, lang: userLang }), telegramLinked: tg, emailVerified: em };
}

/** A person sets their own preferences. Telegram needs a linked chat and email a verified address, so nothing is switched on that could not be reached. */
export async function setPref(tx: Tx, actor: string, userId: string, i: Partial<Pref>): Promise<Pref> {
  const cur = await getPref(tx, userId);
  const next: Pref = { telegram: i.telegram ?? cur.telegram, email: i.email ?? cur.email, kinds: (i.kinds ?? cur.kinds), lang: i.lang ?? cur.lang, digest: i.digest ?? cur.digest, digestHour: i.digestHour ?? cur.digestHour };
  if (next.kinds.some((k) => !(NOTICE_KINDS as readonly string[]).includes(k))) throw new WorkflowError('invalid', 'That kind of alert cannot be sent.');
  if (!Number.isInteger(next.digestHour) || next.digestHour < 0 || next.digestHour > 23) throw new WorkflowError('invalid', 'The hour is 0 to 23.');
  if (next.telegram && !cur.telegramLinked) throw new WorkflowError('invalid', 'Link your Telegram chat on the Account page first.');
  if (next.email && !cur.emailVerified) throw new WorkflowError('invalid', 'Confirm your email address first.');
  await tx.query(
    `INSERT INTO notice_pref (tenant_id, user_id, telegram, email, kinds, lang, digest, digest_hour, updated_at) VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7, now())
     ON CONFLICT (tenant_id, user_id) DO UPDATE SET telegram = EXCLUDED.telegram, email = EXCLUDED.email, kinds = EXCLUDED.kinds, lang = EXCLUDED.lang, digest = EXCLUDED.digest, digest_hour = EXCLUDED.digest_hour, updated_at = now()`,
    [userId, next.telegram, next.email, [...new Set(next.kinds)], next.lang, next.digest, next.digestHour]);
  await audit(tx, { actor, action: 'notice_pref.set', entity: 'user', entityId: userId, data: { telegram: next.telegram, email: next.email, kinds: next.kinds.length, digest: next.digest } });
  return next;
}

// ── what the message says ──
type Lang = 'en' | 'ar';
const T = {
  open: { en: 'Open', ar: 'افتح' },
  report: { en: 'Your {report} report is ready.', ar: 'تقرير {report} جاهز.' },
  task: { en: 'New task for you: {title}', ar: 'مهمة جديدة لك: {title}' },
  hold: { en: '{label}: {ref}', ar: '{label}: {ref}' },
  hold_default: { en: 'Customs hold', ar: 'حجز جمركي' },
  arrival: { en: 'Arrival of {ref} moved {hours} hours {dir}.', ar: 'تغيّر موعد وصول {ref} بمقدار {hours} ساعة {dir}.' },
  later: { en: 'later', ar: 'لاحقاً' }, earlier: { en: 'earlier', ar: 'أبكر' },
  sanctions: { en: 'Possible sanctions match on {ref}: {hits} to review.', ar: 'احتمال تطابق مع قوائم العقوبات في {ref}: {hits} للمراجعة.' },
  draft: { en: 'A draft is waiting for you: {what} on {ref}. Read it, then send it yourself.', ar: 'مسودة بانتظارك: {what} على {ref}. اقرأها ثم أرسلها بنفسك.' },
  status_update: { en: 'a status update to the customer', ar: 'تحديث حالة للعميل' }, payment_reminder: { en: 'a payment reminder to the customer', ar: 'تذكير بالدفع للعميل' },
  digest: { en: 'Your day in MARSA', ar: 'يومك في MARSA' },
  d_tasks: { en: 'Open tasks', ar: 'مهام مفتوحة' }, d_alerts: { en: 'Unread alerts', ar: 'تنبيهات غير مقروءة' }, d_drafts: { en: 'Drafts waiting to be sent', ar: 'مسودات بانتظار الإرسال' },
  d_late: { en: 'Late invoices', ar: 'فواتير متأخرة' },
  subject: { en: 'MARSA: {t}', ar: 'MARSA: {t}' },
  footer: { en: 'You asked for these messages on your Account page. Turn them off there.', ar: 'طلبتَ هذه الرسائل من صفحة حسابك. يمكنك إيقافها من هناك.' },
} as const;
const fill = (s: string, v: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (_, k) => String(v[k] ?? ''));
const tr = (k: keyof typeof T, l: Lang, v: Record<string, string | number> = {}) => fill(T[k][l], v);
const abs = (base: string, href: string | null | undefined) => (href ? (/^https?:\/\//.test(href) ? href : `${base}${href.startsWith('/') ? '' : '/'}${href}`) : base);

export interface AlertRow { id: string; kind: NoticeKind; data: Record<string, any>; shipment_id: string | null; job_id: string | null }
export function noticeText(a: AlertRow, lang: Lang, base: string): { subject: string; body: string; buttons: Array<{ id: string; title: string }> | null } {
  const d = a.data ?? {};
  const ref = String(d.reference ?? '');
  let line = '', href: string | null = null, buttons: Array<{ id: string; title: string }> | null = null;
  switch (a.kind) {
    case 'rule_alert': line = String(d.text ?? ''); href = d.href ?? null; break;
    case 'report_ready': line = tr('report', lang, { report: String(d.report ?? '') }); href = '/insights'; break;
    case 'task_assigned': line = tr('task', lang, { title: String(d.title ?? '') }); href = d.link ?? '/tasks'; break;
    case 'customs_hold': line = tr('hold', lang, { label: String(d.label ?? tr('hold_default', lang)), ref }); href = a.shipment_id ? `/shipments/${a.shipment_id}` : null; break;
    case 'arrival_moved': { const h = Number(d.delta_hours ?? 0); line = tr('arrival', lang, { ref, hours: Math.abs(h), dir: tr(h > 0 ? 'later' : 'earlier', lang) }); href = a.shipment_id ? `/shipments/${a.shipment_id}` : null; break; }
    case 'sanctions_hit': line = tr('sanctions', lang, { ref, hits: Number(d.hits ?? 1) }); href = a.shipment_id ? `/shipments/${a.shipment_id}` : null; break;
    case 'draft_ready': {
      const what = tr((d.kind === 'payment_reminder' ? 'payment_reminder' : 'status_update') as 'status_update', lang);
      line = tr('draft', lang, { what, ref }); href = a.job_id ? `/jobs/${a.job_id}` : null;
      if (d.job_message_id && (TELEGRAM_APPROVABLE as readonly string[]).includes(d.kind)) buttons = [{ id: `d1:${d.job_message_id}`, title: lang === 'ar' ? 'اقرأ ووافق' : 'Read and approve' }];
      break;
    }
  }
  return { subject: tr('subject', lang, { t: line.slice(0, 120) }), body: `${line}\n${tr('open', lang)}: ${abs(base, href)}`, buttons };
}

// ── queueing ──
/** Alerts a person asked to get, on the channels they chose, once each (dedupe_key). Alerts older than 2 days, or made before they last changed their settings, are not sent. */
/** The module whose work an alert is about; the other kinds (tasks, rules, reports, sanctions, drafts) are Core's and are always sent. */
const NOTICE_MODULE: Partial<Record<string, ModuleName>> = { customs_hold: 'customs', arrival_moved: 'ops_docs' };

export async function queueNotices(tx: Tx, base: string): Promise<number> {
  let n = 0;
  const licensed = await dbEntitlements(tx).all();
  const rows = (await tx.query(
    `SELECT a.id, a.user_id, a.kind, a.data, a.shipment_id, a.job_id, p.telegram, p.email, u.language AS lang
       FROM user_alert a JOIN notice_pref p ON p.user_id = a.user_id JOIN app_user u ON u.id = a.user_id AND u.status = 'active'
      WHERE a.read_at IS NULL AND a.created_at > now() - interval '2 days' AND a.created_at >= p.updated_at AND a.kind = ANY (p.kinds) AND (p.telegram OR p.email)
        AND NOT EXISTS (SELECT 1 FROM notice_delivery d WHERE d.user_id = a.user_id AND d.dedupe_key = 'alert:' || a.id::text)
      ORDER BY a.created_at LIMIT 200`)).rows;
  for (const r of rows) {
    const needs = NOTICE_MODULE[r.kind];
    if (needs && !licensed.includes(needs)) continue; // an alert about a module the company does not have is not sent
    const t = noticeText({ id: r.id, kind: r.kind, data: r.data, shipment_id: r.shipment_id, job_id: r.job_id }, r.lang, base);
    for (const channel of ['telegram', 'email'] as const) {
      if (!r[channel]) continue;
      const recent = Number((await tx.query(`SELECT count(*) AS n FROM notice_delivery WHERE user_id = $1 AND channel = $2 AND kind <> 'digest' AND created_at > now() - interval '1 hour'`, [r.user_id, channel])).rows[0].n);
      const limited = recent >= PER_HOUR;
      const ins = await tx.query(
        `INSERT INTO notice_delivery (tenant_id, user_id, channel, kind, dedupe_key, subject, body, buttons, status, error) VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7, $8, $9) ON CONFLICT DO NOTHING`,
        [r.user_id, channel, r.kind, `alert:${r.id}`, t.subject, t.body, channel === 'telegram' && t.buttons ? JSON.stringify(t.buttons) : null, limited ? 'skipped' : 'pending', limited ? `More than ${PER_HOUR} an hour: the rest are in the app.` : null]);
      n += ins.rowCount ?? 0;
    }
  }
  return n;
}

const localParts = (now: Date, zone: string | null) => {
  let z = zone || 'UTC';
  try { new Intl.DateTimeFormat('en', { timeZone: z }); } catch { z = 'UTC'; }
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: z, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hour12: false }).formatToParts(now).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour) % 24 };
};

/** The daily digest: for each person who asked for it, once a local day, from their chosen hour: their tasks, unread alerts, drafts waiting, and (Accounts, Owner, Manager) late invoices. Nothing to say, nothing sent. */
export async function queueDigests(db: Db, tenantId: string, now: Date, base: string): Promise<number> {
  const people = await withTenant(db, tenantId, async (tx) => (await tx.query(
    `SELECT p.user_id, p.telegram, p.email, u.language AS lang, p.digest_hour, p.digest_last_on, u.timezone, u.role, u.department, u.shipment_scope
       FROM notice_pref p JOIN app_user u ON u.id = p.user_id AND u.status = 'active' WHERE p.digest AND (p.telegram OR p.email)`)).rows);
  let n = 0;
  for (const p of people) {
    const lp = localParts(now, p.timezone);
    if (lp.hour < p.digest_hour || (p.digest_last_on && String(p.digest_last_on.toISOString?.().slice(0, 10) ?? p.digest_last_on) >= lp.date)) continue;
    n += await withoutViewer(() => withTenant(db, tenantId, (tx) => viewer.run({ userId: p.user_id, scope: p.shipment_scope }, async () => {
      const lang: Lang = p.lang;
      const tasks = (await tx.query(`SELECT title FROM user_task WHERE user_id = $1 AND status = 'open' ORDER BY created_at DESC LIMIT 8`, [p.user_id])).rows.map((r) => r.title as string);
      const alerts = (await tx.query(`SELECT kind, data FROM user_alert WHERE user_id = $1 AND read_at IS NULL ORDER BY created_at DESC LIMIT 50`, [p.user_id])).rows;
      const drafts = Number((await tx.query(`SELECT count(*) AS n FROM job_message m JOIN job j ON j.id = m.job_id WHERE m.status = 'draft' AND j.assignee_user_id = $1`, [p.user_id])).rows[0].n);
      let late: string | null = null;
      if (['owner', 'manager'].includes(p.role) || p.department === 'accounts') {
        const l = (await receivables(tx, now)).filter((x) => x.days_overdue > 0);
        if (l.length) late = `${l.length}`;
      }
      const lines = [
        tasks.length ? `${tr('d_tasks', lang)} (${tasks.length}):\n${tasks.map((t) => `- ${t}`).join('\n')}` : '',
        alerts.length ? `${tr('d_alerts', lang)}: ${alerts.length}` : '', drafts ? `${tr('d_drafts', lang)}: ${drafts}` : '', late ? `${tr('d_late', lang)}: ${late}` : '',
      ].filter(Boolean);
      let made = 0;
      if (lines.length) {
        const body = `${lines.join('\n')}\n${tr('open', lang)}: ${base}/today\n${tr('footer', lang)}`;
        for (const channel of ['telegram', 'email'] as const) {
          if (!p[channel]) continue;
          const r = await tx.query(`INSERT INTO notice_delivery (tenant_id, user_id, channel, kind, dedupe_key, subject, body) VALUES (app_current_tenant(), $1, $2, 'digest', $3, $4, $5) ON CONFLICT DO NOTHING`,
            [p.user_id, channel, `digest:${lp.date}`, tr('subject', lang, { t: tr('digest', lang) }), body]);
          made += r.rowCount ?? 0;
        }
      }
      await tx.query(`UPDATE notice_pref SET digest_last_on = $2 WHERE user_id = $1`, [p.user_id, lp.date]);
      return made;
    })));
  }
  return n;
}

// ── sending (the worker does the sending; this says what is to be sent and records what happened) ──
export interface Pending { id: string; tenantId: string; userId: string; channel: 'telegram' | 'email'; kind: string; subject: string; body: string; buttons: Array<{ id: string; title: string }> | null; to: string | null; attempts: number }
/** What is waiting, with the address read from the person's own account. A person with no linked chat or no verified email gets "skipped", never another address. */
export async function pendingDeliveries(tx: Tx, tenantId: string, limit = 50): Promise<Pending[]> {
  const rows = (await tx.query(
    `SELECT d.id, d.user_id, d.channel, d.kind, d.subject, d.body, d.buttons, d.attempts, u.email, u.email_verified_at, u.status,
            (SELECT pc.address FROM person_channel pc WHERE pc.user_id = d.user_id AND pc.kind = 'telegram' AND pc.verified_at IS NOT NULL AND pc.opted_in_at IS NOT NULL) AS tg
       FROM notice_delivery d JOIN app_user u ON u.id = d.user_id WHERE d.status = 'pending' AND d.attempts < 3 ORDER BY d.created_at LIMIT $1`, [limit])).rows;
  const out: Pending[] = [];
  for (const r of rows) {
    const to = r.status !== 'active' ? null : r.channel === 'telegram' ? r.tg : r.email_verified_at ? r.email : null;
    if (!to) { await markDelivery(tx, r.id, 'skipped', r.channel === 'telegram' ? 'No linked Telegram chat.' : 'No verified email address.'); continue; }
    out.push({ id: r.id, tenantId, userId: r.user_id, channel: r.channel, kind: r.kind, subject: r.subject, body: r.body, buttons: r.buttons, to, attempts: r.attempts });
  }
  return out;
}
export async function markDelivery(tx: Tx, id: string, status: 'sent' | 'failed' | 'skipped', error: string | null = null): Promise<void> {
  await tx.query(`UPDATE notice_delivery SET status = CASE WHEN $2 = 'failed' AND attempts + 1 < 3 THEN 'pending' ELSE $2 END, attempts = attempts + CASE WHEN $2 = 'failed' THEN 1 ELSE 0 END, error = $3, sent_at = CASE WHEN $2 = 'sent' THEN now() ELSE sent_at END WHERE id = $1`, [id, status, error?.slice(0, 300) ?? null]);
}

/** A task made for a person by the system or someone else: they are told (an alert, which they can also get on their chosen channels). */
export async function alertTask(tx: Tx, userId: string, title: string, link: string): Promise<void> {
  await tx.query(`INSERT INTO user_alert (tenant_id, user_id, kind, data) VALUES (app_current_tenant(), $1, 'task_assigned', $2)`, [userId, JSON.stringify({ title: title.slice(0, 200), link })]);
}
/** A drafted customer message is waiting for the job's owner to read and send. */
export async function alertDraft(tx: Tx, job: { id: string; reference: string; assignee_user_id: string | null }, message: { id: string; kind: string }): Promise<void> {
  if (!job.assignee_user_id) return;
  await tx.query(`INSERT INTO user_alert (tenant_id, user_id, kind, job_id, data) VALUES (app_current_tenant(), $1, 'draft_ready', $2, $3)`, [job.assignee_user_id, job.id, JSON.stringify({ reference: job.reference, kind: message.kind, job_message_id: message.id })]);
}
