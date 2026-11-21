import type { Tx } from '@marsa/db';
import { audit, MODULES } from '@marsa/kernel';
import { WorkflowError } from '../jobs.ts';

/**
 * Billing and metering. Plans and limits are DATA (plan, plan_module, tenant_plan); no price is invented: a price the owner has not supplied is NULL and reads "price not on file".
 * A company with NO tenant_plan row is unmetered: usage is recorded, nothing is limited or billed (this is how every company before Phase 9 behaves).
 *
 * WHAT IS ONE REQUEST (docs/guides/billing.md): one inbound email or chat message that MARSA was asked to process, counted ONCE.
 *   counted:  every new inbound email read from a connected mailbox, forwarded to the company's address, or dropped as an .eml; each reply in a thread is its own request; a forward by a
 *             colleague is one request (if the original later arrives with the same Message-ID it is the same request); attachments never multiply it; the number of recipients never does.
 *             A chat message counts only when it is processed into work: a file received from the chat (one request however many files), or a booking started from the chat.
 *   not counted: a duplicate (the same Message-ID seen again, by another mailbox, a resync or a second drop), our own mail (sent from the mailbox's own address), automatic replies and
 *             bounces (out of office, delivery failure), chat questions that are only lookups, link codes, help.
 *   held:     over the cap of a trial or a plan that blocks, after a trial ends, or on a cancelled plan: the request is recorded as not counted ("held"), and NOT read, so nothing is lost
 *             silently: the usage page says how many were held.
 */
export const REQUEST_KINDS = ['email', 'chat', 'drop', 'forward'] as const;
export type RequestKind = (typeof REQUEST_KINDS)[number];
export interface MeterInput { kind: RequestKind; dedupeKey: string; from?: string | null; subject?: string | null; own?: boolean; at?: Date }
export type MeterResult = { counted: boolean; process: boolean; reason: 'counted' | 'duplicate' | 'own_mail' | 'auto_reply' | 'bounce' | 'held_over_quota' | 'trial_ended' | 'plan_cancelled' };

const AUTO_SUBJECT = /^\s*(?:automatic reply|auto(?:matic)?[- ]?reply|autoreply|out of (?:the )?office|undeliverable|delivery status notification|mail delivery (?:failed|failure|subsystem)|returned mail|failure notice|رد تلقائي|خارج المكتب|لم يتم التسليم)/i;
const BOUNCE_FROM = /^(?:mailer-daemon|postmaster)@/i;

/** Pure: why this inbound mail is NOT a request, or null. */
export function exclusionReason(m: Pick<MeterInput, 'from' | 'subject' | 'own'>): 'own_mail' | 'auto_reply' | 'bounce' | null {
  if (m.own) return 'own_mail';
  if (m.from && BOUNCE_FROM.test(m.from.trim())) return 'bounce';
  if (m.subject && AUTO_SUBJECT.test(m.subject)) return 'auto_reply';
  return null;
}

export interface PlanRow { id: string; code: string; name: string; kind: 'trial' | 'paid' | 'internal'; currency: string | null; base_price: number | null; included_requests: number; overage_unit_price: number | null; overage_policy: 'bill' | 'block'; max_users: number | null; max_mailboxes: number | null; trial_days: number | null }
export interface TenantPlan extends PlanRow { status: 'trial' | 'active' | 'past_due' | 'cancelled'; period_anchor: string; trial_started_at: Date | null; trial_ends_at: Date | null; trial_request_limit: number | null; extra_modules: string[] }

export async function tenantPlan(tx: Tx): Promise<TenantPlan | null> {
  const r = (await tx.query(
    `SELECT p.id, p.code, p.name, p.kind, trim(p.currency) AS currency, p.base_price::float8 AS base_price, p.included_requests, p.overage_unit_price::float8 AS overage_unit_price, p.overage_policy, p.max_users, p.max_mailboxes, p.trial_days,
            t.status, to_char(t.period_anchor, 'YYYY-MM-DD') AS period_anchor, t.trial_started_at, t.trial_ends_at, t.trial_request_limit, t.extra_modules
       FROM tenant_plan t JOIN plan p ON p.id = t.plan_id`)).rows[0];
  return r ?? null;
}

