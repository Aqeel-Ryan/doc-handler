import { withTenant, type Tx } from '@marsa/db';
import { audit } from '@marsa/kernel';
import type { Deps } from '../deps.ts';

/**
 * Human verdicts on findings. The four closed states mean different things and must never be
 * collapsed (SPEC §8): only false_positive feeds calibration.
 */
export type HumanState = 'accepted' | 'waived' | 'false_positive' | 'open';

export const CALIBRATION_WINDOW = 50;
export const CALIBRATION_MIN_SAMPLE = 10;
export const FP_CEILING = 0.15;

export async function setFindingState(deps: Deps, tenantId: string, findingId: string, state: HumanState, actor: string, note?: string) {
  return withTenant(deps.db, tenantId, async (tx) => {
    const f = (await tx.query(`SELECT id, rule_id, state FROM finding WHERE id = $1 FOR UPDATE`, [findingId])).rows[0];
    if (!f) return null;
    await tx.query(
      `UPDATE finding SET state = $2, closed_at = CASE WHEN $2 = 'open' THEN NULL ELSE now() END,
         state_changed_by = $3, state_note = $4 WHERE id = $1`, [findingId, state, actor, note ?? null]);
    if (state !== 'open') {
      await tx.query(`UPDATE scheduled_action SET state = 'cancelled' WHERE state = 'scheduled' AND payload->>'finding_id' = $1`, [findingId]);
    }
    if (state === 'false_positive') {
      await tx.query(
        `INSERT INTO calibration_event (tenant_id, finding_id, rule_id, verdict) VALUES (app_current_tenant(), $1, $2, 'false_positive')
         ON CONFLICT (finding_id) DO UPDATE SET verdict = 'false_positive', created_at = now()`, [findingId, f.rule_id]);
    } else if (f.state === 'false_positive') {
      await tx.query(`DELETE FROM calibration_event WHERE finding_id = $1`, [findingId]);
    }
    await audit(tx, { actor, action: `finding.${state}`, entity: 'finding', entityId: findingId, data: { from: f.state, note } });
    const calibration = await recalibrate(tx, f.rule_id, actor);
    return { id: findingId, state, calibration };
  });
}

/**
 * Rolling false-positive rate per rule per tenant over the last CALIBRATION_WINDOW closed
 * findings. Above FP_CEILING (with at least CALIBRATION_MIN_SAMPLE closed) the rule is disabled
 * for this tenant and flagged. This bounds the product's biggest risk without relying on vigilance.
 */
export async function recalibrate(tx: Tx, ruleId: string, actor: string) {
  const r = (await tx.query<{ n: number; fp: number }>(
    `SELECT count(*)::int AS n, count(*) FILTER (WHERE state = 'false_positive')::int AS fp FROM (
       SELECT state FROM finding WHERE rule_id = $1 AND state <> 'open'
       ORDER BY closed_at DESC NULLS LAST LIMIT $2) recent`, [ruleId, CALIBRATION_WINDOW])).rows[0]!;
  const rate = r.n === 0 ? 0 : r.fp / r.n;
  const disable = r.n >= CALIBRATION_MIN_SAMPLE && rate > FP_CEILING;
  const prev = (await tx.query(`SELECT disabled FROM rule_tenant_state WHERE rule_id = $1`, [ruleId])).rows[0];
  await tx.query(
    `INSERT INTO rule_tenant_state (tenant_id, rule_id, disabled, disabled_reason, disabled_at, fp_rate, sample_size)
     VALUES (app_current_tenant(), $1, $2, $3, CASE WHEN $2 THEN now() END, $4, $5)
     ON CONFLICT (tenant_id, rule_id) DO UPDATE SET fp_rate = EXCLUDED.fp_rate, sample_size = EXCLUDED.sample_size,
       disabled = rule_tenant_state.disabled OR EXCLUDED.disabled,
       disabled_reason = CASE WHEN EXCLUDED.disabled AND NOT rule_tenant_state.disabled THEN EXCLUDED.disabled_reason ELSE rule_tenant_state.disabled_reason END,
       disabled_at = CASE WHEN EXCLUDED.disabled AND NOT rule_tenant_state.disabled THEN now() ELSE rule_tenant_state.disabled_at END`,
    [ruleId, disable, disable ? `false-positive rate ${(rate * 100).toFixed(1)}% over ${r.n} closed findings exceeds ${FP_CEILING * 100}%` : null, rate, r.n]);
  if (disable && !prev?.disabled) {
    await audit(tx, { actor, action: 'rule.auto_disabled', entity: 'rule', entityId: ruleId, data: { fpRate: rate, sample: r.n } });
  }
  return { fpRate: rate, sample: r.n, disabled: disable || !!prev?.disabled };
}

/** A comment on a finding, kept in the append-only audit trail. Does not change the finding's state. */
export async function addFindingComment(deps: Deps, tenantId: string, findingId: string, text: string, actor: string) {
  return withTenant(deps.db, tenantId, async (tx) => {
    const f = (await tx.query(`SELECT id FROM finding WHERE id = $1`, [findingId])).rows[0];
    if (!f) return null;
    await audit(tx, { actor, action: 'finding.commented', entity: 'finding', entityId: findingId, data: { text } });
    return { id: findingId, ok: true };
  });
}

/** Approving a draft records it in the audit trail. Nothing is sent. Null when the finding is not open. */
export async function approveDraft(deps: Deps, tenantId: string, findingId: string, text: string | undefined, actor: string) {
  return withTenant(deps.db, tenantId, async (tx) => {
    const f = (await tx.query(`SELECT id FROM finding WHERE id = $1 AND state = 'open'`, [findingId])).rows[0];
    if (!f) return null;
    await audit(tx, { actor, action: 'draft.approved', entity: 'finding', entityId: findingId, data: { text } });
    return { ok: true };
  });
}
