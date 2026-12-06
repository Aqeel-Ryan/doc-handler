// Prints the INSERT statements for the ref_* code-list tables from the ONE list in packages/db/src/code-lists.ts (decision 47).
// Used when a migration is WRITTEN (paste the output into the new migration); packages/db/test/code-lists.db.test.ts fails when a table and its list ever differ.
//   pnpm tsx tools/scripts/gen-code-list-sql.ts [outcome_reason|decline_reason|partner_quote_reason|mode|incoterm|unit|equipment|charge_type|mail_intent|country]
import { CHARGE_TYPES, COUNTRIES, DECLINE_REASONS, EQUIPMENT, INCOTERMS, MAIL_INTENTS, MODES, OUTCOME_REASONS, PARTNER_QUOTE_REASONS, UNITS } from '../../packages/db/src/code-lists.ts';

const q = (s: string) => `'${s.replace(/'/g, "''")}'`;
const arr = (a: readonly string[]) => (a.length ? `ARRAY[${a.map(q).join(', ')}]::text[]` : `'{}'::text[]`);
const rows = (table: string, cols: string, vals: string[]) => `INSERT INTO ${table} (${cols}) VALUES\n${vals.map((v) => `  (${v})`).join(',\n')};`;

const gen: Record<string, () => string> = {
  outcome_reason: () => rows('ref_outcome_reason', 'code, label, outcomes, sort', OUTCOME_REASONS.map((r, i) => `${q(r.code)}, ${q(r.label)}, ${arr(r.outcomes)}, ${i + 1}`)),
  decline_reason: () => rows('ref_decline_reason', 'code, label, sort', DECLINE_REASONS.map((r, i) => `${q(r.code)}, ${q(r.label)}, ${i + 1}`)),
  partner_quote_reason: () => rows('ref_partner_quote_reason', 'code, outcome, label, sort', PARTNER_QUOTE_REASONS.map((r, i) => `${q(r.code)}, ${q(r.outcome)}, ${q(r.label)}, ${i + 1}`)),
  mode: () => rows('ref_mode', 'code, label, sort', MODES.map((r, i) => `${q(r.code)}, ${q(r.label)}, ${i + 1}`)),
  incoterm: () => rows('ref_incoterm', 'code, label, sort', INCOTERMS.map((r, i) => `${q(r.code)}, ${q(r.label)}, ${i + 1}`)),
  unit: () => rows('ref_unit', 'code, label, maps_to, aliases, sort', UNITS.map((r, i) => `${q(r.code)}, ${q(r.label)}, ${r.maps_to ? q(r.maps_to) : 'NULL'}, ${arr(r.aliases)}, ${i + 1}`)),
  equipment: () => rows('ref_equipment', 'code, iso_code, label, mode, in_use, sort', EQUIPMENT.map((r, i) => `${q(r.code)}, ${q(r.iso_code)}, ${q(r.label)}, ${q(r.mode)}, ${r.in_use}, ${i + 1}`)),
  charge_type: () => rows('ref_charge_type', 'code, section, label, sort', CHARGE_TYPES.map((r, i) => `${q(r.code)}, ${q(r.section)}, ${q(r.label)}, ${i + 1}`)),
  mail_intent: () => rows('ref_mail_intent', 'code, label, sort', MAIL_INTENTS.map((r, i) => `${q(r.code)}, ${q(r.label)}, ${i + 1}`)),
  country: () => rows('ref_country', 'code, name', COUNTRIES.map((r) => `${q(r.code)}, ${q(r.name)}`)),
};
const want = process.argv[2];
for (const k of Object.keys(gen)) if (!want || want === k) console.log(gen[k]!() + '\n');
