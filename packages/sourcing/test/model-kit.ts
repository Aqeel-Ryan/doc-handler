// A fake model for the offline tests (not a test file). It returns a CRAFTED answer; with `auto` (the default) it fills in the sentence a careful model would have copied for each value
// (the line of the mail that holds the figure), so a test only states what it is about. A test of the evidence checks themselves passes `{ auto: false }` and writes every sentence itself.
import type { JsonReader, JsonTask } from '@spot/kernel';
import { plainDigits } from '@spot/intake';
import { BLANK_MODEL_QUOTE, type ModelQuote } from '../src/quote/index.ts';

export class FakeReader implements JsonReader {
  readonly id = 'fake-model';
  failures = 0;
  calls: JsonTask[] = [];
  constructor(private answer: unknown | null | 'fail', private opts: { auto?: boolean } = {}) {}
  async readJson(task: JsonTask): Promise<unknown | null> {
    this.calls.push(task);
    if (this.answer === 'fail') { this.failures++; return null; }
    if (this.opts.auto === false || !this.answer || typeof this.answer !== 'object') return this.answer;
    return autoEvidence(this.answer as ModelQuote, task.text);
  }
}

/** The model answer with its blanks filled: a quote of USD / lump_sum unless the test says otherwise. */
export const modelAnswer = (o: Partial<ModelQuote> = {}): ModelQuote => ({ ...BLANK_MODEL_QUOTE, outcome: 'quote', currency: 'USD', unit: 'lump_sum', ...o });

const forms = (n: number): string[] => [String(n), n.toFixed(2), n.toLocaleString('en-US', { maximumFractionDigits: 2 }), n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })];
const lineOf = (text: string, test: (l: string) => boolean): string => text.slice(Math.max(0, text.indexOf('Subject:'))).split('\n').map((l) => l.trim()).find((l) => l && test(l)) ?? '';
const withNumber = (text: string, n: number): string => lineOf(text, (l) => forms(n).some((f) => new RegExp(`(?<![\\d.,])${f.replace(/[.,]/g, '\\$&')}(?![\\d])`).test(plainDigits(l))));

/** Fills each empty sentence from the first line of the mail that holds the value. A sentence the test wrote is left alone. */
export function autoEvidence(a: ModelQuote, text: string): ModelQuote {
  const out: ModelQuote = { ...a, charges: a.charges.map((c) => ({ ...c })), options: a.options.map((o) => ({ ...o })), breaks: a.breaks.map((b) => ({ ...b })) };
  if (!out.price_evidence && out.unit_amount > 0) out.price_evidence = withNumber(text, out.unit_amount);
  if (!out.transit_evidence && out.transit_days > 0) out.transit_evidence = lineOf(text, (l) => new RegExp(`(?<![\\d])${out.transit_days}(?![\\d])`).test(plainDigits(l)) && /day|transit|t\/t|يوم/i.test(l));
  if (!out.valid_evidence && out.valid_until) out.valid_evidence = lineOf(text, (l) => /valid|until|till|ساري|صالح/i.test(l));
  if (!out.etd_evidence && out.etd) out.etd_evidence = lineOf(text, (l) => /etd|sail|depart/i.test(l));
  if (!out.carrier_evidence && out.carrier) out.carrier_evidence = lineOf(text, (l) => l.toLowerCase().includes(out.carrier.toLowerCase()));
  if (!out.routing_evidence && out.routing !== 'none') out.routing_evidence = lineOf(text, (l) => (out.via_port ? l.toLowerCase().includes(out.via_port.toLowerCase()) : /direct|non-?stop|مباشر/i.test(l)));
  if (!out.coverage_text && (out.coverage_from || out.coverage_to)) out.coverage_text = '';
  if (!out.min_evidence && out.min_charge > 0) out.min_evidence = withNumber(text, out.min_charge);
  for (const c of out.charges) if (!c.evidence && c.amount > 0) c.evidence = withNumber(text, c.amount);
  for (const o of out.options) if (!o.evidence && o.unit_amount > 0) o.evidence = withNumber(text, o.unit_amount);
  for (const b of out.breaks) if (!b.evidence && b.rate_per_kg > 0) b.evidence = withNumber(text, b.rate_per_kg);
  return out;
}
