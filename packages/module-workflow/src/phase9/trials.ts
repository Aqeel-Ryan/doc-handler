import { closeTenant } from '@marsa/access';
import { withTenant, withoutTenant, purgeTenantData, type Db } from '@marsa/db';

/**
 * The end of a trial (docs/guides/trials.md). A trial lasts 3 days from the owner's email confirmation, 25 requests, no card. When it has ended and a grace period has passed (7 days
 * unless TRIAL_ERASE_GRACE_HOURS says otherwise) without an upgrade or an extension from the operator, the company's data is ERASED: its stored document files, then every row (the company
 * is closed and purged: only the audit trail and a blanked company record remain). The account holder gets a confirmation email saying exactly that (no data in it). Needs the OWNER
 * database connection (the app role cannot delete most tables), so it runs as a scheduled script (tools/scripts/trial-erase.ts), not in the worker.
 */
export const TRIAL_GRACE_HOURS = () => Math.max(0, Number(process.env.TRIAL_ERASE_GRACE_HOURS ?? 168));   // 7 days

export interface TrialEraser {
  app: Db; owner: Db;
  /** Removes every version of an object key (the document store). */
  purgeObject: (key: string) => Promise<number>;
  /** The confirmation email; null when no mailer is set up (the erasure still happens and says the mail was not sent). */
  mail: ((to: string, subject: string, text: string) => Promise<void>) | null;
  now: Date; graceHours?: number; log?: (m: string) => void;
}
export interface Erased { tenantId: string; erased: boolean; reason?: string; objects: number; emailed: number; emailError: string | null }

/** Companies whose trial ended more than the grace period ago, that are still on the trial plan and still open. */
export async function dueTrials(app: Db, now: Date, graceHours = TRIAL_GRACE_HOURS()): Promise<string[]> {
  const tenants = await withoutTenant(app, async (tx) => (await tx.query(`SELECT tenant_id FROM tenant_directory WHERE status = 'active'`)).rows.map((r) => r.tenant_id as string));
  const cutoff = new Date(now.getTime() - graceHours * 3_600_000);
  const due: string[] = [];
  for (const t of tenants) {
    const hit = await withTenant(app, t, async (tx) => (await tx.query(`SELECT 1 FROM tenant_plan tp JOIN plan p ON p.id = tp.plan_id WHERE p.kind = 'trial' AND tp.status = 'trial' AND tp.trial_ends_at IS NOT NULL AND tp.trial_ends_at <= $1`, [cutoff])).rows[0]);
    if (hit) due.push(t);
  }
  return due;
}

export function confirmationText(company: string, erasedOn: string): { subject: string; text: string } {
  return {
    subject: 'Your MARSA trial data has been erased | تم مسح بيانات تجربتك في MARSA',
    text: [
      `Your MARSA trial for ${company} has ended, and on ${erasedOn} everything you put into it (shipments, documents, mail records, settings and people) was permanently erased. Nothing was kept except a record that the company existed and was closed.`,
      'If you would like to try MARSA again, sign up again at any time.',
      '', '---', '',
      `انتهت تجربتك لـ MARSA الخاصة بـ ${company}، وبتاريخ ${erasedOn} مُسح نهائياً كل ما أدخلتَه فيها (الشحنات والمستندات وسجلات البريد والإعدادات والأشخاص). لم يُحتفظ بأي شيء سوى سجل بأن الشركة كانت موجودة وأُغلقت.`,
      'إن أردت تجربة MARSA مرة أخرى فسجّل من جديد في أي وقت.',
    ].join('\n'),
  };
}

