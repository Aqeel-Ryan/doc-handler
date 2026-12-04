import type { Tx } from '@spot/db';
import { loadPortResolver, portModeOfLane } from '@spot/kernel';
import { loadRfqContext } from '@spot/sourcing/service';
import type { Coverage } from '@spot/sourcing';
import { QuotingError } from '../errors.ts';
import type { OptionRow } from './build.ts';

/** The coordinator's answer to "Does this rate cover delivery to <destination>?". */
export type CoverageAnswer = { answer: 'yes' } | { answer: 'no'; place: string };
export interface CoverageConfirmed { option_id: string; quote_ids: string[]; answer: 'yes' | 'no'; by: string; at: string; destination: string; place: string | null; place_locode: string | null }
export interface CoverageQuestion { needed: boolean; destination: string; /** Every quote still to ask about, in lane order (one entry on a one-lane RFQ), each with the destination of the lane it prices. */ pending?: Array<{ quoteId: string; destination: string; mode: string }> }

/** "Not stated": no coverage at all, or one that says nothing (no from, to, covers_to or text) and is not marked limited. Never inferred. */
export function coverageNotStated(c: Coverage | null | undefined): boolean {
  if (!c) return true;
  return !c.from && !c.to && !(c.covers_to && c.covers_to.trim()) && !(c.text && c.text.trim()) && c.limited !== true;
}

const sameIds = (a: string[], b: string[]) => a.length === b.length && [...a].sort().every((x, i) => x === [...b].sort()[i]);

/** The RFQ lane's destination as a person reads it (the place name of its confirmed locode, else the words on the RFQ). */
export async function destinationName(tx: Tx, rfqId: string): Promise<string> {
  const ctx = await loadRfqContext(tx, rfqId, null);
  return ctx.facts.dest_name || ctx.lane.destText || ctx.lane.destLocode || '';
}

/** On a TWO-lane RFQ each quote is asked about the destination of the lane it prices (a through quote: the final one). */
interface CoverageUnit { quoteId: string; coverage: Coverage | null; destination: string; mode: string }
async function twoLaneUnits(tx: Tx, rfqId: string, quoteIds: string[]): Promise<CoverageUnit[] | null> {
  const lanes = (await tx.query(`SELECT id FROM rfq_lane WHERE rfq_id = $1 ORDER BY seq`, [rfqId])).rows.map((r) => r.id as string).slice(0, 2);
  if (lanes.length < 2) return null;
  const names = new Map<string, { destination: string; mode: string }>();
  for (const id of lanes) { const c = await loadRfqContext(tx, rfqId, id); names.set(id, { destination: c.facts.dest_name || c.lane.destText || c.lane.destLocode || '', mode: c.lane.mode }); }
  const rows = (await tx.query(`SELECT id, coverage, lane_id, lane_ids FROM partner_quote WHERE id = ANY($1)`, [quoteIds])).rows;
  return quoteIds.flatMap((id) => {
    const r = rows.find((x) => x.id === id);
    if (!r) return [];
    const own = ((r.lane_ids as string[] | null)?.length ? (r.lane_ids as string[]) : r.lane_id ? [r.lane_id as string] : []);
    const lane = own.length > 1 || own.includes(lanes[1]!) ? lanes[1]! : lanes[0]!;   // a through quote, or a lane-2 quote: the final destination; a lane-1 quote: the lane join
    return [{ quoteId: id, coverage: r.coverage as Coverage | null, ...names.get(lane)! }];
  });
}

