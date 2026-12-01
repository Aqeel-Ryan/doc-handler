import type { Db, Tx } from '@marsa/db';
import { withTenant, withoutTenant } from '@marsa/db';
import { audit, dbEntitlements, MODULE_LABEL, MODULES, moduleStatus, unlicensedWork, type EntitlementRow, type ModuleName } from '@marsa/kernel';
import { raiseTask } from './followups/checklist.ts';
import { WorkflowError } from './jobs.ts';

/**
 * Switching a module on and off, a trial for each module, and the warnings before one ends. Nothing here deletes data: a module that is off keeps its rows, and they are there again when it is
 * switched back on. Every change is in the audit log with who made it. An Owner may start each module's trial once and switch a module off; making it active (a purchase) is the platform operator's.
 */
export const MODULE_TRIAL_DAYS = () => Math.max(1, Number(process.env.MODULE_TRIAL_DAYS ?? 14));
const DAY = 86_400_000;
const ROLE_LABEL_FALLBACK: Record<string, string> = { sales_manager: 'Sales manager', sales_coordinator: 'Sales coordinator', customs_declarant: 'Customs declarant', finance: 'Finance', staff: 'Staff' };

const rowOf = async (tx: Tx, module: ModuleName) => (await tx.query<EntitlementRow & { trial_used_at: Date | null }>(`SELECT module, enabled, starts_at, ends_at, status, trial_used_at FROM tenant_entitlement WHERE module = $1`, [module])).rows[0] ?? null;
const upsert = (tx: Tx, module: ModuleName, f: { enabled: boolean; status: string; ends_at: Date | null; starts_at: Date | null; trial_used_at?: Date | null }) =>
  tx.query(`INSERT INTO tenant_entitlement (tenant_id, module, enabled, status, starts_at, ends_at, trial_used_at) VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6)
            ON CONFLICT (tenant_id, module) DO UPDATE SET enabled = $2, status = $3, starts_at = $4, ends_at = $5, trial_used_at = COALESCE($6, tenant_entitlement.trial_used_at)`,
    [module, f.enabled, f.status, f.starts_at, f.ends_at, f.trial_used_at ?? null]);

export type ModuleAction = 'trial' | 'off' | 'activate';

/** Starts the module's trial: once per module per company. */
export async function startModuleTrial(tx: Tx, actor: string, module: ModuleName, now: Date): Promise<{ ends_at: Date }> {
  const r = await rowOf(tx, module);
  const status = moduleStatus(r ? [r] : [], module, now);
  if (status === 'trial' || status === 'active') throw new WorkflowError('conflict', `${MODULE_LABEL[module]} is already on.`);
  if (r?.trial_used_at) throw new WorkflowError('conflict', `The ${MODULE_LABEL[module]} trial has already been used. Ask for the module to be activated.`);
  const ends = new Date(now.getTime() + MODULE_TRIAL_DAYS() * DAY);
  await upsert(tx, module, { enabled: true, status: 'trial', starts_at: now, ends_at: ends, trial_used_at: now });
  await audit(tx, { actor, action: 'module.trial_started', entity: 'module', entityId: module, data: { module, ends_at: ends.toISOString() } });
  return { ends_at: ends };
}

/** Switches the module off now. Its data stays; switching it on again brings it back. */
export async function switchModuleOff(tx: Tx, actor: string, module: ModuleName, now: Date, reason?: string | null): Promise<void> {
  const r = await rowOf(tx, module);
  if (moduleStatus(r ? [r] : [], module, now) === 'off') throw new WorkflowError('conflict', `${MODULE_LABEL[module]} is already off.`);
  await upsert(tx, module, { enabled: false, status: 'off', starts_at: r?.starts_at ? new Date(r.starts_at) : null, ends_at: null });
  await audit(tx, { actor, action: 'module.off', entity: 'module', entityId: module, data: { module, reason: reason ?? null } });
  await notifyModuleOff(tx, module, now);
}