/** Erases one trial company (if it is still due), then tells its account holders. Never erases a company that was upgraded, extended or is not on a trial. */
export async function eraseTrial(e: TrialEraser, tenantId: string): Promise<Erased> {
  const out: Erased = { tenantId, erased: false, objects: 0, emailed: 0, emailError: null };
  const grace = e.graceHours ?? TRIAL_GRACE_HOURS();
  const cutoff = new Date(e.now.getTime() - grace * 3_600_000);
  // 1. Look again, inside the company, and collect what is needed: the owners' addresses and the stored files. Read before anything is deleted.
  const info = await withTenant(e.app, tenantId, async (tx) => {
    const due = (await tx.query(`SELECT 1 FROM tenant_plan tp JOIN plan p ON p.id = tp.plan_id WHERE p.kind = 'trial' AND tp.status = 'trial' AND tp.trial_ends_at IS NOT NULL AND tp.trial_ends_at <= $1`, [cutoff])).rows[0];
    if (!due) return null;
    return {
      company: (await tx.query(`SELECT name FROM tenant WHERE id = $1`, [tenantId])).rows[0]?.name as string,
      owners: (await tx.query(`SELECT email FROM app_user WHERE role = 'owner'`)).rows.map((r) => r.email as string),
      keys: [...new Set([
        ...(await tx.query(`SELECT object_key FROM document_version`)).rows.map((r) => r.object_key as string),
        ...(await tx.query(`SELECT raw_object_key FROM ingest_envelope WHERE raw_object_key IS NOT NULL`)).rows.map((r) => r.raw_object_key as string),
      ])],
    };
  });
  if (!info) return { ...out, reason: 'not due (upgraded, extended, or still inside the grace period)' };
  // 2. The stored document files first: a failure here stops the erasure with the rows still in place, so it can be run again.
  for (const key of info.keys) out.objects += await e.purgeObject(key);
  // 3. Close the company (everyone signed out, no sign-in) and delete every row.
  await withTenant(e.app, tenantId, (tx) => closeTenant(tx, tenantId, 'system:trial', 'The trial ended and was not upgraded', e.now));
  await purgeTenantData(e.owner, tenantId, { now: e.now, purgeObject: e.purgeObject });
  out.erased = true;
  // 4. Tell the account holders. The addresses were read before the erasure and are not kept anywhere afterwards.
  const msg = confirmationText(info.company, e.now.toISOString().slice(0, 10));
  if (!e.mail) out.emailError = 'No mailer is set up, so no confirmation was sent.';
  else for (const to of info.owners) {
    let lastError: string | null = null;
    for (let attempt = 0; attempt < 3; attempt++) { try { await e.mail(to, msg.subject, msg.text); out.emailed++; lastError = null; break; } catch (err) { lastError = (err as Error).message; } }
    if (lastError) out.emailError = lastError.slice(0, 300);
  }
  await e.app.query(`INSERT INTO trial_erasure (tenant_id, erased_at, confirmation_sent_at, confirmation_error) VALUES ($1, $2, $3, $4) ON CONFLICT (tenant_id) DO NOTHING`, [tenantId, e.now, out.emailed ? e.now : null, out.emailError]);
  e.log?.(`[trials] erased ${tenantId}: ${out.objects} file(s), ${out.emailed} confirmation(s) sent${out.emailError ? `, email problem: ${out.emailError}` : ''}`);
  return out;
}

export async function eraseDueTrials(e: TrialEraser): Promise<Erased[]> {
  const out: Erased[] = [];
  for (const t of await dueTrials(e.app, e.now, e.graceHours)) {
    try { out.push(await eraseTrial(e, t)); } catch (err) { e.log?.(`[trials] could not erase ${t}: ${(err as Error).message}`); out.push({ tenantId: t, erased: false, reason: (err as Error).message, objects: 0, emailed: 0, emailError: null }); }
  }
  return out;
}

