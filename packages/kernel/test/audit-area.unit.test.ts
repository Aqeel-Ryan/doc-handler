import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { AUDIT_AREAS, auditAreaOf, isClassified } from '../src/audit-area.ts';

const ROOT = join(import.meta.dirname, '../../..');
const walk = (dir: string): string[] => readdirSync(dir).flatMap((n) => {
  if (n === 'node_modules' || n === 'test' || n === '.next' || n === 'dist') return [];
  const p = join(dir, n);
  return statSync(p).isDirectory() ? walk(p) : /\.(ts|tsx)$/.test(n) ? [p] : [];
});

/** Every audit action named in the code: a dotted string literal on a line that writes an audit entry (audit(...), or `action:`), plus the actions team.ts builds. */
function actionsInCode(): Map<string, string> {
  const found = new Map<string, string>();
  for (const root of ['apps/api/src', 'apps/worker/src', 'packages']) {
    for (const file of walk(join(ROOT, root))) {
      const rel = relative(ROOT, file);
      if (rel.includes('/web/')) continue;
      for (const line of readFileSync(file, 'utf8').split('\n')) {
        if (!/audit\(|action\s*:/.test(line)) continue;
        for (const m of line.matchAll(/'([a-z_]+\.[a-z_.]+)'/g)) if (!/\.(ts|tsx|json|js|md)$/.test(m[1]!)) found.set(m[1]!, rel);
      }
    }
  }
  return found;
}

describe('the audit log is split between the Admin and the Owner', () => {
  it('every audit action in the code is classified on purpose (no action falls to the default)', () => {
    const actions = actionsInCode();
    expect(actions.size).toBeGreaterThan(80);
    const loose = [...actions].filter(([a]) => !isClassified(a)).map(([a, f]) => `${a} (${f})`);
    expect(loose, 'add these to AUDIT_AREAS (packages/kernel/src/audit-area.ts)').toEqual([]);
  });
  it('an unknown action belongs to nobody (default deny)', () => {
    expect(auditAreaOf('brand_new.thing')).toBe('none');
    expect(isClassified('brand_new.thing')).toBe(false);
    expect(auditAreaOf('')).toBe('none');
  });
  it('security and setup events are the Admin\'s; business events the Owner\'s; neither has the other\'s', () => {
    for (const a of ['user.invited', 'user.role_changed', 'user.deactivated', 'auth.sign_in_locked', 'auth.mfa_enabled', 'mailbox.connected', 'company.created', 'settings.domain_added', 'settings.mfa_required', 'settings.system_changed', 'sanctions.list_imported', 'aqeel.purged']) expect(auditAreaOf(a), a).toBe('security');
    for (const a of ['rfq.created', 'rfq.passed_on', 'rfq.released', 'quotation.drafted', 'quote.entered', 'customer.created', 'partner.updated', 'margin_rule.created', 'tariff.updated', 'message.sent', 'sanctions.hit_confirmed', 'settings.policy_changed', 'settings.holidays_replaced', 'settings.alias_saved', 'user.sanctions_reviewer_granted', 'email_template.saved', 'approval.requested', 'approval.approved', 'approval.declined', 'approval.cancelled', 'approval.moved', 'approval.reminded', 'approval.withdrawn']) expect(auditAreaOf(a), a).toBe('business');
  });
  it('mail handling and the old single settings entry are in nobody\'s view', () => {
    for (const a of ['triage.not_for_us', 'triage.made_rfq', 'settings.changed']) expect(auditAreaOf(a), a).toBe('none');
  });
  it('the longest start wins, and the table has no start twice', () => {
    expect(auditAreaOf('user.sanctions_reviewer_revoked')).toBe('business');
    expect(auditAreaOf('user.invite_accepted')).toBe('security');
    const starts = AUDIT_AREAS.map(([p]) => p);
    expect(new Set(starts).size).toBe(starts.length);
  });
});
