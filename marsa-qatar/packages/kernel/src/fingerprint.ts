import { createHash } from 'node:crypto';

/**
 * SPEC §8: fingerprint = hash(rule id + compared field paths + compared values).
 * Stable across rule *version* changes on purpose: re-tuning a tolerance must not reopen
 * every finding. Inputs are sorted so argument order cannot change the hash.
 */
export function findingFingerprint(input: {
  ruleId: string;
  fieldPaths: string[];
  values: Array<string | number | null>;
  subject?: string;
}): string {
  const canon = JSON.stringify({
    r: input.ruleId,
    f: [...input.fieldPaths].sort(),
    v: input.values.map((v) => (v === null ? null : String(v))).sort(),
    s: input.subject ?? null,
  });
  return createHash('sha256').update(canon).digest('hex');
}