const dim = (y: number, m: number) => new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
/** The billing period that contains `now`, anchored on the day of the month the plan started (clamped to short months). Half open: [start, end). */
export function periodOf(anchor: string, now: Date): { start: Date; end: Date } {
  const day = Number(anchor.slice(8, 10));
  const at = (y: number, m: number) => new Date(Date.UTC(y + Math.floor(m / 12), ((m % 12) + 12) % 12, Math.min(day, dim(y + Math.floor(m / 12), ((m % 12) + 12) % 12))));
  const y = now.getUTCFullYear();
  let m = now.getUTCMonth();
  let start = at(y, m);
  if (start > now) { m -= 1; start = at(y, m); }
  return { start, end: at(y, m + 1) };
}

/** The window requests are counted in: the trial window for a trial, else the billing period. */
function windowOf(p: TenantPlan, now: Date): { start: Date; end: Date | null } {
  if (p.kind === 'trial') return { start: p.trial_started_at ?? new Date(0), end: p.trial_ends_at };
  const w = periodOf(p.period_anchor, now);
  return { start: w.start, end: w.end };
}
const capOf = (p: TenantPlan) => (p.kind === 'trial' ? p.trial_request_limit ?? p.included_requests : p.included_requests);

async function countedIn(tx: Tx, start: Date, end: Date | null): Promise<number> {
  return Number((await tx.query(`SELECT count(*) AS n FROM usage_request WHERE counted AND at >= $1 AND ($2::timestamptz IS NULL OR at < $2)`, [start, end])).rows[0].n);
}

/** Records one inbound request once and says whether MARSA may process it. Never throws on a duplicate; a held request is recorded, not read. */
export async function countRequest(tx: Tx, m: MeterInput, now: Date = new Date()): Promise<MeterResult> {
  const at = m.at ?? now;
  const HELD = ['held_over_quota', 'trial_ended', 'plan_cancelled'];
  const seen = (await tx.query(`SELECT reason FROM usage_request WHERE dedupe_key = $1`, [m.dedupeKey])).rows[0] as { reason: string } | undefined;
  // Seen before and not held: the same request again (a resync, another mailbox, a second drop). A HELD one is looked at again: it is let through once the cap allows (an upgrade, an extension).
  if (seen && !HELD.includes(seen.reason)) return { counted: false, process: true, reason: 'duplicate' };
  const record = async (counted: boolean, reason: string) => {
    if (seen) await tx.query(`UPDATE usage_request SET counted = $2, reason = $3 WHERE dedupe_key = $1`, [m.dedupeKey, counted, reason]);
    else await tx.query(`INSERT INTO usage_request (tenant_id, dedupe_key, kind, counted, reason, at) VALUES (app_current_tenant(), $1, $2, $3, $4, $5) ON CONFLICT (tenant_id, dedupe_key) DO NOTHING`, [m.dedupeKey, m.kind, counted, reason, at]);
  };
  const excluded = seen ? null : exclusionReason(m);
  if (excluded) { await record(false, excluded); return { counted: false, process: true, reason: excluded }; }
  const plan = await tenantPlan(tx);
  if (plan) {
    const hold = async (reason: 'held_over_quota' | 'trial_ended' | 'plan_cancelled'): Promise<MeterResult> => { await record(false, reason); return { counted: false, process: false, reason }; };
    if (plan.kind === 'internal') { await record(true, 'counted'); return { counted: true, process: true, reason: 'counted' }; }   // the owner's own companies: recorded, never held
    if (plan.status === 'cancelled') return hold('plan_cancelled');
    if (plan.kind === 'trial' && plan.trial_ends_at && plan.trial_ends_at <= now) return hold('trial_ended');
    const w = windowOf(plan, now);
    if ((plan.kind === 'trial' || plan.overage_policy === 'block') && (await countedIn(tx, w.start, w.end)) >= capOf(plan)) return hold('held_over_quota');
  }
  await record(true, 'counted');
  return { counted: true, process: true, reason: 'counted' };
}