/** Is the question needed for an option made of these partner quotes, and has it been answered already (for the same quotes)? On two lanes it is asked quote by quote (the first one that does not say where its rate stops). */
export async function coverageQuestion(tx: Tx, rfqId: string, optionId: string, quoteIds: string[]): Promise<CoverageQuestion & { quoteIds: string[]; answered: CoverageConfirmed | null }> {
  const given = ((await tx.query(`SELECT coverage_confirmed FROM rfq WHERE id = $1`, [rfqId])).rows[0]?.coverage_confirmed ?? []) as CoverageConfirmed[];
  const units = await twoLaneUnits(tx, rfqId, quoteIds);
  if (units) {
    const answeredFor = (id: string) => given.find((g) => (g.quote_ids ?? []).includes(id)) ?? null;
    const pending = units.filter((u) => coverageNotStated(u.coverage) && !answeredFor(u.quoteId));
    const next = pending[0];
    return { needed: pending.length > 0, destination: next?.destination ?? units[units.length - 1]?.destination ?? '', quoteIds: pending.length ? pending.map((u) => u.quoteId) : quoteIds, answered: pending.length ? null : given.find((g) => g.option_id === optionId) ?? null, pending: pending.map((u) => ({ quoteId: u.quoteId, destination: u.destination, mode: u.mode })) };
  }
  const destination = await destinationName(tx, rfqId);
  const cov = (await tx.query(`SELECT coverage FROM partner_quote WHERE id = ANY($1)`, [quoteIds])).rows.map((r) => r.coverage as Coverage | null);
  const stated = cov.length > 0 && cov.every((c) => !coverageNotStated(c));
  const answered = given.find((g) => g.option_id === optionId || sameIds(g.quote_ids ?? [], quoteIds)) ?? null;
  return { needed: !stated && !answered, destination, quoteIds, answered };
}

/**
 * The question of choosing. Not needed (coverage stated, or answered before for this option): nothing happens. Needed and no answer: 422 `coverage_question` with the destination and quote ids.
 * YES: recorded (who, when, option, destination) on the RFQ. NO: the place the coordinator typed is resolved like any RFQ place (never guessed: unresolved or ambiguous is 422 with suggestions),
 * recorded, and a second-lane review row (price_stops_short, evidence_key 'coverage-no:<option>') is opened once. Returns what was recorded, or null when nothing was asked.
 */
export async function settleCoverage(tx: Tx, actor: string, rfqId: string, o: { id: string; partnerQuoteIds: string[] }, answer: CoverageAnswer | CoverageAnswer[] | undefined, now: Date): Promise<CoverageConfirmed[]> {
  const q = await coverageQuestion(tx, rfqId, o.id, o.partnerQuoteIds);
  if (!q.needed) return [];
  const answers = answer == null ? [] : Array.isArray(answer) ? answer : [answer];
  const asks = q.pending?.length ? q.pending : [{ quoteId: o.partnerQuoteIds[0] ?? '', destination: q.destination, mode: '' }];   // one-lane RFQ: the one question, as before
  // two lanes: one answer for each quote that does not say where its rate stops, in lane order (each about the destination of the lane that quote prices)
  if (answers.length < asks.length) throw new QuotingError('coverage_question', 'Say whether this rate covers delivery to the destination.', { destination: q.destination, quoteIds: q.quoteIds, ...(q.pending?.length ? { questions: q.pending.map((p) => ({ quoteId: p.quoteId, destination: p.destination })) } : {}) });
  const out: CoverageConfirmed[] = [];
  for (const [i, ask] of asks.entries()) {
    const a = answers[i]!;
    let place: string | null = null, locode: string | null = null;
    if (a.answer === 'no') {
      const typed = a.place.trim();
      if (!typed) throw new QuotingError('place_unresolved', 'Pick the place from the list.', { suggestions: [] });
      const mode = ask.mode || (await loadRfqContext(tx, rfqId, null)).lane.mode;
      const res = (await loadPortResolver(tx)).resolve(typed, null, portModeOfLane(mode as 'FCL' | 'LCL' | 'AIR' | 'FTL' | 'LTL'));
      if (res.status !== 'known') throw new QuotingError('place_unresolved', 'Pick the place from the list.', { suggestions: res.status === 'uncertain' ? res.suggestions.map((s) => ({ code: s.code, name: s.name, country: s.country })) : [] });
      place = typed; locode = res.code;
    }
    const ids = q.pending?.length ? [ask.quoteId] : q.quoteIds;
    const rec: CoverageConfirmed = { option_id: o.id, quote_ids: ids, answer: a.answer, by: actor, at: now.toISOString(), destination: ask.destination, place, place_locode: locode };
    await tx.query(`UPDATE rfq SET coverage_confirmed = coverage_confirmed || $2::jsonb WHERE id = $1`, [rfqId, JSON.stringify([rec])]);
    if (a.answer === 'no') {
      await tx.query(
        `INSERT INTO lane_review (tenant_id, rfq_id, kind, evidence_key, partner_quote_id, stops_at_locode, evidence_text, state)
         VALUES (app_current_tenant(), $1, 'price_stops_short', $2, $3, $4, $5, 'open') ON CONFLICT (rfq_id, kind, evidence_key) DO NOTHING`,
        [rfqId, ids.length === o.partnerQuoteIds.length ? `coverage-no:${o.id}` : `coverage-no:${o.id}:${ids[0]}`, ids[0] ?? o.partnerQuoteIds[0] ?? null, locode, `The coordinator says this rate does not cover delivery to ${ask.destination}`]);
    }
    out.push(rec);
  }
  return out;
}