/** People whose work belongs to a module the company no longer has: their role, or all of their department's functions. */
export async function usersAffected(tx: Tx, module: ModuleName, now: Date = new Date()): Promise<Array<{ id: string; name: string; role: string }>> {
  const licensed = await dbEntitlements(tx, () => now).all();
  const rows = (await tx.query(`SELECT u.id, u.display_name, u.role, d.functions FROM app_user u LEFT JOIN company_department d ON d.tenant_id = u.tenant_id AND d.id = u.company_department_id WHERE u.status = 'active'`)).rows;
  return rows.filter((r) => unlicensedWork({ role: r.role, functions: r.functions ?? [] }, licensed).includes(module)).map((r) => ({ id: r.id, name: r.display_name, role: r.role }));
}

/**
 * A module was switched off (or has run out): the Owners and Managers get a task saying who is affected, and each affected person gets one saying their work needs the module. The Team
 * screen flags the same people for as long as the module stays off. Nothing is deleted or deactivated.
 */
export async function notifyModuleOff(tx: Tx, module: ModuleName, now: Date): Promise<number> {
  const label = MODULE_LABEL[module];
  const affected = await usersAffected(tx, module, now);
  const owners = (await tx.query(`SELECT id FROM app_user WHERE status = 'active' AND role IN ('owner', 'manager')`)).rows.map((r) => r.id as string);
  let n = await raiseTask(tx, owners, `${label} is switched off`, affected.length ? `${affected.length} ${affected.length === 1 ? 'person has' : 'people have'} work that belongs to ${label}: ${affected.map((a) => `${a.name} (${ROLE_LABEL_FALLBACK[a.role] ?? a.role})`).join(', ')}. They keep their logins; their ${label} screens are closed until the module is switched on again. Nothing was deleted.` : `Nobody's role belongs only to ${label}. Its data is kept and returns when it is switched on again.`, '/settings/modules', 'service:modules');
  n += await raiseTask(tx, affected.map((a) => a.id), `${label} is switched off for your company`, `Your work belongs to the ${label} module, which is off, so its screens are closed to you. Ask your Owner if it is meant to come back.`, '/tasks', 'service:modules');
  return n;
}

/** Operator: makes the module active (optionally until a date), ending a trial or a grace period. */
export async function activateModule(tx: Tx, actor: string, module: ModuleName, now: Date, until: Date | null = null): Promise<void> {
  await upsert(tx, module, { enabled: true, status: 'active', starts_at: now, ends_at: until });
  await audit(tx, { actor, action: 'module.activated', entity: 'module', entityId: module, data: { module, until: until?.toISOString() ?? null } });
}

/** What the Modules screen shows for each module. */
export async function moduleOverview(tx: Tx, now: Date) {
  const rows = (await tx.query(`SELECT module, ends_at, trial_used_at FROM tenant_entitlement`)).rows;
  const st = await dbEntitlements(tx, () => now).statuses();
  return MODULES.map((m) => {
    const r = rows.find((x) => x.module === m);
    return { module: m, label: MODULE_LABEL[m], status: st[m], ends_at: r?.ends_at ? new Date(r.ends_at).toISOString() : null, trial_available: !r?.trial_used_at && st[m] === 'off' };
  });
}

const KINDS = {
  trial_3d: (m: string, when: string) => ({ subject: `${m} trial ends in 3 days`, text: `Your ${m} trial ends on ${when}. Ask for the module to be activated to keep using it. Nothing is deleted if it ends: your data stays and is back when the module is on again.` }),
  trial_1d: (m: string, when: string) => ({ subject: `${m} trial ends tomorrow`, text: `Your ${m} trial ends on ${when}. After that the ${m} data can be read but nothing is sent or changed, for a short grace period, and then the module is off. Nothing is deleted.` }),
  off: (m: string, _w: string) => ({ subject: `${m} has switched off`, text: `The ${m} module has switched off. Its data is kept and returns when the module is switched on again. People whose work belongs to it are flagged on the Team screen.` }),
  trial_ended: (m: string, _w: string) => ({ subject: `${m} trial has ended`, text: `Your ${m} trial has ended. Its data can be read for now; nothing is sent or changed. Ask for the module to be activated to carry on.` }),
  grace_ending: (m: string, when: string) => ({ subject: `${m} will switch off on ${when}`, text: `The ${m} module switches off on ${when}. Its data is kept and returns when the module is switched on again.` }),
};
export type WarnKind = keyof typeof KINDS;

