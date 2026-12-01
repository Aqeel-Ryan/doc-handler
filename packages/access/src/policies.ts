import type { Tx } from '@marsa/db';
import { audit } from '@marsa/kernel';

/** Company decisions that have a safe default and are the Owner's to change (migration 0053). Each is read by the feature it governs. */
export const MAIL_BODY_STORAGE = ['items_only', 'on_handover_only', 'never'] as const;
export const AI_SORTING_MODES = ['off', 'shadow', 'active'] as const;
export interface CompanyPolicies {
  mail_body_storage: (typeof MAIL_BODY_STORAGE)[number];
  ai_sorting_mode: (typeof AI_SORTING_MODES)[number];
  shared_mailboxes_enabled: boolean;
}
export const DEFAULT_POLICIES: CompanyPolicies = { mail_body_storage: 'items_only', ai_sorting_mode: 'shadow', shared_mailboxes_enabled: true };

export async function getPolicies(tx: Tx): Promise<CompanyPolicies> {
  const r = (await tx.query(`SELECT mail_body_storage, ai_sorting_mode, shared_mailboxes_enabled FROM company_setting`)).rows[0];
  return r ? { mail_body_storage: r.mail_body_storage, ai_sorting_mode: r.ai_sorting_mode, shared_mailboxes_enabled: r.shared_mailboxes_enabled } : DEFAULT_POLICIES;
}

export async function setPolicies(tx: Tx, patch: Partial<CompanyPolicies>, actor: string): Promise<CompanyPolicies> {
  const before = await getPolicies(tx);
  const next = { ...before, ...patch };
  await tx.query(
    `INSERT INTO company_setting (tenant_id, mail_body_storage, ai_sorting_mode, shared_mailboxes_enabled) VALUES (app_current_tenant(), $1, $2, $3)
     ON CONFLICT (tenant_id) DO UPDATE SET mail_body_storage = EXCLUDED.mail_body_storage, ai_sorting_mode = EXCLUDED.ai_sorting_mode, shared_mailboxes_enabled = EXCLUDED.shared_mailboxes_enabled`,
    [next.mail_body_storage, next.ai_sorting_mode, next.shared_mailboxes_enabled]);
  await audit(tx, { actor, action: 'settings.policies', entity: 'settings', entityId: 'company_policies', data: { before, after: next } });
  return next;
}
