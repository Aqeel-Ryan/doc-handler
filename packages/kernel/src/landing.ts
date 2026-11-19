import type { ModuleName } from './entitlements.ts';

/**
 * Where a person lands after signing in (brief section 3): their own default module if they chose one, else their role's default, else the
 * company's only module if it has just one, else the task list. A module the company does not have is never a destination, so a person at a
 * single-module company never meets an empty page.
 */
export const ROLE_DEFAULT_MODULE: Record<string, ModuleName | null> = {
  owner: null, manager: null, viewer: null, finance: 'invoices', operations: 'documents', sales_manager: 'quotes', sales_coordinator: 'quotes', customs_declarant: 'customs', staff: null,
};

/** A staff member's department function decides their module. */
export const FUNCTION_MODULE: Record<string, ModuleName> = { sales: 'quotes', documentation: 'documents', operations: 'documents', customs: 'customs', transport: 'bookings', accounts: 'invoices' };

export type Landing = { kind: 'module'; module: ModuleName } | { kind: 'tasks' };

export function landingFor(p: { entitled: readonly ModuleName[]; defaultModule?: string | null; role: string; functions?: readonly string[] }): Landing {
  const ok = (m: string | null | undefined): m is ModuleName => !!m && (p.entitled as readonly string[]).includes(m);
  if (ok(p.defaultModule)) return { kind: 'module', module: p.defaultModule };
  const byRole = p.role === 'staff' ? (p.functions ?? []).map((f) => FUNCTION_MODULE[f]).find(ok) : ROLE_DEFAULT_MODULE[p.role];
  if (ok(byRole)) return { kind: 'module', module: byRole };
  if (p.entitled.length === 1) return { kind: 'module', module: p.entitled[0]! };
  return { kind: 'tasks' };
}

export const landingPath = (l: Landing): string => (l.kind === 'module' ? `/modules/${l.module}` : '/tasks');
