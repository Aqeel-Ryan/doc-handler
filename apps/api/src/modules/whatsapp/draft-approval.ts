import { viewer, withTenant, withoutViewer } from '@marsa/db';
import type { LinkedPerson, Out } from '@marsa/channels';
import { audit } from '@marsa/kernel';
import type { Deps } from '@marsa/module-consistency';
import { jobMessageHash, TELEGRAM_APPROVABLE } from '@marsa/module-workflow';
import type { AuthedRequest } from '../../common/auth.guard.ts';
import { mayUse } from '../../common/permission.guard.ts';

/**
 * Two-step approval of a drafted customer message from the person's own Telegram chat. It is the SAME act as pressing Send on the web, in two taps:
 *   step 1  ("Read and approve" on the draft alert): MARSA shows the exact recipient, subject and text, and notes the hash of what was shown (draft_approval_step);
 *   step 2  ("Yes, send this"): only if that step is still open (30 minutes), by the same person, and the draft still hashes the same, the message is sent THROUGH THE SEND ROUTE, which
 *           makes the ApprovalGate approval for exactly that hash, applies Sandbox, the hourly cap, the mailbox and every other rule. This file never claims, marks or sends a message itself.
 * Only status updates and payment reminders (the two kinds the automation drafts for customers) can be approved this way; everything else is done on the web. Telegram itself never carries a
 * message to the customer: the customer gets an email from the person's own mailbox, as ever.
 */
export const SEND_JOB_MESSAGE = Symbol('SEND_JOB_MESSAGE');
export type SendJobMessage = (req: AuthedRequest, id: string, body: unknown) => Promise<{ status: string; delivered_to?: string[]; sandbox?: boolean }>;
const STEP_MINUTES = 30;
const U = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const say = (text: string): Out[] => [{ kind: 'text', text }];

/** The request the Send route expects, for a person who is acting through their linked chat. */
export function chatRequest(p: LinkedPerson): AuthedRequest {
  return {
    tenantId: p.tenantId, actor: `user:${p.userId}`, sessionToken: null, service: null, headers: {}, method: 'TELEGRAM', path: '/telegram/approve',
    principal: { kind: 'user', userId: p.userId, tenantId: p.tenantId, role: p.role, department: p.department, functions: p.functions, capabilities: p.capabilities } as AuthedRequest['principal'],
    session: { sessionId: 'telegram', csrfHash: '', userId: p.userId, tenantId: p.tenantId, role: p.role, department: p.department, scope: p.scope, departmentId: null, departmentName: null, functions: p.functions, email: p.email, displayName: p.displayName, emailVerifiedAt: new Date(), onboardingDoneAt: null, timezone: p.timezone, tourHiddenAt: null, defaultModule: null, capabilities: p.capabilities },
  };
}