/** Sends each module's warnings once: 3 days and 1 day before its trial ends, when it ends, and 48 hours before the grace period does. To the Owners. */
export async function sendModuleWarnings(app: Db, now: Date, mail: ((to: string, subject: string, text: string) => Promise<void>) | null, graceHours = Math.max(0, Number(process.env.TRIAL_ERASE_GRACE_HOURS ?? 168))): Promise<Record<WarnKind, number> & { failed: number }> {
  const out = { trial_3d: 0, trial_1d: 0, trial_ended: 0, grace_ending: 0, off: 0, failed: 0 };
  if (!mail) return out;
  const tenants = await withoutTenant(app, async (tx) => (await tx.query(`SELECT tenant_id FROM tenant_directory WHERE status = 'active'`)).rows.map((r) => r.tenant_id as string));
  for (const t of tenants) {
    await withTenant(app, t, async (tx) => {
      const rows = (await tx.query(`SELECT module, status, ends_at FROM tenant_entitlement WHERE enabled AND ends_at IS NOT NULL AND status IN ('trial', 'grace')`)).rows;
      const due: Array<{ module: ModuleName; kind: WarnKind; ends: Date; when: Date }> = [];
      for (const r of rows) {
        if (!MODULES.includes(r.module)) continue;
        const ends = new Date(r.ends_at), graceEnd = new Date(ends.getTime() + graceHours * 3_600_000);
        const left = ends.getTime() - now.getTime();
        if (left > 0 && left <= 3 * DAY) due.push({ module: r.module, kind: 'trial_3d', ends, when: ends });
        if (left > 0 && left <= 1 * DAY) due.push({ module: r.module, kind: 'trial_1d', ends, when: ends });
        if (left <= 0 && now < graceEnd) due.push({ module: r.module, kind: 'trial_ended', ends, when: ends });
        if (left <= 0 && now < graceEnd && graceEnd.getTime() - now.getTime() <= 48 * 3_600_000) due.push({ module: r.module, kind: 'grace_ending', ends, when: graceEnd });
        if (left <= 0 && now >= graceEnd) due.push({ module: r.module, kind: 'off', ends, when: graceEnd });
      }
      if (!due.length) return;
      const owners = (await tx.query(`SELECT email FROM app_user WHERE role = 'owner' AND status = 'active'`)).rows.map((r) => r.email as string);
      for (const d of due) {
        const seen = await tx.query(`INSERT INTO module_warning (tenant_id, module, kind, period) VALUES (app_current_tenant(), $1, $2, $3) ON CONFLICT DO NOTHING RETURNING 1`, [d.module, d.kind, d.ends]);
        if (!seen.rows.length) continue;
        const m = KINDS[d.kind](MODULE_LABEL[d.module], d.when.toISOString().slice(0, 16).replace('T', ' ') + ' UTC');
        let sent = 0;
        for (const to of owners) { try { await mail(to, m.subject, m.text); sent++; } catch { out.failed++; } }
        if (d.kind === 'off') await notifyModuleOff(tx, d.module, now);
        if (sent) out[d.kind]++; else await tx.query(`DELETE FROM module_warning WHERE module = $1 AND kind = $2 AND period = $3`, [d.module, d.kind, d.ends]).catch(() => undefined);
      }
    });
  }
  return out;
}

/** What each module cost in model calls over the window, from llm_usage (a call is charged to the module its work was for; document reading and the assistant are Core). */
export async function modelCostByModule(tx: Tx, from: Date, to: Date): Promise<Array<{ module: string; calls: number; cost: number; unpriced_calls: number; currency: string | null }>> {
  return (await tx.query(
    `SELECT coalesce(module, 'core') AS module, count(*)::int AS calls, coalesce(sum(cost), 0)::float8 AS cost, count(*) FILTER (WHERE cost IS NULL)::int AS unpriced_calls, max(trim(currency)) AS currency
       FROM llm_usage WHERE at >= $1 AND at < $2 GROUP BY 1 ORDER BY 3 DESC, 1`, [from, to])).rows;
}
