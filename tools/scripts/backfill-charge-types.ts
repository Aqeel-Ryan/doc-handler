// Adds `charge_type` beside the partner's own `label` on the charge lines already stored in partner_quote.charges (decision 47). RULES only (chargeTypeOf in packages/db/src/code-lists.ts): no model, no prompt.
// A line whose label is not recognised stays as it is (no charge_type). The label, `said` and `evidence` are never touched. Safe to run again: a line that has a charge_type is left alone.
//   pnpm tsx tools/scripts/backfill-charge-types.ts [--dry-run]
// Run it once after deploying migration 0053 and later; new quotes get the code when they are read. Each company is processed under its own tenant.
import { createPool, withTenant, withChargeType } from '@spot/db';
import { loadEnv } from '@spot/db/env';

loadEnv();
const dry = process.argv.includes('--dry-run');
const db = createPool(process.env.DATABASE_OWNER_URL);
const tenants = (await db.query(`SELECT tenant_id FROM company_directory`)).rows.map((r) => r.tenant_id as string);
let quotes = 0, lines = 0;
for (const t of tenants) {
  await withTenant(db, t, async (tx) => {
    const rows = (await tx.query(`SELECT id, charges FROM partner_quote WHERE jsonb_typeof(charges) = 'array' AND jsonb_array_length(charges) > 0`)).rows as Array<{ id: string; charges: Array<Record<string, unknown>> }>;
    for (const r of rows) {
      let changed = 0;
      const next = r.charges.map((c) => { const d = withChargeType(c as { label?: unknown; charge_type?: unknown }); if (d !== c) changed++; return d; });
      if (!changed) continue;
      quotes++; lines += changed;
      if (!dry) await tx.query(`UPDATE partner_quote SET charges = $2::jsonb WHERE id = $1`, [r.id, JSON.stringify(next)]);
    }
  });
}
console.log(`${dry ? 'would label' : 'labelled'} ${lines} charge line(s) on ${quotes} quote(s) in ${tenants.length} company(ies)`);
await db.end();