export const QUOTA_HELD_MESSAGE = 'This request was not read: your plan\'s requests are used up, or the trial has ended. Ask your Owner to upgrade, and send it again.';

// ── limits ──
export async function usageCounts(tx: Tx): Promise<{ users: number; mailboxes: number }> {
  return {
    users: Number((await tx.query(`SELECT count(*) AS n FROM app_user WHERE status = 'active'`)).rows[0].n),
    mailboxes: Number((await tx.query(`SELECT count(*) AS n FROM mailbox WHERE status <> 'disconnected'`)).rows[0].n),
  };
}
/** Refuses to add one more user or mailbox beyond the plan's limit (a company with no plan has no limit). */
export async function assertWithinLimit(tx: Tx, what: 'users' | 'mailboxes', adding = 1): Promise<void> {
  const plan = await tenantPlan(tx);
  if (!plan) return;
  const max = what === 'users' ? plan.max_users : plan.max_mailboxes;
  if (max == null) return;
  let used = (await usageCounts(tx))[what];
  // an invite still open will become a person, so it counts toward the limit
  if (what === 'users') used += Number((await tx.query(`SELECT count(*) AS n FROM auth_token WHERE tenant_id = app_current_tenant() AND purpose = 'invite' AND used_at IS NULL AND revoked_at IS NULL AND expires_at > now()`)).rows[0].n);
  if (used + adding > max) throw new WorkflowError('conflict', `Your plan ${plan.kind === 'trial' ? '(the trial) ' : ''}allows ${max} ${what === 'users' ? (max === 1 ? 'person' : 'people') : (max === 1 ? 'mailbox' : 'mailboxes')}, and ${used} ${used === 1 ? 'is' : 'are'} in use.`);
}

/** Connecting a mailbox: allowed when the person already has one of that kind (it is replaced or upgraded), else it must fit the plan. */
export async function assertCanAddMailbox(tx: Tx, userId: string, provider: 'google' | 'imap' | 'microsoft'): Promise<void> {
  if ((await tx.query(`SELECT 1 FROM mailbox WHERE user_id = $1 AND provider = $2 AND status <> 'disconnected'`, [userId, provider])).rows[0]) return;
  await assertWithinLimit(tx, 'mailboxes');
}