// ── warnings ──
export function warningText(kind: 'last_day' | 'erasure', company: string, when: string): { subject: string; text: string } {
  return kind === 'last_day' ? {
    subject: 'Today is the last day of your MARSA trial | اليوم آخر يوم في تجربتك لـ MARSA',
    text: [`Your MARSA trial for ${company} ends ${when}. After that new emails and messages are held, not read. To keep your data, ask your account manager to upgrade or extend the trial.`, '', '---', '', `تنتهي تجربتك لـ MARSA الخاصة بـ ${company} في ${when}. بعد ذلك تُحجز الرسائل الجديدة ولا تُقرأ. للاحتفاظ ببياناتك اطلب من مدير حسابك الترقية أو التمديد.`].join('\n'),
  } : {
    subject: 'Your MARSA trial data will be erased in 48 hours | سيتم مسح بيانات تجربتك خلال 48 ساعة',
    text: [`Your MARSA trial for ${company} ended and its data (shipments, documents, mail records, settings and people) will be permanently erased on ${when}. To keep it, ask your account manager to upgrade or extend the trial before then.`, '', '---', '', `انتهت تجربتك لـ MARSA الخاصة بـ ${company} وسيُمسح نهائياً كل ما فيها (الشحنات والمستندات وسجلات البريد والإعدادات والأشخاص) بتاريخ ${when}. للاحتفاظ بها اطلب من مدير حسابك الترقية أو التمديد قبل ذلك.`].join('\n'),
  };
}

export interface WarnResult { lastDay: number; erasure: number; failed: number }
/** Sends the two warnings, once each, to the account holders (Owners): on the last trial day (within 24 hours of the end) and 48 hours before erasure. Needs only the app connection. */
export async function sendTrialWarnings(app: Db, now: Date, mail: ((to: string, subject: string, text: string) => Promise<void>) | null, graceHours = TRIAL_GRACE_HOURS()): Promise<WarnResult> {
  const out: WarnResult = { lastDay: 0, erasure: 0, failed: 0 };
  if (!mail) return out;
  const tenants = await withoutTenant(app, async (tx) => (await tx.query(`SELECT tenant_id FROM tenant_directory WHERE status = 'active'`)).rows.map((r) => r.tenant_id as string));
  for (const t of tenants) {
    await withTenant(app, t, async (tx) => {
      const p = (await tx.query(`SELECT tp.trial_ends_at, tp.trial_warned_last_day_at AS w1, tp.trial_warned_erasure_at AS w2 FROM tenant_plan tp JOIN plan p ON p.id = tp.plan_id WHERE p.kind = 'trial' AND tp.status = 'trial' AND tp.trial_ends_at IS NOT NULL`)).rows[0];
      if (!p) return;
      const ends = new Date(p.trial_ends_at), eraseAt = new Date(ends.getTime() + graceHours * 3_600_000);
      const dueLast = !p.w1 && now >= new Date(ends.getTime() - 24 * 3_600_000) && now < ends;
      // 48 hours before erasure; when the grace is shorter than that, from the end of the trial
      const dueErase = !p.w2 && now >= new Date(Math.max(ends.getTime(), eraseAt.getTime() - 48 * 3_600_000)) && now < eraseAt;
      if (!dueLast && !dueErase) return;
      const company = (await tx.query(`SELECT name FROM tenant WHERE id = $1`, [t])).rows[0]?.name as string;
      const owners = (await tx.query(`SELECT email FROM app_user WHERE role = 'owner' AND status = 'active'`)).rows.map((r) => r.email as string);
      for (const [due, kind, col, when] of [[dueLast, 'last_day', 'trial_warned_last_day_at', ends], [dueErase, 'erasure', 'trial_warned_erasure_at', eraseAt]] as const) {
        if (!due) continue;
        const m = warningText(kind, company, when.toISOString().slice(0, 16).replace('T', ' ') + ' UTC');
        let sent = 0;
        for (const to of owners) { try { await mail(to, m.subject, m.text); sent++; } catch { out.failed++; } }
        if (sent) { await tx.query(`UPDATE tenant_plan SET ${col} = $1`, [now]); if (kind === 'last_day') out.lastDay++; else out.erasure++; }
      }
    });
  }
  return out;
}
