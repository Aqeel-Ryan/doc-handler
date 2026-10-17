import { withTenant, type Db, type Tx } from '@marsa/db';
import { audit, type Rule } from '@marsa/kernel';

/**
 * Settings page, Phase 1: per-tenant tolerance overrides for rules that have a tolerance (the
 * variance allowed before a mismatch is raised). Everything else, including the auto-apply
 * confidence gate, stays fixed in code and YAML. Every change is audited.
 */

type Tolerance = { type: 'absolute' | 'relative'; value: number };
interface OverrideRow { rule_id: string; tolerance_type: Tolerance['type']; tolerance_value: string; updated_at: Date; updated_by: string | null }

export class SettingsError extends Error {}

const toleranceOf = (r: Rule): Tolerance | null => ('tolerance' in r && r.tolerance ? r.tolerance : null);

/** The YAML rules with this tenant's tolerance overrides applied. */
export async function effectiveRules(tx: Tx, rules: Rule[]): Promise<Rule[]> {
  const byId = new Map((await tx.query<OverrideRow>(`SELECT * FROM rule_override`)).rows.map((o) => [o.rule_id, o]));
  return rules.map((r) => {
    const o = byId.get(r.id);
    if (!o || !toleranceOf(r)) return r;
    return { ...r, tolerance: { type: o.tolerance_type, value: Number(o.tolerance_value) } } as Rule;
  });
}

export async function setTolerance(db: Db, tenantId: string, rules: Rule[], ruleId: string, t: Tolerance | null, actor: string) {
  const rule = rules.find((r) => r.id === ruleId);
  if (!rule) throw new SettingsError(`unknown rule ${ruleId}`);
  const yaml = toleranceOf(rule);
  if (!yaml) throw new SettingsError(`${ruleId} has no tolerance to adjust`);
  if (t && t.type === 'relative' && t.value > 1) throw new SettingsError('a relative tolerance is a fraction between 0 and 1 (0.005 = 0.5%)');
  return withTenant(db, tenantId, async (tx) => {
    const before = (await tx.query<OverrideRow>(`SELECT * FROM rule_override WHERE rule_id = $1`, [ruleId])).rows[0];
    if (t) {
      await tx.query(
        `INSERT INTO rule_override (tenant_id, rule_id, tolerance_type, tolerance_value, updated_by)
         VALUES (app_current_tenant(), $1, $2, $3, $4)
         ON CONFLICT (tenant_id, rule_id) DO UPDATE SET tolerance_type = EXCLUDED.tolerance_type,
           tolerance_value = EXCLUDED.tolerance_value, updated_at = now(), updated_by = EXCLUDED.updated_by`,
        [ruleId, t.type, t.value, actor]);
    } else {
      await tx.query(`DELETE FROM rule_override WHERE rule_id = $1`, [ruleId]);
    }
    await audit(tx, {
      actor, action: t ? 'rule.tolerance_set' : 'rule.tolerance_reset', entity: 'rule', entityId: ruleId,
      data: { from: before ? { type: before.tolerance_type, value: Number(before.tolerance_value) } : yaml, to: t ?? yaml },
    });
    return { ok: true };
  });
}

/** Rules with a tolerance, their YAML default and this tenant's override. */
export async function toleranceView(db: Db, tenantId: string, rules: Rule[]) {
  return withTenant(db, tenantId, async (tx) => {
    const byId = new Map((await tx.query<OverrideRow>(`SELECT * FROM rule_override`)).rows.map((o) => [o.rule_id, o]));
    return rules.filter((r) => toleranceOf(r)).map((r) => {
      const o = byId.get(r.id);
      return {
        id: r.id, title: r.title, severity: r.severity,
        field: 'compare' in r && 'field' in r.compare ? r.compare.field : null,
        default: toleranceOf(r)!,
        override: o ? { type: o.tolerance_type, value: Number(o.tolerance_value), at: o.updated_at, by: o.updated_by } : null,
      };
    });
  });
}