// ── what the company sees ──
export interface Usage {
  plan: { code: string; name: string; kind: string; status: string; currency: string | null; base_price: number | null; overage_unit_price: number | null; overage_policy: string } | null;
  period: { start: string; end: string | null } | null;
  requests: { used: number; included: number | null; overage: number; held: number; excluded: number; by_kind: Record<string, number>; left: number | null };
  limits: { users: { used: number; max: number | null }; mailboxes: { used: number; max: number | null } };
  modules: Array<{ module: string; included: boolean; addon_price: number | null; enabled: boolean }>;
  trial: { ends_at: string | null; seconds_left: number | null; requests_left: number; ended: boolean } | null;
  prices_on_file: boolean;
  note: string;
}
export async function usageSummary(tx: Tx, now: Date = new Date()): Promise<Usage> {
  const plan = await tenantPlan(tx);
  const counts = await usageCounts(tx);
  const ent = new Map((await tx.query(`SELECT module, enabled, starts_at, ends_at FROM tenant_entitlement`)).rows.map((r) => [r.module as string, r.enabled && (!r.ends_at || new Date(r.ends_at) > now) && (!r.starts_at || new Date(r.starts_at) <= now)]));
  if (!plan) {
    const all = (await tx.query(`SELECT count(*) FILTER (WHERE counted) AS used, count(*) FILTER (WHERE reason IN ('held_over_quota', 'trial_ended', 'plan_cancelled')) AS held FROM usage_request WHERE at >= date_trunc('month', $1::timestamptz)`, [now])).rows[0];
    return { plan: null, period: null, requests: { used: Number(all.used), included: null, overage: 0, held: Number(all.held), excluded: 0, by_kind: {}, left: null }, limits: { users: { used: counts.users, max: null }, mailboxes: { used: counts.mailboxes, max: null } },
      modules: MODULES.map((module) => ({ module, included: true, addon_price: null, enabled: !!ent.get(module) })), trial: null, prices_on_file: false, note: 'No plan is assigned to this company: usage is recorded, nothing is limited or billed.' };
  }
  const w = windowOf(plan, now);
  const rows = (await tx.query(`SELECT kind, counted, reason, count(*)::int AS n FROM usage_request WHERE at >= $1 AND ($2::timestamptz IS NULL OR at < $2) GROUP BY kind, counted, reason`, [w.start, w.end])).rows;
  const used = rows.filter((r) => r.counted).reduce((a, r) => a + r.n, 0);
  const held = rows.filter((r) => ['held_over_quota', 'trial_ended', 'plan_cancelled'].includes(r.reason)).reduce((a, r) => a + r.n, 0);
  const excluded = rows.filter((r) => !r.counted && !['held_over_quota', 'trial_ended', 'plan_cancelled'].includes(r.reason)).reduce((a, r) => a + r.n, 0);
  const by_kind: Record<string, number> = {};
  for (const r of rows.filter((x) => x.counted)) by_kind[r.kind] = (by_kind[r.kind] ?? 0) + r.n;
  const cap = capOf(plan);
  const pm = (await tx.query(`SELECT module, included, addon_price::float8 AS addon_price FROM plan_module WHERE plan_id = $1`, [plan.id])).rows;
  const modules = MODULES.map((module) => { const r = pm.find((x) => x.module === module); return { module, included: !!r?.included || plan.extra_modules.includes(module), addon_price: r?.addon_price ?? null, enabled: !!ent.get(module) }; });
  const ended = plan.kind === 'trial' && !!plan.trial_ends_at && plan.trial_ends_at <= now;
  const priced = plan.kind === 'paid' && plan.base_price != null && plan.overage_unit_price != null;
  return {
    plan: { code: plan.code, name: plan.name, kind: plan.kind, status: plan.status, currency: plan.currency, base_price: plan.base_price, overage_unit_price: plan.overage_unit_price, overage_policy: plan.overage_policy },
    period: { start: w.start.toISOString(), end: w.end ? w.end.toISOString() : null },
    requests: plan.kind === 'internal' ? { used, included: null, overage: 0, held, excluded, by_kind, left: null } : { used, included: cap, overage: Math.max(0, used - cap), held, excluded, by_kind, left: Math.max(0, cap - used) },
    limits: { users: { used: counts.users, max: plan.max_users }, mailboxes: { used: counts.mailboxes, max: plan.max_mailboxes } },
    modules,
    trial: plan.kind === 'trial' ? { ends_at: plan.trial_ends_at ? plan.trial_ends_at.toISOString() : null, seconds_left: plan.trial_ends_at ? Math.max(0, Math.round((plan.trial_ends_at.getTime() - now.getTime()) / 1000)) : null, requests_left: Math.max(0, cap - used), ended } : null,
    prices_on_file: priced,
    note: plan.kind === 'internal' ? 'This is an internal company: no limits, nothing is invoiced.' : plan.kind === 'trial' ? (plan.trial_ends_at ? '' : 'The trial starts when you confirm your email address.') : priced ? '' : 'Prices for this plan are not on file yet: no amount is shown or charged until your account manager enters them.',
  };
}