export function draftApprovalHook(deps: Deps, send: SendJobMessage) {
  return async (person: LinkedPerson, buttonId: string): Promise<Out[] | null> => {
    const [step, id, h] = buttonId.split(':');
    if (!id || !U.test(id) || !['d1', 'd2', 'dx'].includes(step!)) return null;
    const req = chatRequest(person);
    const run = <T>(fn: Parameters<typeof withTenant<T>>[2]) => viewer.run({ userId: person.userId, scope: person.scope }, () => withTenant(deps.db, person.tenantId, fn));
    const log = (action: string, data: Record<string, unknown>) => withoutViewer(() => withTenant(deps.db, person.tenantId, (tx) => audit(tx, { actor: req.actor, action, entity: 'job_message', entityId: id, data: { via: 'telegram', ...data } }))).catch(() => undefined);
    if (!mayUse(req.principal, 'message.approve_send')) { await log('message.telegram_refused', { reason: 'role' }); return say('Your role does not allow sending messages. Open it on the web instead.'); }

    // The draft, as this person may see it. Not found / not a draft / not an approvable kind all read the same.
    const m = await run(async (tx) => (await tx.query(
      `SELECT m.id, m.kind, m.status, m.to_addrs, m.cc_addrs, m.subject, m.body, m.channel, m.to_whatsapp, j.reference, j.id AS job_id FROM job_message m JOIN job j ON j.id = m.job_id WHERE m.id = $1`, [id])).rows[0]);
    if (!m || !['draft', 'failed'].includes(m.status) || m.channel === 'whatsapp' || !(TELEGRAM_APPROVABLE as readonly string[]).includes(m.kind)) {
      return say(m && m.status === 'sent' ? 'That message was already sent.' : 'That draft is not available to approve here. Open the job on the web.');
    }
    const hash = jobMessageHash(m);
    const web = `${(process.env.PUBLIC_BASE_URL ?? process.env.WEB_ORIGIN ?? '').replace(/\/$/, '')}/jobs/${m.job_id}`;

    if (step === 'dx') {
      await withoutViewer(() => withTenant(deps.db, person.tenantId, (tx) => tx.query(`UPDATE draft_approval_step SET finished_at = now(), outcome = 'cancelled' WHERE user_id = $1 AND job_message_id = $2 AND finished_at IS NULL`, [person.userId, id])));
      await log('message.telegram_cancelled', {});
      return say('Cancelled. Nothing was sent.');
    }
    if (step === 'd1') {
      await withoutViewer(() => withTenant(deps.db, person.tenantId, async (tx) => {
        await tx.query(`UPDATE draft_approval_step SET finished_at = now(), outcome = 'refused' WHERE user_id = $1 AND job_message_id = $2 AND finished_at IS NULL`, [person.userId, id]);
        await tx.query(`INSERT INTO draft_approval_step (tenant_id, user_id, job_message_id, content_hash) VALUES (app_current_tenant(), $1, $2, $3)`, [person.userId, id, hash]);
      }));
      await log('message.telegram_shown', { hash: hash.slice(0, 12) });
      const sandbox = await withoutViewer(() => withTenant(deps.db, person.tenantId, async (tx) => !!(await tx.query(`SELECT sandbox FROM company_setting`)).rows[0]?.sandbox)).catch(() => false);
      return [{ kind: 'buttons', text: `Read this carefully. It goes to the customer from YOUR mailbox.\n\nJob: ${m.reference}\nTo: ${(m.to_addrs as string[]).join(', ') || '(no address)'}${(m.cc_addrs as string[]).length ? `\nCc: ${(m.cc_addrs as string[]).join(', ')}` : ''}\nSubject: ${m.subject}\n\n${String(m.body).slice(0, 2400)}${String(m.body).length > 2400 ? '\n[…cut: the full text is on the web]' : ''}${sandbox ? '\n\nSandbox is on: it will go to the Owner\'s address instead.' : ''}\n\nWeb: ${web}`.slice(0, 3900), buttons: [{ id: `d2:${id}:${hash.slice(0, 16)}`, title: 'Yes, send this' }, { id: `dx:${id}`, title: 'Cancel' }] }];
    }
    // step 2
    const open = await withoutViewer(() => withTenant(deps.db, person.tenantId, async (tx) => (await tx.query(
      `UPDATE draft_approval_step SET finished_at = now() WHERE id = (SELECT id FROM draft_approval_step WHERE user_id = $1 AND job_message_id = $2 AND finished_at IS NULL AND shown_at > now() - make_interval(mins => $3) ORDER BY shown_at DESC LIMIT 1)
       RETURNING id, content_hash`, [person.userId, id, STEP_MINUTES])).rows[0]));
    const finish = (outcome: 'sent' | 'refused') => open && withoutViewer(() => withTenant(deps.db, person.tenantId, (tx) => tx.query(`UPDATE draft_approval_step SET outcome = $2 WHERE id = $1`, [open.id, outcome]))).catch(() => undefined);
    if (!open) { await log('message.telegram_refused', { reason: 'no_open_step' }); return say('That approval is no longer open (it lasts 30 minutes, and each is used once). Tap "Read and approve" on the alert again.'); }
    if (open.content_hash !== hash || !h || !hash.startsWith(h)) { await finish('refused'); await log('message.telegram_refused', { reason: 'changed' }); return say('The draft changed after you read it, so nothing was sent. Read it again.'); }
    try {
      const r = await send(req, id, { content_hash: hash });
      await finish('sent');
      await log('message.telegram_approved', { hash: hash.slice(0, 12), sandbox: !!r.sandbox });
      return say(`Sent${r.sandbox ? ' (Sandbox: to the Owner\'s address)' : ''}${r.delivered_to?.length ? ` to ${r.delivered_to.join(', ')}` : ''}. It is recorded on ${m.reference}.`);
    } catch (e) {
      await finish('refused');
      const why = (e as { message?: string; response?: { message?: string | string[] } }).response?.message ?? (e as Error).message ?? 'it could not be sent';
      await log('message.telegram_refused', { reason: 'send_refused', why: String(Array.isArray(why) ? why[0] : why).slice(0, 200) });
      return say(`Nothing was sent: ${Array.isArray(why) ? why[0] : why}`);
    }
  };
}
