import { canonicalPlaceholder, placeholderExact, placeholderLoose } from '@spot/kernel';

/**
 * Restore the model's answer (NAME-SHIELD.md 5.1, 5.2): every string in it, at any depth, has its placeholders put back to the written form they stand for. Object keys are ours
 * and are not touched. Tolerant to what a model does to a placeholder (Customer 1, customer-1, PERSON1, glued to Arabic letters).
 * The issued-only check: a placeholder this call did not issue (an invented CUSTOMER_99, a mangled one) means the answer is not trusted at all: `leak`, and the gateway
 * counts a failure (a half-restored answer is never used, field by field or otherwise).
 */
export type Restored = { ok: true; value: unknown } | { ok: false; reason: 'leak' };

/**
 * One pass over the string with two kinds of match, the exact form first at every place: (a) a placeholder the gateway issues, written exactly (CUSTOMER_1), restored WHATEVER FOLLOWS IT
 * ("CUSTOMER_1 2nd Industrial City": the address printed next to a box, copied by the model after the token; round 5.1, pl09); (b) the loose spellings a model gives a placeholder (Customer 1,
 * customer-1, PERSON1), which keep their digit lookahead so that "Customer 1 2" is not read as a token.
 */
const exactOrLoose = (): RegExp => new RegExp(`(?:${placeholderExact().source})|${placeholderLoose().source}`, 'gi');

export function restoreString(s: string, mapping: ReadonlyMap<string, string>): string | null {
  let leaked = false;
  const out = s.replace(exactOrLoose(), (m, cls: string | undefined, n: string | undefined) => {
    if (cls === undefined || n === undefined) { const e = /^(.*)_(\d+)$/.exec(m); if (!e) return m; cls = e[1]!; n = e[2]!; }
    const real = mapping.get(canonicalPlaceholder(cls, n));
    if (real === undefined) { leaked = true; return m; }
    return real;
  });
  return leaked ? null : out;
}

export function restoreDeep(value: unknown, mapping: ReadonlyMap<string, string>): Restored {
  let leaked = false;
  const walk = (v: unknown): unknown => {
    if (leaked) return v;
    if (typeof v === 'string') { const r = restoreString(v, mapping); if (r === null) { leaked = true; return v; } return r; }
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, x]) => [k, walk(x)]));
    return v;
  };
  const out = walk(value);
  return leaked ? { ok: false, reason: 'leak' } : { ok: true, value: out };
}
