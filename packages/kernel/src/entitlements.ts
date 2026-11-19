import type { Tx } from '@marsa/db';

/**
 * The sellable modules (brief section 3). A company that bought one gets a complete product for it and none of the others.
 * Platform features (sign-in, team, shipment files, tasks, approvals, audit, channels) are not modules and are always present.
 */
export const MODULES = ['inbox', 'documents', 'bookings', 'quotes', 'customs', 'tracking', 'invoices', 'insights'] as const;
export type ModuleName = (typeof MODULES)[number];

export const MODULE_LABEL: Record<ModuleName, string> = {
  inbox: 'Inbox', documents: 'Document check', bookings: 'Bookings', quotes: 'Quotes', customs: 'Customs', tracking: 'Track and trace', invoices: 'Invoices', insights: 'Insights',
};

/** Rows written before migration 0050 used these names. They are kept in the table, but never read. */
export const LEGACY_MODULE_NAMES = { consistency: 'documents', requirements: 'customs' } as const;

export interface Entitlements {
  has(module: ModuleName): Promise<boolean>;
}

export interface EntitlementRow { module: string; enabled: boolean; starts_at: Date | string | null; ends_at: Date | string | null }

/** Pure: is the module licensed at `now`? An absent row, a disabled row, or a row outside its start/end dates means no. */
export function isEntitled(rows: EntitlementRow[], module: ModuleName, now: Date): boolean {
  const r = rows.find((x) => x.module === module);
  if (!r || !r.enabled) return false;
  if (r.starts_at && new Date(r.starts_at) > now) return false;
  if (r.ends_at && new Date(r.ends_at) <= now) return false;
  return true;
}

/** Reads the tenant's entitlements inside the tenant-scoped transaction. Absent row = not licensed. */
export function dbEntitlements(tx: Tx, now: () => Date = () => new Date()): Entitlements & { all(): Promise<ModuleName[]> } {
  let cache: EntitlementRow[] | null = null;
  const rows = async () => (cache ??= (await tx.query<EntitlementRow>('SELECT module, enabled, starts_at, ends_at FROM tenant_entitlement')).rows);
  return {
    async has(module) { return isEntitled(await rows(), module, now()); },
    async all() { const r = await rows(); const t = now(); return MODULES.filter((m) => isEntitled(r, m, t)); },
  };
}
