import type { Tx } from '@marsa/db';

/**
 * What a company can buy, and what it always has.
 *
 * CORE is every company's and is never a row: Inbox and mail, document reading and review (the extraction pipeline and its evidence boxes), Tasks, Jobs, customers and partners, people and roles,
 * settings, the audit log, the assistant, WhatsApp / Telegram, sanctions screening and review, Insights (which shows only the licensed modules' screens).
 *
 * The five MODULES are the departments, each sold alone or together. A licence decides which screens, actions, tools and scheduled jobs a company gets. It never decides which job DATA a
 * licensed module can see: the job record is shared, fed by MARSA, by the company's TMS / ERP and by email and documents.
 */
export const MODULES = ['sales', 'ops_docs', 'customs', 'transport', 'accounts'] as const;
export type ModuleName = (typeof MODULES)[number];
export const CORE = 'core' as const;
/** What every route, job, tool and command declares. */
export type Declared = ModuleName | typeof CORE;
export const isModule = (x: unknown): x is ModuleName => (MODULES as readonly string[]).includes(x as string);

export const MODULE_LABEL: Record<ModuleName, string> = {
  sales: 'Sales', ops_docs: 'Operations & Documentation', customs: 'Customs', transport: 'Transport', accounts: 'Accounts',
};

/** The names used before migration 0110 (and before 0050). Their rows stay in the table, but nothing reads them. */
export const LEGACY_MODULE_NAMES = { consistency: 'documents', requirements: 'customs', quotes: 'sales', invoices: 'accounts', documents: 'ops_docs', bookings: 'ops_docs', tracking: 'ops_docs' } as const;

/** trial and active: the module works. grace: its data is readable, nothing is sent or changed. off: nothing. */
export const MODULE_STATUSES = ['trial', 'active', 'grace', 'off'] as const;
export type ModuleStatus = (typeof MODULE_STATUSES)[number];

export interface Entitlements {
  /** Can the company USE the module (trial or active)? */
  has(module: ModuleName): Promise<boolean>;
}

export interface EntitlementRow { module: string; enabled: boolean; starts_at: Date | string | null; ends_at: Date | string | null; status?: string | null }

const GRACE_HOURS = () => Math.max(0, Number(process.env.TRIAL_ERASE_GRACE_HOURS ?? 168)); // the same seven days a trial's data is kept

/**
 * Pure: the module's state at `now`. A missing row, a disabled row, or a start in the future is off. A module whose end has passed is in grace for the grace period (read only), then off.
 * A row marked trial is a trial until its end. Reuses the trial and grace rules the company's plan already has.
 */
export function moduleStatus(rows: EntitlementRow[], module: ModuleName, now: Date, graceHours = GRACE_HOURS()): ModuleStatus {
  const r = rows.find((x) => x.module === module);
  if (!r || !r.enabled || r.status === 'off') return 'off';
  if (r.starts_at && new Date(r.starts_at) > now) return 'off';
  if (r.ends_at && new Date(r.ends_at) <= now) return now.getTime() < new Date(r.ends_at).getTime() + graceHours * 3_600_000 ? 'grace' : 'off';
  if (r.status === 'grace') return 'grace';
  return r.status === 'trial' ? 'trial' : 'active';
}
/** Is the module licensed for use at `now` (trial or active)? */
export const isEntitled = (rows: EntitlementRow[], module: ModuleName, now: Date): boolean => ['trial', 'active'].includes(moduleStatus(rows, module, now));

/** Reads the tenant's entitlements inside the tenant-scoped transaction. Absent row = not licensed. */
export function dbEntitlements(tx: Tx, now: () => Date = () => new Date()): Entitlements & { all(): Promise<ModuleName[]>; statuses(): Promise<Record<ModuleName, ModuleStatus>>; readable(): Promise<ModuleName[]> } {
  let cache: EntitlementRow[] | null = null;
  const rows = async () => (cache ??= (await tx.query<EntitlementRow>('SELECT module, enabled, starts_at, ends_at, status FROM tenant_entitlement')).rows);
  return {
    async has(module) { return isEntitled(await rows(), module, now()); },
    async all() { const r = await rows(); const t = now(); return MODULES.filter((m) => isEntitled(r, m, t)); },
    async statuses() { const r = await rows(); const t = now(); return Object.fromEntries(MODULES.map((m) => [m, moduleStatus(r, m, t)])) as Record<ModuleName, ModuleStatus>; },
    /** Modules whose data may still be read: licensed, or in grace. */
    async readable() { const r = await rows(); const t = now(); return MODULES.filter((m) => moduleStatus(r, m, t) !== 'off'); },
  };
}

/** The one line a person gets when something needs a module their company does not have. */
export const notLicensedLine = (module: ModuleName): string => `That's part of the ${MODULE_LABEL[module]} module, which isn't active for your company.`;

/**
 * The roles that belong to one department's module. A company cannot invite someone into, or move someone to, a role whose module it does not have; the other roles (Owner, Manager, Viewer, Staff, and Operations,
 * which works across the shared job record) are the company's own whichever modules it has.
 */
export const ROLE_MODULE: Readonly<Record<string, ModuleName>> = { sales_manager: 'sales', sales_coordinator: 'sales', customs_declarant: 'customs', finance: 'accounts' };

/** The module a finding belongs to, from its rule: the customs checks are Customs'; the document and consistency rules are Operations & Documentation's. */
export const moduleOfRule = (ruleId: string): ModuleName => (/^CUSTOMS\./.test(ruleId) ? 'customs' : 'ops_docs');
/** Is a finding shown to a company whose readable modules are these? A module that is off shows nothing of its own. */
export const findingVisible = (ruleId: string, readable: readonly ModuleName[]): boolean => readable.includes(moduleOfRule(ruleId));