/**
 * A stated stop-short (the option has a 'stops_short' reason) raises the second-lane review by itself, once: one lane_review row per partner quote (evidence_key = the quote id; the unique key
 * makes a second comparison a no-op) and one 'review_open' alert for the assignee, only when the row was new. The evidence is the partner's own words; the place is set only when
 * covers_to resolves to a known place.
 */
export async function raiseStopShortReviews(tx: Tx, rfqId: string, options: OptionRow[]): Promise<number> {
  const short = options.filter((o) => o.incompleteReasons.some((r) => r.code === 'stops_short'));
  if (!short.length) return 0;
  const r = (await tx.query(`SELECT reference, assignee_id FROM rfq WHERE id = $1`, [rfqId])).rows[0] as { reference: string; assignee_id: string | null };
  const lanes = (await tx.query(`SELECT mode FROM rfq_lane WHERE rfq_id = $1 ORDER BY seq`, [rfqId])).rows.map((x) => x.mode as string);
  if (lanes.length > 1) return 0;   // the question is "does this RFQ need a second lane?": a two-lane RFQ has one already, and the option stays incomplete with its reason
  const resolver = await loadPortResolver(tx);
  let raised = 0;
  for (const o of short) for (const why of o.incompleteReasons.filter((x) => x.code === 'stops_short')) {
    const leg = why.params?.leg ? Number(why.params.leg) - 1 : 0;   // two lanes: the quote that stops short (lane order)
    const quoteId = o.partnerQuoteIds[leg] ?? o.partnerQuoteIds[0]!;
    const cov = o.partnerQuoteIds.length > 1 ? (((await tx.query(`SELECT coverage FROM partner_quote WHERE id = $1`, [quoteId])).rows[0]?.coverage ?? null) as Coverage | null) : (o.coverage as Coverage | null);
    const mode = lanes[Math.min(leg, lanes.length - 1)] ?? lanes[0] ?? 'FCL';
    const words = cov?.text?.trim() || cov?.covers_to?.trim() || null;
    let locode: string | null = null;
    if (cov?.covers_to?.trim()) {
      const res = resolver.resolve(cov.covers_to, null, portModeOfLane(mode as 'FCL' | 'LCL' | 'AIR' | 'FTL' | 'LTL'));
      if (res.status === 'known') locode = res.code;
    }
    const ins = await tx.query(
      `INSERT INTO lane_review (tenant_id, rfq_id, kind, evidence_key, partner_quote_id, stops_at_locode, evidence_text, state)
       VALUES (app_current_tenant(), $1, 'price_stops_short', $2, $3, $4, $5, 'open') ON CONFLICT (rfq_id, kind, evidence_key) DO NOTHING RETURNING id`, [rfqId, quoteId, quoteId, locode, words]);
    if (!ins.rowCount) continue;
    raised++;
    if (r.assignee_id) await tx.query(`INSERT INTO alert (tenant_id, user_id, kind, rfq_id, text) VALUES (app_current_tenant(), $1, 'review_open', $2, $3)`, [r.assignee_id, rfqId, `${r.reference}: a price stops short of the destination; a second-lane review is open.`]);
  }
  return raised;
}