// ── entitlements follow the plan ──
/** Switches the company's modules to what its plan includes plus its add-ons; a trial's modules end with the trial. */
export async function syncEntitlements(tx: Tx, now: Date = new Date()): Promise<void> {
  const plan = await tenantPlan(tx);
  if (!plan) return;
  const pm = (await tx.query(`SELECT module, included FROM plan_module WHERE plan_id = $1`, [plan.id])).rows;
  for (const module of MODULES) {
    const on = !!pm.find((x) => x.module === module)?.included || plan.extra_modules.includes(module);
    const ends = plan.kind === 'trial' ? plan.trial_ends_at : null;
    await tx.query(`INSERT INTO tenant_entitlement (tenant_id, module, enabled, ends_at) VALUES (app_current_tenant(), $1, $2, $3) ON CONFLICT (tenant_id, module) DO UPDATE SET enabled = EXCLUDED.enabled, ends_at = EXCLUDED.ends_at`, [module, on, on ? ends : null]);
  }
  void now;
}

// ── operator: plans as data ──
export interface PlanInput { code: string; name: string; kind?: 'trial' | 'paid' | 'internal'; currency?: string | null; basePrice?: number | null; includedRequests: number; overageUnitPrice?: number | null; overagePolicy?: 'bill' | 'block'; maxUsers?: number | null; maxMailboxes?: number | null; trialDays?: number | null; modules: Array<{ module: string; included?: boolean; addonPrice?: number | null }>; note?: string | null }
export async function savePlan(tx: Tx, actor: string, i: PlanInput): Promise<string> {
  if (!/^[a-z][a-z0-9_-]{1,30}$/.test(i.code)) throw new WorkflowError('invalid', 'The plan code is lowercase letters, digits, - or _, starting with a letter.');
  if ((i.basePrice != null || i.overageUnitPrice != null) && !/^[A-Za-z]{3}$/.test(i.currency ?? '')) throw new WorkflowError('invalid', 'A plan with a price needs its currency.');
  for (const m of i.modules) if (!(MODULES as readonly string[]).includes(m.module)) throw new WorkflowError('invalid', `Unknown module “${m.module}”.`);
  const id = (await tx.query(
    `INSERT INTO plan (code, name, kind, currency, base_price, included_requests, overage_unit_price, overage_policy, max_users, max_mailboxes, trial_days, note, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
     ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name, kind = EXCLUDED.kind, currency = EXCLUDED.currency, base_price = EXCLUDED.base_price, included_requests = EXCLUDED.included_requests, overage_unit_price = EXCLUDED.overage_unit_price,
       overage_policy = EXCLUDED.overage_policy, max_users = EXCLUDED.max_users, max_mailboxes = EXCLUDED.max_mailboxes, trial_days = EXCLUDED.trial_days, note = EXCLUDED.note RETURNING id`,
    [i.code, i.name, i.kind ?? 'paid', i.currency?.toUpperCase() ?? null, i.basePrice ?? null, i.includedRequests, i.overageUnitPrice ?? null, i.overagePolicy ?? 'bill', i.maxUsers ?? null, i.maxMailboxes ?? null, i.trialDays ?? null, i.note ?? null, actor])).rows[0].id as string;
  await tx.query(`DELETE FROM plan_module WHERE plan_id = $1`, [id]);
  for (const m of i.modules) await tx.query(`INSERT INTO plan_module (plan_id, module, included, addon_price) VALUES ($1, $2, $3, $4)`, [id, m.module, m.included ?? true, m.addonPrice ?? null]);
  return id;
}

