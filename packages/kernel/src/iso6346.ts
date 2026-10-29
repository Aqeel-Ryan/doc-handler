/** ISO 6346 container number check digit. Pure; the verifier in module-consistency and the v2 container pairing both use it. */
const LETTER_VALUE: Record<string, number> = (() => {
  // A=10, skipping multiples of 11 (11, 22, 33)
  const map: Record<string, number> = {};
  let v = 10;
  for (const ch of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ') {
    if (v % 11 === 0) v++;
    map[ch] = v++;
  }
  return map;
})();

/** Check digit for the first ten characters (4 letters + 6 digits), or null when they are not that shape. */
export function iso6346CheckDigit(first10: string): number | null {
  if (!/^[A-Z]{4}\d{6}$/.test(first10)) return null;
  let sum = 0;
  for (let i = 0; i < 10; i++) {
    const c = first10[i]!;
    const v = i < 4 ? LETTER_VALUE[c]! : Number(c);
    sum += v * 2 ** i;
  }
  return (sum % 11) % 10;
}

export type ContainerCheck = { ok: true; number: string } | { ok: false; number: string; reason: 'shape' | 'category' | 'check_digit'; expected?: number };

/** Full check of a container number as printed (spaces, dashes and dots ignored). */
export function checkContainerNumber(raw: string): ContainerCheck {
  const n = raw.toUpperCase().replace(/[\s\-./]/g, '');
  if (!/^[A-Z]{4}\d{7}$/.test(n)) return { ok: false, number: n, reason: 'shape' };
  if (!/^[A-Z]{3}[UJZR]/.test(n)) return { ok: false, number: n, reason: 'category' };
  const expected = iso6346CheckDigit(n.slice(0, 10))!;
  return expected === Number(n[10]) ? { ok: true, number: n } : { ok: false, number: n, reason: 'check_digit', expected };
}
