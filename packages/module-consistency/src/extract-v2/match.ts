import type { Container, Leg, Line } from './model.ts';

/** Words of 3+ letters/digits, lower case. */
const words = (s: string | null) => new Set((s ?? '').toLowerCase().match(/[a-z0-9]{3,}/g) ?? []);
export function similarity(a: string | null, b: string | null): number {
  const x = words(a), y = words(b);
  if (!x.size || !y.size) return 0;
  let inter = 0;
  for (const w of x) if (y.has(w)) inter++;
  return inter / Math.max(x.size, y.size);
}
const DESC_OK = 0.34;

export type LineBy = 'decision' | 'line_no' | 'hs_description' | 'quantity';
export interface LinePair { inv: Line; pl: Line; by: LineBy }
/** A pairing a person must decide: which packing-list line (if any) matches this invoice line. */
export interface PairingQuestion { invoiceLine: number; invoiceLineNo: number | null; description: string | null; candidates: number[]; why: 'ambiguous' | 'no_match' }
export interface LineMatch { pairs: LinePair[]; questions: PairingQuestion[]; unmatchedPacking: Line[] }

/**
 * Invoice lines to packing-list lines, most reliable first: the decision a person already made, the line number (when the
 * descriptions or HS codes do not contradict it), HS code plus description, then quantity and unit. A line that has no
 * confident partner, or has several, becomes a question for a person. Nothing is guessed.
 * `decisions`: invoice line index -> packing line index, or null for "no matching line".
 */
export function matchLines(inv: Line[], pl: Line[], decisions: Record<number, number | null> = {}): LineMatch {
  const taken = new Set<number>();
  const pairs: LinePair[] = [];
  const questions: PairingQuestion[] = [];
  const left: Line[] = [];
  const noPartner = new Set<number>();
  const take = (i: Line, p: Line, by: LineBy) => { taken.add(p.index); pairs.push({ inv: i, pl: p, by }); };
  const free = () => pl.filter((p) => !taken.has(p.index));

  for (const i of inv) {
    if (i.index in decisions) {
      const d = decisions[i.index];
      const p = d == null ? undefined : pl.find((x) => x.index === d);
      if (p && !taken.has(p.index)) take(i, p, 'decision'); else noPartner.add(i.index);
    } else left.push(i);
  }
  const rest: Line[] = [];
  // 1. line number
  for (const i of left) {
    const p = i.lineNo == null ? undefined : free().find((x) => x.lineNo === i.lineNo);
    const contradicts = !!p && ((i.hs && p.hs && i.hs !== p.hs) || (i.description && p.description && similarity(i.description, p.description) < DESC_OK && !(i.hs && p.hs && i.hs === p.hs)));
    if (p && !contradicts) take(i, p, 'line_no'); else rest.push(i);
  }
  // 2. HS code + description, then 3. quantity + unit; more than one candidate is a question
  for (const i of rest) {
    const byHs = free().filter((p) => i.hs && p.hs === i.hs && similarity(i.description, p.description) >= DESC_OK);
    if (byHs.length === 1) { take(i, byHs[0]!, 'hs_description'); continue; }
    if (byHs.length > 1) { questions.push({ invoiceLine: i.index, invoiceLineNo: i.lineNo, description: i.description, candidates: byHs.map((p) => p.index), why: 'ambiguous' }); continue; }
    const byQty = free().filter((p) => i.qty != null && p.qty === i.qty && (!i.unit || !p.unit || i.unit === p.unit) && (similarity(i.description, p.description) >= DESC_OK || (!i.description || !p.description)));
    if (byQty.length === 1 && !i.hs) { take(i, byQty[0]!, 'quantity'); continue; }
    if (byQty.length >= 1) { questions.push({ invoiceLine: i.index, invoiceLineNo: i.lineNo, description: i.description, candidates: byQty.map((p) => p.index), why: byQty.length > 1 ? 'ambiguous' : 'no_match' }); continue; }
    // only worth asking when the packing list still has unpaired lines it could be
    if (free().length) questions.push({ invoiceLine: i.index, invoiceLineNo: i.lineNo, description: i.description, candidates: free().map((p) => p.index), why: 'no_match' });
  }
  return { pairs, questions, unmatchedPacking: free() };
}

