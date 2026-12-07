import { canonicalCurrency } from '@spot/kernel';
import type { PartnerReplyRead, QuoteReaderContext, QuoteUnit } from '@spot/sourcing';
import { containerKind, currenciesIn, currencyStated, NEEDS_CURRENCY_WHY, figuresIn, groundModelRead, rowMatches, unitsIn, type GroundedResultLike, type HeaderOf, type ModelQuote } from '@spot/sourcing/quote';
import type { VisionQuote } from './model.ts';

/**
 * A SHEET WITH SEVERAL LINES. The model lists every printed price with where it sits (origin, destination, equipment) and what stands over it (header_evidence).
 * The CODE, not the model, takes the currency and unit from the header for the cells under it, and picks the row of the asked lane: exactly one match is the reading
 * (still from an image, still waiting for a person); none or several stay options for a person.
 */
type Option = VisionQuote['options'][number];
type Break = VisionQuote['breaks'][number];
const money = (n: number) => n.toLocaleString('en-US');
const flat = (s: string) => s.replace(/\s+/g, ' ').trim().toLowerCase();
const only = <T,>(s: Set<T>): T | null => (s.size === 1 ? [...s][0]! : null);

/** The option with currency and unit filled from its header where its own line names none; null (with why) where the header says otherwise than the model. */
function underHeader(o: Option, notes: string[]): Option | null {
  const model = canonicalCurrency(o.currency);   // one rule (decision 64): a bare '$' is USD, a bare dirham AED; an ambiguous word stays as written
  const headCur = currenciesIn(o.evidence).size ? null : only(currenciesIn(o.header_evidence));
  if (headCur && model && model !== headCur) { notes.push(`An option (${model} ${money(o.unit_amount)}) differs from its column header (${headCur}): it was dropped.`); return null; }
  const heads = unitsIn(o.evidence).size ? new Set<QuoteUnit>() : unitsIn(o.header_evidence);
  if (heads.size && o.unit !== 'none' && !heads.has(o.unit)) { notes.push(`An option (${money(o.unit_amount)}) differs from the unit in its column header: it was dropped.`); return null; }
  // a column or row headed by a container size prices a container
  const unit = o.unit !== 'none' ? o.unit : only(heads) ?? (containerKind(o.row_equipment) ? 'per_container' : 'none');
  return { ...o, currency: headCur ?? model, unit };
}

/** null: the answer is not a multi-line sheet, the ordinary checks apply. */
export function groundTables(m: VisionQuote, T: string, ctx: QuoteReaderContext): GroundedResultLike | null {
  if (m.breaks.length) return groundBreaks(m, T, ctx);
  if (m.outcome !== 'options' || !m.options.length) return null;
  const notes: string[] = [];
  const headerOf: HeaderOf = (evidence, amount) => m.options.find((o) => o.unit_amount === amount && flat(o.evidence) === flat(evidence))?.header_evidence || null;
  // the same cell listed twice is one row; a row that fails a check still counts as a match (it is not passed over for another)
  const rows = [...new Map(m.options.map((o) => [JSON.stringify([o.row_origin, o.row_destination, o.row_equipment, o.unit_amount, o.currency].map((x) => flat(String(x)))), o])).values()];
  const matched = rows.filter((o) => rowMatches(o, ctx));
  if (matched.length === 1) {
    const o = underHeader(matched[0]!, notes);
    if (o && o.unit !== 'none' && figuresIn(o.evidence).some((x) => Math.abs(x - o.unit_amount) < 0.006)) {
      // what the sheet says of another row does not belong to this one: its transit time, and the table's other prices listed as charges
      const others = new Set(rows.filter((r) => flat(r.evidence) !== flat(o.evidence)).map((r) => flat(r.evidence)));
      const cells = new Set(rows.map((r) => r.unit_amount));
      const q = groundModelRead({
        ...m, outcome: 'quote', currency: o.currency, unit_amount: o.unit_amount, unit: o.unit, unit_said: '', price_evidence: o.evidence, options: [],
        charges: m.charges.filter((c) => !(c.section === 'freight' && cells.has(c.amount))),
        ...(others.has(flat(m.transit_evidence)) ? { transit_days: 0, transit_evidence: '' } : {}),
      } as ModelQuote, T, ctx, null, headerOf);
      // no currency stated: every row is offered with the currency blank, the row of the asked lane first
      if (q.read?.kind === 'options' && q.read.reason === 'needs_currency') {
        const mine = { ...o, label: `${o.row_origin} to ${o.row_destination}, ${o.row_equipment || ctx.lane.mode} (the lane asked)`.slice(0, 140) };
        const rest = rows.filter((r) => r !== matched[0]).flatMap((r) => underHeader(r, notes) ?? []);
        const all = groundModelRead({ ...m, outcome: 'options', options: [mine, ...rest] } as ModelQuote, T, ctx, null, headerOf);
        if (all.read?.kind === 'options') return { read: all.read, notes: [...notes, ...all.notes, `The row of the lane asked is first: ${o.row_origin} to ${o.row_destination}.`] };
      }
      return { read: q.read, notes: [...q.notes, `Row taken for the lane asked: ${o.row_origin} to ${o.row_destination}, ${o.row_equipment || ctx.lane.mode}.`] };
    }
  }
  const options = m.options.flatMap((o) => underHeader(o, notes) ?? []);
  const g = groundModelRead({ ...m, options } as ModelQuote, T, ctx, null, headerOf);
  return { read: g.read, notes: [...notes, ...g.notes] };
}