/** The operator puts a company on a plan (and its modules follow). A paid plan starts its billing period today. */
export async function assignPlan(tx: Tx, actor: string, planCode: string, o: { extraModules?: string[]; note?: string | null; now?: Date } = {}): Promise<void> {
  const plan = (await tx.query(`SELECT id, kind, active FROM plan WHERE code = $1`, [planCode])).rows[0];
  if (!plan || !plan.active) throw new WorkflowError('not_found', 'No such plan.');
  for (const m of o.extraModules ?? []) if (!(MODULES as readonly string[]).includes(m)) throw new WorkflowError('invalid', `Unknown module “${m}”.`);
  const now = o.now ?? new Date();
  await tx.query(
    `INSERT INTO tenant_plan (tenant_id, plan_id, status, period_anchor, extra_modules, note, changed_by, changed_at) VALUES (app_current_tenant(), $1, $2, $3::date, $4, $5, $6, $7)
     ON CONFLICT (tenant_id) DO UPDATE SET plan_id = EXCLUDED.plan_id, status = EXCLUDED.status, extra_modules = EXCLUDED.extra_modules, note = EXCLUDED.note, changed_by = EXCLUDED.changed_by, changed_at = EXCLUDED.changed_at,
       trial_started_at = CASE WHEN EXCLUDED.status = 'trial' THEN tenant_plan.trial_started_at ELSE NULL END, trial_ends_at = CASE WHEN EXCLUDED.status = 'trial' THEN tenant_plan.trial_ends_at ELSE NULL END, trial_request_limit = CASE WHEN EXCLUDED.status = 'trial' THEN tenant_plan.trial_request_limit ELSE NULL END,
       period_anchor = CASE WHEN tenant_plan.plan_id = EXCLUDED.plan_id THEN tenant_plan.period_anchor ELSE EXCLUDED.period_anchor END`,
    [plan.id, plan.kind === 'trial' ? 'trial' : 'active', now.toISOString().slice(0, 10), o.extraModules ?? [], o.note ?? null, actor, now]);
  await syncEntitlements(tx, now);
  await audit(tx, { actor, action: 'billing.plan_assigned', entity: 'tenant_plan', entityId: planCode, data: { extra_modules: o.extraModules ?? [] } });
}

// ── trial ──
/** The clock starts when the owner confirms their email: trial_days from then, and the request cap from the plan. Once only. */
export async function startTrial(tx: Tx, now: Date = new Date()): Promise<boolean> {
  const p = await tenantPlan(tx);
  if (!p || p.kind !== 'trial' || p.trial_started_at) return false;
  const ends = new Date(now.getTime() + (p.trial_days ?? 3) * 86_400_000);
  await tx.query(`UPDATE tenant_plan SET trial_started_at = $1, trial_ends_at = $2, trial_request_limit = COALESCE(trial_request_limit, $3) WHERE tenant_id = app_current_tenant()`, [now, ends, p.included_requests]);
  await syncEntitlements(tx, now);
  await audit(tx, { actor: 'system:trial', action: 'billing.trial_started', entity: 'tenant_plan', entityId: p.code, data: { ends_at: ends.toISOString(), requests: p.included_requests } });
  return true;
}
/** The operator gives a trial more time and/or more requests (with a reason). A trial that already ended and was not erased starts again from now. */
export async function extendTrial(tx: Tx, actor: string, o: { addDays?: number; addRequests?: number; reason: string; now?: Date }): Promise<{ endsAt: Date; requestLimit: number }> {
  const why = o.reason.trim();
  if (why.length < 3) throw new WorkflowError('invalid', 'Give a reason (a few words). It is written to the audit trail.');
  const days = o.addDays ?? 0, reqs = o.addRequests ?? 0;
  if (!Number.isInteger(days) || days < 0 || days > 60 || !Number.isInteger(reqs) || reqs < 0 || reqs > 1000 || (days === 0 && reqs === 0)) throw new WorkflowError('invalid', 'Add 1 to 60 days and/or 1 to 1000 requests.');
  const now = o.now ?? new Date();
  const p = await tenantPlan(tx);
  if (!p || p.kind !== 'trial') throw new WorkflowError('conflict', 'This company is not on a trial.');
  const base = p.trial_ends_at && p.trial_ends_at > now ? p.trial_ends_at : now;
  const ends = new Date(base.getTime() + days * 86_400_000);
  const limit = (p.trial_request_limit ?? p.included_requests) + reqs;
  await tx.query(`UPDATE tenant_plan SET trial_started_at = COALESCE(trial_started_at, $1), trial_ends_at = $2, trial_request_limit = $3, changed_by = $4, changed_at = $1, trial_warned_last_day_at = NULL, trial_warned_erasure_at = NULL WHERE tenant_id = app_current_tenant()`, [now, days ? ends : (p.trial_ends_at ?? ends), limit, actor]);
  await syncEntitlements(tx, now);
  await audit(tx, { actor, action: 'billing.trial_extended', entity: 'tenant_plan', entityId: p.code, data: { add_days: days, add_requests: reqs, reason: why } });
  return { endsAt: days ? ends : (p.trial_ends_at ?? ends), requestLimit: limit };
}

