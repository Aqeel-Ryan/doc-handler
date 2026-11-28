import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * One customs engine for every country: what is specific to a country (its code, its bloc, its scheme, its hours) is DATA in the country profile (packages/kernel/src/country-profile.ts,
 * versioned, with source and date), or an adapter (filing-pack.ts: the national systems). This fails if a country code, a country's name, a conformity scheme's name, the name of a bloc
 * or a country-sized number of hours appears in the engine's own code. Comments are not code.
 */
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const ENGINE = [
  'packages/module-requirements/src/customs-evaluate.ts', 'packages/module-requirements/src/customs-checks.ts', 'packages/module-requirements/src/customs-audit.ts', 'packages/module-requirements/src/code-suggest.ts',
  'packages/module-requirements/src/translate-goods.ts', 'packages/module-requirements/src/tariff-lookup.ts', 'packages/kernel/src/customs-value.ts', 'packages/kernel/src/evidence.ts',
  'packages/module-workflow/src/customs-country.ts', 'packages/module-workflow/src/declaration.ts', 'packages/module-workflow/src/declaration-lines.ts', 'packages/module-workflow/src/declaration-controls.ts',
  'packages/module-workflow/src/declaration-result.ts', 'packages/module-workflow/src/regime-controls.ts', 'packages/module-workflow/src/timeline.ts', 'packages/module-workflow/src/free-time.ts',
  'packages/module-workflow/src/payments.ts', 'packages/module-workflow/src/broker-auth.ts', 'packages/module-workflow/src/customs-library.ts', 'packages/module-workflow/src/customs-measures.ts',
  'packages/module-workflow/src/customs-pdf.ts', 'packages/module-workflow/src/status-age.ts',
];
/** The customs request intake sits in the general mail handler; its function is part of the engine. */
const SLICES: Array<{ file: string; from: string }> = [{ file: 'packages/module-workflow/src/sales/inbox.ts', from: 'async function openCustomsRequest' }];

const CODES = 'QA|AE|SA|KW|BH|OM|BH|JO|EG|LB|IQ|YE|IR|TR';
export const FORBIDDEN: Array<[string, RegExp]> = [
  ['a country code', new RegExp(`['"\`](${CODES})['"\`]`)],
  ['a country name', /\b(Qatar|Saudi|Emirates|Emirati|Kuwait|Bahrain|Oman|UAE|KSA)\b/],
  ['a conformity scheme name', /\bSABER\b/],
  ['a bloc name', /\bGCC\b/],
  ['a country-sized number of hours', /\b(24|48|72)\s*\*\s*3_?600_?000\b/],
];
export function violations(source: string, label: string): string[] {
  const out: string[] = [];
  source.split('\n').forEach((raw, i) => {
    const t = raw.trimStart();
    if (t.startsWith('//') || t.startsWith('*') || t.startsWith('/*')) return;
    const line = raw.replace(/\s\/\/.*$/, '');
    for (const [what, re] of FORBIDDEN) if (re.test(line)) out.push(`${label}:${i + 1} has ${what}: ${line.trim().slice(0, 100)}`);
  });
  return out;
}
const sliceOf = (text: string, from: string) => { const i = text.indexOf(from); if (i < 0) return ''; const j = text.indexOf('\n}\n', i); return text.slice(i, j < 0 ? undefined : j); };

describe('the general customs engine names no country', () => {
  it('the engine files are there (a renamed file must not slip out of the check)', () => {
    for (const f of ENGINE.filter((x) => !x.endsWith('status-age.ts'))) expect(fs.existsSync(path.join(root, f)), f).toBe(true);
    for (const s of SLICES) expect(sliceOf(fs.readFileSync(path.join(root, s.file), 'utf8'), s.from).length, s.from).toBeGreaterThan(200);
  });
  it('no country code, country name, scheme name, bloc name or country-sized hours in it', () => {
    const found = [
      ...ENGINE.filter((f) => fs.existsSync(path.join(root, f))).flatMap((f) => violations(fs.readFileSync(path.join(root, f), 'utf8'), f)),
      ...SLICES.flatMap((s) => violations(sliceOf(fs.readFileSync(path.join(root, s.file), 'utf8'), s.from), `${s.file} (${s.from})`)),
    ];
    expect(found).toEqual([]);
  });
  it('the checker catches each kind (a temporary fixture)', () => {
    expect(violations("const x = 'SA';", 'f')).toHaveLength(1);
    expect(violations('const due = eta - 48 * 3_600_000;', 'f')).toHaveLength(1);
    expect(violations("const t = 'A SABER certificate';", 'f')).toHaveLength(1);
    expect(violations("if (c === 'QA') go();", 'f')).toHaveLength(1);
    expect(violations('// Saudi rule in a comment is not code', 'f')).toEqual([]);
    expect(violations('const h = rules.profile.hours; // 48 stays out', 'f')).toEqual([]);
  });
});