/** An air table with several destinations: the breaks of the one row that is the asked lane's, then the ordinary pick by chargeable weight. */
function groundBreaks(m: VisionQuote, T: string, ctx: QuoteReaderContext): GroundedResultLike {
  const headerOf: HeaderOf = (evidence, amount) => m.breaks.find((b) => b.rate_per_kg === amount && flat(b.evidence) === flat(evidence))?.header_evidence || null;
  const key = (b: Break) => JSON.stringify([flat(b.row_origin), flat(b.row_destination)]);
  const named = m.breaks.some((b) => b.row_origin.trim() || b.row_destination.trim());
  const groups = [...new Set(m.breaks.map(key))];
  // with no lane places to compare, a single row is read as before
  const matched = groups.filter((k) => rowMatches(m.breaks.find((b) => key(b) === k)!, ctx));
  if (!named || (groups.length === 1 && (!ctx.places || matched.length === 1))) return groundModelRead(m as ModelQuote, T, ctx, null, headerOf);
  if (matched.length !== 1) {
    const why = `The sheet lists weight breaks for ${groups.length} lane(s) and ${matched.length ? 'more than one' : 'none'} could be told to be the lane asked: nothing was taken, a person picks.`;
    const currency = (b: Break) => only(currenciesIn(b.header_evidence)) ?? canonicalCurrency(m.currency);
    // a currency the sheet states neither over nor beside the break stays blank for the person to set
    const stated = (b: Break) => { const c = currency(b); return /^[A-Z]{3}$/.test(c) && currencyStated(c, b.evidence, `${T}\n${b.header_evidence}`) ? c : ''; };
    const options = m.breaks.filter((b) => b.rate_per_kg > 0).map((b) => ({ currency: stated(b), unit_amount: b.rate_per_kg, unit: 'per_kg' as const, label: `${b.row_origin} to ${b.row_destination}, from ${b.from_kg} kg`.slice(0, 140), evidence: b.evidence }));
    const blank = options.some((o) => !o.currency);
    const read: PartnerReplyRead = { kind: 'options', options, read_by: 'model', reason: blank ? 'needs_currency' : 'needs_person', why: blank ? `${why} ${NEEDS_CURRENCY_WHY}` : why };
    return { read, notes: [why] };
  }
  const breaks = m.breaks.filter((b) => key(b) === matched[0]);
  const mine = new Set(breaks.map((b) => flat(b.evidence)));
  const others = new Set(m.breaks.map((b) => flat(b.evidence)).filter((e) => !mine.has(e)));
  const notMine = (e: string) => others.has(flat(e));
  const g = groundModelRead({
    ...m, outcome: 'quote', breaks, options: [], charges: m.charges.filter((c) => !notMine(c.evidence)),
    ...(notMine(m.transit_evidence) ? { transit_days: 0, transit_evidence: '' } : {}), ...(notMine(m.min_evidence) ? { min_charge: 0, min_evidence: '' } : {}),
  } as ModelQuote, T, ctx, null, headerOf);
  return { read: g.read, notes: [...g.notes, `Rows taken for the lane asked: ${breaks[0]!.row_origin} to ${breaks[0]!.row_destination}.`] };
}
