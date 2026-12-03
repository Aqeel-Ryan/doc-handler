import type { Tx } from '@spot/db';
import { loadPortResolver, portModeOfLane } from '@spot/kernel';
import { loadRfqContext } from '@spot/sourcing/service';
import type { Coverage } from '@spot/sourcing';
import { QuotingError } from '../errors.ts';
import type { OptionRow } from './build.ts';

/** The coordinator's answer to "Does this rate cover delivery to <destination>?". */
export type CoverageAnswer = { answer: 'yes' } | { answer: 'no'; place: string };
export interface CoverageConfirmed { option_id: string; quote_ids: string[]; answer: 'yes' | 'no'; by: string; at: string; destination: string; place: string | null; place_locode: string | null }
export interface CoverageQuestion { needed: boolean; destination: string }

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

/** Is the question needed for an option made of these partner quotes, and has it been answered already (for the same quotes)? */
export async function coverageQuestion(tx: Tx, rfqId: string, optionId: string, quoteIds: string[]): Promise<CoverageQuestion & { quoteIds: string[]; answered: CoverageConfirmed | null }> {
  const destination = await destinationName(tx, rfqId);
  const cov = (await tx.query(`SELECT coverage FROM partner_quote WHERE id = ANY($1)`, [quoteIds])).rows.map((r) => r.coverage as Coverage | null);
  const stated = cov.length > 0 && cov.every((c) => !coverageNotStated(c));
  const given = ((await tx.query(`SELECT coverage_confirmed FROM rfq WHERE id = $1`, [rfqId])).rows[0]?.coverage_confirmed ?? []) as CoverageConfirmed[];
  const answered = given.find((g) => g.option_id === optionId || sameIds(g.quote_ids ?? [], quoteIds)) ?? null;
  return { needed: !stated && !answered, destination, quoteIds, answered };
}

/**
 * The question of choosing. Not needed (coverage stated, or answered before for this option): nothing happens. Needed and no answer: 422 `coverage_question` with the destination and quote ids.
 * YES: recorded (who, when, option, destination) on the RFQ. NO: the place the coordinator typed is resolved like any RFQ place (never guessed: unresolved or ambiguous is 422 with suggestions),
 * recorded, and a second-lane review row (price_stops_short, evidence_key 'coverage-no:<option>') is opened once. Returns what was recorded, or null when nothing was asked.
 */
export async function settleCoverage(tx: Tx, actor: string, rfqId: string, o: { id: string; partnerQuoteIds: string[] }, answer: CoverageAnswer | undefined, now: Date): Promise<CoverageConfirmed | null> {
  const q = await coverageQuestion(tx, rfqId, o.id, o.partnerQuoteIds);
  if (!q.needed) return null;
  if (!answer) throw new QuotingError('coverage_question', 'Say whether this rate covers delivery to the destination.', { destination: q.destination, quoteIds: q.quoteIds });
  let place: string | null = null, locode: string | null = null;
  if (answer.answer === 'no') {
    const typed = answer.place.trim();
    if (!typed) throw new QuotingError('place_unresolved', 'Pick the place from the list.', { suggestions: [] });
    const lane = (await loadRfqContext(tx, rfqId, null)).lane;
    const res = (await loadPortResolver(tx)).resolve(typed, null, portModeOfLane(lane.mode as 'FCL' | 'LCL' | 'AIR' | 'FTL' | 'LTL'));
    if (res.status !== 'known') throw new QuotingError('place_unresolved', 'Pick the place from the list.', { suggestions: res.status === 'uncertain' ? res.suggestions.map((s) => ({ code: s.code, name: s.name, country: s.country })) : [] });
    place = typed; locode = res.code;
  }
  const rec: CoverageConfirmed = { option_id: o.id, quote_ids: o.partnerQuoteIds, answer: answer.answer, by: actor, at: now.toISOString(), destination: q.destination, place, place_locode: locode };
  await tx.query(`UPDATE rfq SET coverage_confirmed = coverage_confirmed || $2::jsonb WHERE id = $1`, [rfqId, JSON.stringify([rec])]);
  if (answer.answer === 'no') {
    await tx.query(
      `INSERT INTO lane_review (tenant_id, rfq_id, kind, evidence_key, partner_quote_id, stops_at_locode, evidence_text, state)
       VALUES (app_current_tenant(), $1, 'price_stops_short', $2, $3, $4, $5, 'open') ON CONFLICT (rfq_id, kind, evidence_key) DO NOTHING`,
      [rfqId, `coverage-no:${o.id}`, o.partnerQuoteIds[0] ?? null, locode, `The coordinator says this rate does not cover delivery to ${q.destination}`]);
  }
  return rec;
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
  const lane = (await loadRfqContext(tx, rfqId, null)).lane;
  const resolver = await loadPortResolver(tx);
  let raised = 0;
  for (const o of short) {
    const quoteId = o.partnerQuoteIds[0]!;
    const cov = o.coverage as Coverage | null;
    const words = cov?.text?.trim() || cov?.covers_to?.trim() || null;
    let locode: string | null = null;
    if (cov?.covers_to?.trim()) {
      const res = resolver.resolve(cov.covers_to, null, portModeOfLane(lane.mode as 'FCL' | 'LCL' | 'AIR' | 'FTL' | 'LTL'));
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
