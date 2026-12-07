// Runs the cargo-facts RULES once over the blind set (docs/records/blind-drafts/cargo-facts-blind-30.json, written without sight of the rules) and reports caught / missed / wrong / false. Does not tune anything.
import fs from 'node:fs';
import { readCargoFacts } from '../../packages/intake/src/read/cargo-facts.ts';
type A = Record<string, any>;
const set = JSON.parse(fs.readFileSync('docs/records/blind-drafts/cargo-facts-blind-30.json', 'utf8')) as Array<{ id: string; subject: string; body: string; expected: A }>;
const tot: Record<string, { stated: number; caught: number; missed: number; wrong: number; falsePos: number }> = {};
const row = (k: string) => (tot[k] ??= { stated: 0, caught: 0, missed: 0, wrong: 0, falsePos: 0 });
const near = (a: any, b: any) => typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) / Math.max(1, Math.abs(b)) < 0.02;
const toM = (v: number, u: string) => v * ({ mm: 0.001, cm: 0.01, m: 1, in: 0.0254, ft: 0.3048 } as Record<string, number>)[u]!;
const toKg = (v: number, u: string) => v * ({ kg: 1, t: 1000, lb: 0.45359237 } as Record<string, number>)[u]!;
const detail: string[] = [];
for (const m of set) {
  const got = readCargoFacts(`${m.subject}\n${m.body}`) as A;
  const e = m.expected;
  const check = (k: string, ok: (g: A, x: A) => boolean) => {
    const r = row(k);
    if (e[k] == null) { if (got[k] != null) { r.falsePos++; detail.push(`${m.id} FALSE ${k}: ${JSON.stringify(got[k]).slice(0, 100)}`); } return; }
    r.stated++;
    if (got[k] == null) { r.missed++; detail.push(`${m.id} MISSED ${k}`); return; }
    if (ok(got[k], e[k])) r.caught++; else { r.wrong++; detail.push(`${m.id} WRONG ${k}: got ${JSON.stringify(got[k]).slice(0, 120)} want ${JSON.stringify(e[k])}`); }
  };
  check('piece_size', (g, x) => { const gv = g.value ?? g; return near(toM(gv.length, g.unit ?? x.unit), toM(x.length, x.unit)); });
  check('piece_weight', (g, x) => near(toKg(g.value, g.unit), toKg(x.value, x.unit)));
  check('stackable', (g, x) => (g.value ?? g) === x || g.value === x);
  check('dangerous_goods', (g, x) => { const v = g.value ?? g; return (x.un ?? []).every((u: string) => (v.un ?? []).map(String).some((y: string) => y.replace(/\D/g, '') === u.replace(/\D/g, ''))) && (x.classes ?? []).every((c: string) => (v.classes ?? []).map(String).includes(String(c))); });
  check('temperature', (g, x) => { const v = g.value ?? g; const lo = near(v.min, x.min), hi = near(v.max, x.max); return x.min != null || x.max != null ? lo || hi : v.mode === x.mode; });
}
let st = 0, ca = 0;
console.log('fact'.padEnd(18), 'stated caught missed wrong false-positives');
for (const [k, r] of Object.entries(tot)) { st += r.stated; ca += r.caught; console.log(k.padEnd(18), String(r.stated).padStart(6), String(r.caught).padStart(6), String(r.missed).padStart(6), String(r.wrong).padStart(5), String(r.falsePos).padStart(5)); }
console.log(`TOTAL stated ${st}, caught ${ca} (${Math.round((ca / st) * 100)}%)`);
console.log(detail.join('\n'));
