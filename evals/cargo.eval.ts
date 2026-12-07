// cargo-facts: the RULES (readCargoFacts, no model, no recording) run over the blind set of 30 English enquiries (docs/records/blind-drafts/cargo-facts-blind-30.json, written without sight of the rules; docs/records/CARGO-BLIND-30.md).
// right = a fact the mail states that the rules caught correctly; total = facts stated (81). `limit` 57 is a REGRESSION FLOOR (pinned 55 on 7 Dec 2026; raised to 57 on 8 Dec 2026 after the round 3.0 negation fix), not a target: it must not fall. Known misses are listed in evals/README.md.
import fs from 'node:fs';
import path from 'node:path';
import { readCargoFacts } from '../packages/intake/src/read/cargo-facts.ts';
import type { Eval } from './lib.ts';

type A = Record<string, any>;
const near = (a: any, b: any) => typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) / Math.max(1, Math.abs(b)) < 0.02;
const toM = (v: number, u: string) => v * ({ mm: 0.001, cm: 0.01, m: 1, in: 0.0254, ft: 0.3048 } as Record<string, number>)[u]!;
const toKg = (v: number, u: string) => v * ({ kg: 1, t: 1000, lb: 0.45359237 } as Record<string, number>)[u]!;
export const PINNED_CAUGHT = 57;

export const evals: Eval[] = [{
  name: 'cargo-facts-blind', task: 'cargo-facts (rules)', what: 'cargo facts read by rules: caught / stated, blind set of 30 mails',
  async run() {
    const set = JSON.parse(fs.readFileSync(path.resolve(import.meta.dirname, '../docs/records/blind-drafts/cargo-facts-blind-30.json'), 'utf8')) as Array<{ id: string; subject: string; body: string; expected: A }>;
    let stated = 0, caught = 0, wrong = 0, falsePos = 0;
    for (const m of set) {
      const got = readCargoFacts(`${m.subject}\n${m.body}`) as A;
      const e = m.expected;
      const check = (k: string, ok: (g: A, x: A) => boolean) => {
        if (e[k] == null) { if (got[k] != null) falsePos++; return; }
        stated++;
        if (got[k] == null) return;
        if (ok(got[k], e[k])) caught++; else wrong++;
      };
      check('piece_size', (g, x) => { const gv = g.value ?? g; return near(toM(gv.length, g.unit ?? x.unit), toM(x.length, x.unit)); });
      check('piece_weight', (g, x) => near(toKg(g.value, g.unit), toKg(x.value, x.unit)));
      check('stackable', (g, x) => (g.value ?? g) === x || g.value === x);
      check('dangerous_goods', (g, x) => { const v = g.value ?? g; return (x.un ?? []).every((u: string) => (v.un ?? []).map(String).some((y: string) => y.replace(/\D/g, '') === u.replace(/\D/g, ''))) && (x.classes ?? []).every((c: string) => (v.classes ?? []).map(String).includes(String(c))); });
      check('temperature', (g, x) => { const v = g.value ?? g; const lo = near(v.min, x.min), hi = near(v.max, x.max); return x.min != null || x.max != null ? lo || hi : v.mode === x.mode; });
    }
    return { passed: caught, total: stated, limit: PINNED_CAUGHT, note: `${wrong} wrong, ${falsePos} false positives (known)` };
  },
}];