/** The operator ends a trial now (with a reason): new requests are held from this moment, and the erasure clock (the grace period) starts. */
export async function endTrial(tx: Tx, actor: string, reason: string, now: Date = new Date()): Promise<void> {
  if (reason.trim().length < 3) throw new WorkflowError('invalid', 'Give a reason (a few words). It is written to the audit trail.');
  const p = await tenantPlan(tx);
  if (!p || p.kind !== 'trial') throw new WorkflowError('conflict', 'This company is not on a trial.');
  await tx.query(`UPDATE tenant_plan SET trial_started_at = COALESCE(trial_started_at, $1), trial_ends_at = $1, changed_by = $2, changed_at = $1 WHERE tenant_id = app_current_tenant()`, [now, actor]);
  await syncEntitlements(tx, now);
  await audit(tx, { actor, action: 'billing.trial_ended', entity: 'tenant_plan', entityId: p.code, data: { reason: reason.trim() } });
}

// ── manual invoices (no payment provider needed) ──
export interface BillingInvoiceLine { description: string; quantity: number; unit_price: number | null; amount: number | null }
/** A DRAFT invoice for the billing period that ended, from plan rows only: where a price is not on file the line says so and has no amount. One per period. */
export async function draftBillingInvoice(tx: Tx, actor: string, periodStart: Date, now: Date = new Date()): Promise<{ id: string; incomplete: boolean; subtotal: number | null }> {
  const plan = await tenantPlan(tx);
  if (!plan || plan.kind !== 'paid') throw new WorkflowError('conflict', 'Only a company on a paid plan is invoiced.');
  const start = periodOf(plan.period_anchor, periodStart).start;
  const end = periodOf(plan.period_anchor, new Date(start.getTime() + 32 * 86_400_000)).start > start ? periodOf(plan.period_anchor, start).end : start;
  const used = await countedIn(tx, start, end);
  const over = Math.max(0, used - plan.included_requests);
  const lines: BillingInvoiceLine[] = [];
  lines.push({ description: `Plan ${plan.name}: ${plan.included_requests} requests included`, quantity: 1, unit_price: plan.base_price, amount: plan.base_price });
  lines.push({ description: `Requests over the ${plan.included_requests} included (${used} used)`, quantity: over, unit_price: plan.overage_unit_price, amount: over === 0 ? 0 : plan.overage_unit_price == null ? null : Math.round(over * plan.overage_unit_price * 100) / 100 });
  const pm = (await tx.query(`SELECT module, included, addon_price::float8 AS addon_price FROM plan_module WHERE plan_id = $1`, [plan.id])).rows;
  for (const m of plan.extra_modules) { const r = pm.find((x) => x.module === m); lines.push({ description: `Add-on module: ${m}`, quantity: 1, unit_price: r?.addon_price ?? null, amount: r?.addon_price ?? null }); }
  const incomplete = lines.some((l) => l.amount == null);
  const subtotal = lines.every((l) => l.amount == null) ? null : Math.round(lines.reduce((a, l) => a + (l.amount ?? 0), 0) * 100) / 100;
  const n = Number((await tx.query(`SELECT count(*) AS n FROM billing_invoice`)).rows[0].n) + 1;
  const number = `INV-${start.getUTCFullYear()}${String(start.getUTCMonth() + 1).padStart(2, '0')}-${String(n).padStart(4, '0')}`;
  const r = await tx.query(`INSERT INTO billing_invoice (tenant_id, number, period_start, period_end, currency, lines, subtotal, incomplete, created_by) VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7, $8) ON CONFLICT (tenant_id, period_start, period_end) DO NOTHING RETURNING id`,
    [number, start.toISOString().slice(0, 10), end.toISOString().slice(0, 10), plan.currency, JSON.stringify(lines), subtotal, incomplete, actor]);
  if (!r.rowCount) throw new WorkflowError('conflict', 'There is already an invoice for that period.');
  await audit(tx, { actor, action: 'billing.invoice_drafted', entity: 'billing_invoice', entityId: r.rows[0].id, data: { number, incomplete, used } });
  void now;
  return { id: r.rows[0].id, incomplete, subtotal };
}
export async function setBillingInvoiceStatus(tx: Tx, actor: string, id: string, to: 'issued' | 'paid' | 'void', ref: string | null = null): Promise<void> {
  const inv = (await tx.query(`SELECT status, incomplete FROM billing_invoice WHERE id = $1 FOR UPDATE`, [id])).rows[0];
  if (!inv) throw new WorkflowError('not_found', 'Not found.');
  const ok = (to === 'issued' && inv.status === 'draft') || (to === 'paid' && inv.status === 'issued') || (to === 'void' && ['draft', 'issued'].includes(inv.status));
  if (!ok) throw new WorkflowError('conflict', `An invoice that is ${inv.status} cannot become ${to}.`);
  if (to === 'issued' && inv.incomplete) throw new WorkflowError('conflict', 'A price is not on file for a line of this invoice. Enter the prices on the plan first, then draft it again.');
  await tx.query(`UPDATE billing_invoice SET status = $2, issued_at = CASE WHEN $2 = 'issued' THEN now() ELSE issued_at END, paid_at = CASE WHEN $2 = 'paid' THEN now() ELSE paid_at END, provider_ref = COALESCE($3, provider_ref) WHERE id = $1`, [id, to, ref]);
  await audit(tx, { actor, action: `billing.invoice_${to}`, entity: 'billing_invoice', entityId: id, data: { ref } });
}
export async function listBillingInvoices(tx: Tx): Promise<Array<Record<string, any>>> {
  return (await tx.query(`SELECT id, number, to_char(period_start, 'YYYY-MM-DD') AS period_start, to_char(period_end, 'YYYY-MM-DD') AS period_end, trim(currency) AS currency, lines, subtotal::float8 AS subtotal, incomplete, status, issued_at, paid_at, provider FROM billing_invoice ORDER BY period_start DESC`)).rows;
}

// ── a payment provider sits behind this; manual invoicing works today and no provider is configured ──
export interface PaymentProvider {
  readonly id: string;
  /** True when the provider collects the money itself (a card, a debit); false when a person records the payment. */
  readonly automatic: boolean;
  /** Ask the provider to collect an issued invoice. The manual provider only says that a person must. */
  requestPayment(inv: { id: string; number: string; currency: string; total: number; tenantId: string }): Promise<{ status: 'manual' | 'pending' | 'paid'; reference?: string }>;
}
export const manualProvider: PaymentProvider = { id: 'manual', automatic: false, requestPayment: async () => ({ status: 'manual' }) };
/** PAYMENT_PROVIDER unset or "manual": manual invoicing. Any other value is refused until a provider is written behind the interface (docs/guides/billing.md). */
export function paymentProviderFromEnv(env: NodeJS.ProcessEnv = process.env): PaymentProvider {
  const id = (env.PAYMENT_PROVIDER ?? 'manual').trim().toLowerCase();
  if (id === 'manual') return manualProvider;
  throw new Error(`PAYMENT_PROVIDER=${id}: no such provider is built; only "manual" works today (see docs/guides/billing.md)`);
}
