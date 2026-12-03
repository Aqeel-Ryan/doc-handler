import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { AR } from '../lib/ar-strings';
import { AR_NOUNS, arCount, stripTashkeel } from '../../../packages/kernel/src/arabic-count';

/** The mistake cannot come back: "28 أيام", "{n} حاوية", "3 يوم" in any Arabic text the product writes. Every counted noun goes through arCount (server) or a {n|day} marker (web strings). */
const FORMS = new Map<string, { noun: string; kind: 'singular' | 'plural' | 'dual' | 'acc' }>();
for (const [noun, f] of Object.entries(AR_NOUNS)) {
  // The bare words only: "ساعة عمل" is checked as the word "ساعة" too, which is the same agreement.
  const base = stripTashkeel(f.one).split(' ')[0]!;
  FORMS.set(base, { noun, kind: 'singular' });
  FORMS.set(stripTashkeel(f.plural).split(' ')[0]!, { noun, kind: 'plural' });
  FORMS.set(stripTashkeel(f.dualNom), { noun, kind: 'dual' }); FORMS.set(stripTashkeel(f.dualGen), { noun, kind: 'dual' });
  FORMS.set(stripTashkeel(f.acc).split(' ')[0]!, { noun, kind: 'acc' });
}
// "ساعة" is the singular of hour and of working hour; "ساعات" the plural of both: the same forms, the first one registered wins and the check below only uses the form.
const WORDS = [...FORMS.keys()].sort((a, b) => b.length - a.length);
const COUNTED = new RegExp(String.raw`(\{\w+\}|[0-9]+)[ \u00a0]+(${WORDS.join('|')})(?![ء-ي])`, 'gu');

/** What is wrong with "<number> <noun>" in this text, or null. */
export function disagreements(text: string): string[] {
  const t = stripTashkeel(text);
  const bad: string[] = [];
  for (const m of t.matchAll(COUNTED)) {
    const [whole, num, word] = [m[0], m[1]!, m[2]!];
    const f = FORMS.get(word)!;
    if (num.startsWith('{')) { bad.push(`${whole}  (a bare {placeholder} before a counted noun: use {n|${f.noun}})`); continue; }
    const n = Number(num);
    const want = stripTashkeel(arCount(n, f.noun as never));
    if (!want.startsWith(`${n} `) || stripTashkeel(`${n} ${word}`) !== want) bad.push(`${whole}  (should be: ${arCount(n, f.noun as never)})`);
  }
  return bad;
}

describe('Arabic number agreement', () => {
  it('the checker itself catches the owner’s example and accepts the right forms', () => {
    expect(disagreements('صالح 28 أيام')).toHaveLength(1);
    expect(disagreements('صالح {n} يوم')).toHaveLength(1);
    expect(disagreements('3 يوم')).toHaveLength(1);
    expect(disagreements('2 أيام')).toHaveLength(1);
    expect(disagreements('صالح 28 يومًا و 28 يوماً و3 أيام و 11 حاويةً و 5 شاحنات')).toEqual([]);
  });
  it('no value in lib/ar-strings.ts puts a number or a placeholder before a counted noun in the wrong form', () => {
    expect(Object.entries(AR).flatMap(([en, ar]) => disagreements(ar).map((d) => `${en} => ${d}`))).toEqual([]);
  });
  it('no Arabic template in the server packages writes ${…} directly before a counted noun', () => {
    const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
    const bad: string[] = [];
    const walk = (d: string) => {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        if (['node_modules', 'dist', 'test', '.next', 'quote', 'read'].includes(e.name)) continue;
        const p = path.join(d, e.name);
        if (e.isDirectory()) walk(p);
        else if (/\.ts$/.test(e.name) && !/arabic-count\.ts$/.test(e.name)) {
          const s = fs.readFileSync(p, 'utf8');
          const re = new RegExp(String.raw`\$\{[^}]+\}[ \u00a0]+(${WORDS.join('|')})(?![ء-ي])`, 'gu');
          for (const m of stripTashkeel(s).matchAll(re)) bad.push(`${path.relative(root, p)}: ${m[0]}`);
        }
      }
    };
    for (const pkg of fs.readdirSync(path.join(root, 'packages'))) if (fs.existsSync(path.join(root, 'packages', pkg, 'src'))) walk(path.join(root, 'packages', pkg, 'src'));
    walk(path.join(root, 'apps/api/src'));
    expect(bad).toEqual([]);
  });
});
