import type { Tx } from '@marsa/db';

export type ModuleName = 'consistency' | 'requirements' | 'tracking';

export interface Entitlements {
  has(module: ModuleName): Promise<boolean>;
}

/** Reads the tenant's entitlement flags inside the tenant-scoped transaction. Absent row = not licensed. */
export function dbEntitlements(tx: Tx): Entitlements {
  let cache: Map<string, boolean> | null = null;
  return {
    async has(module) {
      if (!cache) {
        const { rows } = await tx.query<{ module: string; enabled: boolean }>(
          'SELECT module, enabled FROM tenant_entitlement',
        );
        cache = new Map(rows.map((r) => [r.module, r.enabled]));
      }
      return cache.get(module) === true;
    },
  };
}