// ── legs ──
const norm = (s: string | null) => (s ?? '').toUpperCase().replace(/[^A-Z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
/** Same port or place: equal names, or the first word agrees (HAMAD vs HAMAD PORT, QATAR). UN/LOCODEs compare as written. */
export function samePlace(a: string | null, b: string | null): boolean | null {
  if (!a || !b) return null;
  const x = norm(a), y = norm(b);
  if (x === y) return true;
  const lo = (s: string) => /^[A-Z]{5}$/.test(s);
  if (lo(x.replace(/ /g, '')) && lo(y.replace(/ /g, ''))) return x.replace(/ /g, '') === y.replace(/ /g, '');
  const fx = x.split(' ')[0]!, fy = y.split(' ')[0]!;
  return fx.length >= 4 && fx === fy;
}
const stripVessel = (s: string) => norm(s).replace(/^(MV|M V|MT|M T|SS) /, '').replace(/ /g, '');
export const sameName = (a: string | null, b: string | null): boolean | null => (!a || !b ? null : stripVessel(a) === stripVessel(b));

/** Pairs legs of two documents by sequence, then by the port pair when the sequences disagree. */
export function matchLegs(a: Leg[], b: Leg[]): Array<{ a: Leg; b: Leg; by: 'sequence' | 'ports' }> {
  const out: Array<{ a: Leg; b: Leg; by: 'sequence' | 'ports' }> = [];
  const used = new Set<Leg>();
  for (const x of a) {
    const byPorts = b.find((y) => !used.has(y) && samePlace(x.loadPort, y.loadPort) === true && samePlace(x.dischargePort, y.dischargePort) === true);
    const bySeq = b.find((y) => !used.has(y) && y.sequence === x.sequence && !x.synthetic && !y.synthetic);
    // the same sequence counts unless the ports say it is another leg
    const seqOk = bySeq && samePlace(x.loadPort, bySeq.loadPort) !== false && samePlace(x.dischargePort, bySeq.dischargePort) !== false;
    const y = seqOk ? bySeq : byPorts;
    if (y) { used.add(y); out.push({ a: x, b: y, by: seqOk ? 'sequence' : 'ports' }); }
  }
  return out;
}

// ── containers ──
export interface ContainerMatch { both: Array<{ a: Container; b: Container }>; onlyA: Container[]; onlyB: Container[]; near: Array<{ a: Container; b: Container }> }
const oneEdit = (x: string, y: string) => {
  if (x.length !== y.length) return false;
  let d = 0;
  for (let i = 0; i < x.length; i++) if (x[i] !== y[i] && ++d > 1) return false;
  return d === 1;
};
/** By container number. A number one character off a number on the other document is reported as "near", never paired silently. */
export function matchContainers(a: Container[], b: Container[]): ContainerMatch {
  const bm = new Map(b.map((c) => [c.number, c]));
  const both: ContainerMatch['both'] = [];
  const onlyA: Container[] = [];
  for (const c of a) { const o = bm.get(c.number); if (o) { both.push({ a: c, b: o }); bm.delete(c.number); } else onlyA.push(c); }
  let onlyB = [...bm.values()];
  const near: ContainerMatch['near'] = [];
  for (const c of [...onlyA]) {
    const o = onlyB.find((x) => oneEdit(c.number, x.number));
    if (o) { near.push({ a: c, b: o }); onlyA.splice(onlyA.indexOf(c), 1); onlyB = onlyB.filter((x) => x !== o); }
  }
  return { both, onlyA, onlyB, near };
}

// ── totals ──
export function sumOf(values: Array<number | null>): { sum: number; complete: boolean } {
  const v = values.filter((x): x is number => x != null);
  return { sum: v.reduce((s, x) => s + x, 0), complete: v.length === values.length && values.length > 0 };
}
export function withinTolerance(a: number, b: number, relative = 0.005): boolean {
  return Math.abs(a - b) <= Math.max(Math.abs(b) * relative, 0.0005);
}
