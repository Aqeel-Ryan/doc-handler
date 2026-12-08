import type { Tx } from '@spot/db';
import { autoAnswersOff, carryLaneReview, findCarry, independent, isBlocked, loadPortResolver, portModeOfLane, recordReviewRow, rememberConfirmation, type Carry, type PortResolver, type Source } from '@spot/kernel';
import { loadRfqContext, mailHashOf } from '@spot/sourcing/service';
import type { Coverage } from '@spot/sourcing';
import { isDestination, stopsShort, type DestinationFacts } from './coverage.ts';
import { limitingWords, otherPlaces, type PlaceSide } from './coverage-limits.ts';
import { confirmedPlaceAliases, isDestChargesEntry } from './stop-short-answers.ts';
import { QuotingError } from '../errors.ts';
import type { OptionRow } from './build.ts';

/** The coordinator's answer to "This rate covers delivery to <destination>?". */
export type CoverageAnswer = { answer: 'yes' } | { answer: 'no'; place: string };
/** What the reading of the quote suggests the answer is (never the answer: only a person's click is). */
export type PreAnswer = 'yes' | 'no';   // null where a field says PreAnswer | null: nothing is suggested, the person reads the sentence
export interface CoverageConfirmed {
  option_id: string; quote_ids: string[]; answer: 'yes' | 'no'; by: string; at: string; destination: string; place: string | null; place_locode: string | null;
  /** What the reading suggested, the coverage as read (null = not stated), and 'coverage_override' when the person's answer differs from a suggestion that was made (never when preAnswer is null). Absent on entries made before this was recorded. */
  preAnswer?: PreAnswer | null; read?: Coverage | null; flags?: string[];
  /** How it was answered (decisions 43 and 44): absent or 'person' = a person's own answer; 'carried' = the same question with the same words was answered on this RFQ before; 'matched' = the partner's mail and the customer's mail agree. */
  basis?: 'person' | 'carried' | 'matched';
  /** The words this answer is about (destination and the partner's sentence): the same words on the same RFQ carry it to another quote. */
  textKey?: string;
}
/** A question that did not have to be asked: answered by an earlier answer of the same RFQ (carried) or by two sources that agree (matched). Shown, tagged, with an Undo. */
export interface CoverageAuto { quoteId: string; destination: string; basis: 'carried' | 'matched'; answer: 'yes' | 'no'; place: string | null; placeLocode: string | null; sentence: string | null; read: Coverage | null;
  /** carried: who confirmed it earlier on this RFQ and when. matched: the partner's words and the customer's destination. */
  by: string | null; at: string | null; text: string; confirmationId: string | null }
/** One question of the choose dialog: one quote, about the destination of the lane it prices, with the reading and the partner's sentence. */
export interface CoverageAsk { /** The words the question is about (destination and the partner's sentence); the same words on this RFQ carry an earlier answer. */ textKey?: string; quoteId: string; destination: string; mode: string; read: Coverage | null; sentence: string | null; preAnswer: PreAnswer | null; prePlace: string }
export interface CoverageQuestion { needed: boolean; destination: string; /** Every quote still to ask about, in lane order (one entry on a one-lane RFQ), each with the destination of the lane it prices. */ pending?: CoverageAsk[] }

/** "Not stated": no coverage at all, or one that says nothing (no from, to, covers_to or text) and is not marked limited. Never inferred. */
export function coverageNotStated(c: Coverage | null | undefined): boolean {
  if (!c) return true;
  return !c.from && !c.to && !(c.covers_to && c.covers_to.trim()) && !(c.text && c.text.trim()) && c.limited !== true;
}

/** What is needed to judge the partner's sentence: the sentence stored with the coverage, the lane's origin, and the place resolver. */
export interface SentenceFacts { sentence: string | null; origin: PlaceSide; resolver: PortResolver }

/**
 * What the reading suggests. Not stated: Yes (taken as the lane asked). A stated stop-short (limited, excluding delivery, or covering to a different place): No, with that place pre-filled
 * (empty when the partner named none). Otherwise Yes, EXCEPT when the partner's sentence (`partner_quote.evidence.coverage`, or `coverage.text`) has a limiting word or names a place other than
 * the destination (and the origin): then null, nothing is suggested. Only ever a suggestion.
 */
export function preAnswerOf(c: Coverage | null | undefined, dest: DestinationFacts, said?: SentenceFacts): { preAnswer: PreAnswer | null; prePlace: string } {
  if (coverageNotStated(c)) return { preAnswer: 'yes', prePlace: '' };
  if (stopsShort(c as Coverage, dest)) {
    const place = (c as Coverage).covers_to?.trim() ?? '';
    return { preAnswer: 'no', prePlace: place && !isDestination(place, dest) ? place : '' };
  }
  const texts = [said?.sentence, (c as Coverage).text].filter((x): x is string => !!x?.trim());
  const held = texts.some((x) => limitingWords(x).length > 0 || (!!said && otherPlaces(x, { resolver: said.resolver, mode: dest.mode, dest, origin: said.origin }).length > 0));
  return { preAnswer: held ? null : 'yes', prePlace: '' };
}

const sameIds = (a: string[], b: string[]) => a.length === b.length && [...a].sort().every((x, i) => x === [...b].sort()[i]);

/** The RFQ lane's destination as a person reads it (the place name of its confirmed locode, else the words on the RFQ). */
export async function destinationName(tx: Tx, rfqId: string): Promise<string> {
  const ctx = await loadRfqContext(tx, rfqId, null);
  return ctx.facts.dest_name || ctx.lane.destText || ctx.lane.destLocode || '';
}

interface LaneFacts { destination: string; mode: string; dest: DestinationFacts; origin: PlaceSide }
async function laneFacts(tx: Tx, rfqId: string, laneId: string | null): Promise<LaneFacts> {
  const c = await loadRfqContext(tx, rfqId, laneId);
  const functions = c.lane.destLocode ? ((await tx.query(`SELECT functions FROM ref_unlocode WHERE code = $1`, [c.lane.destLocode])).rows[0]?.functions as string | null | undefined) ?? null : null;
  const aliases = await confirmedPlaceAliases(tx, rfqId);   // places match exactly or by an alias a person confirmed (owner, round 4.0)
  return { destination: c.facts.dest_name || c.lane.destText || c.lane.destLocode || '', mode: c.lane.mode, dest: { locode: c.lane.destLocode ?? null, names: [c.facts.dest_name, c.lane.destText ?? '', c.lane.destLocode ?? ''].filter(Boolean), mode: c.lane.mode, functions, aliases }, origin: { locode: c.lane.originLocode ?? null, names: [c.facts.origin_name, c.lane.originText ?? ''].filter(Boolean) } };
}

/** Every quote of the option, in order, as one question: about the destination of the lane it prices (a through quote: the final one; a lane-1 quote on two lanes: the lane join). */
interface Unit extends CoverageAsk { partnerId: string | null; replyId: string | null; explicit: boolean; fromImage: boolean }
async function unitsOf(tx: Tx, rfqId: string, quoteIds: string[]): Promise<Unit[]> {
  const lanes = (await tx.query(`SELECT id FROM rfq_lane WHERE rfq_id = $1 ORDER BY seq`, [rfqId])).rows.map((r) => r.id as string).slice(0, 2);
  const facts = new Map<string, LaneFacts>();
  const factsFor = async (id: string | null) => { const k = id ?? ''; if (!facts.has(k)) facts.set(k, await laneFacts(tx, rfqId, id)); return facts.get(k)!; };
  const rows = (await tx.query(`SELECT id, coverage, evidence, lane_id, lane_ids, partner_id, reply_id, read_from_image FROM partner_quote WHERE id = ANY($1)`, [quoteIds])).rows;
  const resolver = await loadPortResolver(tx);
  const out: Unit[] = [];
  for (const id of quoteIds) {
    const r = rows.find((x) => x.id === id);
    if (!r) continue;
    const own = ((r.lane_ids as string[] | null)?.length ? (r.lane_ids as string[]) : r.lane_id ? [r.lane_id as string] : []);
    const laneId = lanes.length < 2 ? null : own.length > 1 || own.includes(lanes[1]!) ? lanes[1]! : lanes[0]!;
    const f = await factsFor(laneId);
    const cov = (r.coverage ?? null) as Coverage | null;
    const said = (r.evidence as Record<string, unknown> | null)?.coverage;
    const sentence = typeof said === 'string' && said.trim() ? said.trim() : null;
    // a through quote starts at lane 1's origin: that is its own origin, not "another place"
    const first = laneId && (own.length > 1) ? await factsFor(lanes[0]!) : null;
    const origin = first ? { locode: first.origin.locode, names: [...first.origin.names, ...f.origin.names] } : f.origin;
    const pre = preAnswerOf(cov, laneId && laneId === lanes[0] ? { ...f.dest, interLane: true } : f.dest, { sentence, origin, resolver });   // lane 1 of two ends at the join: a rate that stops there is complete for it
    // an unanswered question must show what to read: the coverage phrase when no sentence was stored with it
    const shown = sentence ?? (pre.preAnswer === null ? cov?.text?.trim() || null : null);
    // the words the question is about, WITH THE PARTNER (ruled 7 Dec): an answer never carries from one partner to another, whatever the sentence; a partner that says nothing carries only for the same partner
    const words = (sentence ?? cov?.text?.trim() ?? '') || 'not stated';
    const whose = `partner ${r.partner_id ?? 'unknown'}`;
    const explicit = pre.preAnswer === 'yes' && !coverageNotStated(cov) && !!cov?.covers_to?.trim() && cov.limited !== true && isDestination(cov.covers_to, f.dest);
    out.push({ quoteId: id, destination: f.destination, mode: f.mode, read: cov, sentence: shown, ...pre, textKey: `${f.destination} | ${whose} | ${words}`, partnerId: r.partner_id ?? null, replyId: r.reply_id ?? null, explicit, fromImage: r.read_from_image === true });
  }
  return out;
}


/**
 * The two mails behind a matched answer: the customer's own request and the partner's reply. Independent only when they are DIFFERENT mails (the Message-ID of the customer's mail, hashed like the reply's, is not the reply's
 * hash) from DIFFERENT parties (the reply's sender is none of the addresses of the customer's side: the customer, the requester, a forwarder, an address the mail mentioned, a contact of the customer, and no address of
 * the partner is one of them either). A figure or words read from an image are never matched (decision 44's last paragraph). Decision 44a.
 */
async function independentSources(tx: Tx, rfqId: string, u: Unit): Promise<boolean> {
  if (u.fromImage) return false;
  const r = (await tx.query(`SELECT source, thread_message_id, customer_id, lower(customer_email) AS customer_email, lower(requested_by_email) AS requested_by_email, lower(forwarded_by_email) AS forwarded_by_email, mentioned_emails FROM rfq WHERE id = $1`, [rfqId])).rows[0];
  if (!r || !['own_mailbox', 'common_mailbox', 'inside_mail'].includes(r.source) || !r.thread_message_id || !u.replyId || !u.partnerId) return false;
  const reply = (await tx.query(`SELECT mail_hash, lower(from_addr) AS from_addr FROM partner_reply WHERE id = $1`, [u.replyId])).rows[0];
  if (!reply?.mail_hash) return false;
  const partner = (await tx.query(`SELECT emails FROM freight_partner WHERE id = $1`, [u.partnerId])).rows[0];
  const contacts = r.customer_id ? (await tx.query(`SELECT lower(email) AS email FROM customer_contact WHERE customer_id = $1 AND email IS NOT NULL`, [r.customer_id])).rows.map((x) => x.email as string) : [];
  const customerSide = new Set<string>([r.customer_email, r.requested_by_email, r.forwarded_by_email, ...((r.mentioned_emails ?? []) as string[]).map((x) => x.toLowerCase()), ...contacts].filter((x): x is string => !!x));
  const partnerSide = [...((partner?.emails ?? []) as string[]).map((e) => e.toLowerCase()), ...(reply.from_addr ? [reply.from_addr as string] : [])];
  if (partnerSide.some((a) => customerSide.has(a))) return false;
  const customerMail: Source = { mailKey: mailHashOf(r.thread_message_id as string), party: r.customer_email ?? null };
  const partnerMail: Source = { mailKey: String(reply.mail_hash).trim(), party: `partner:${u.partnerId}` };
  return independent(customerMail, partnerMail);
}

type Auto = CoverageAuto & { unit: Unit; carry: Carry | null };

/**
 * Is the question needed for an option made of these partner quotes (every quote, about its own lane's destination), and has it been answered already for these quotes? Asked once: an answer stored for a quote is not asked again, even after a new comparison.
 * A quote not answered yet may still not need a person (decisions 43 and 44a):
 *   CARRIED  a person answered the same question on this RFQ with exactly the same words (the destination and the partner's sentence) and nothing it rests on changed since: that answer stands, shown as "confirmed by you earlier on this RFQ" with an Undo;
 *   MATCHED  the partner's mail names the very place the customer's mail asked for, in words with no limit, and the two are different mails from different parties: shown as "matches the customer's request" with an Undo.
 * Neither happens for a quote whose answer a person undid (it is asked again, and never carried or matched to it again). Nothing here writes: `settleCoverage` records them when the option is chosen.
 */
export async function coverageQuestion(tx: Tx, rfqId: string, optionId: string, quoteIds: string[]): Promise<CoverageQuestion & { quoteIds: string[]; answered: CoverageConfirmed | null; auto: CoverageAuto[]; autoUnits: Auto[] }> {
  // the destination-charges answers (round 5.0) are stored beside the coverage answers: they are not coverage answers
  const given = (((await tx.query(`SELECT coverage_confirmed FROM rfq WHERE id = $1`, [rfqId])).rows[0]?.coverage_confirmed ?? []) as Array<CoverageConfirmed | { field?: string }>).filter((g) => !isDestChargesEntry(g)) as CoverageConfirmed[];
  const units = await unitsOf(tx, rfqId, quoteIds);
  const answeredFor = (id: string) => given.find((g) => (g.quote_ids ?? []).includes(id)) ?? null;
  const open = units.filter((u) => !answeredFor(u.quoteId));
  const autoUnits: Auto[] = [];
  const pendingUnits: Unit[] = [];
  for (const u of open) {
    const key = u.textKey ?? '';
    const carry = await findCarry(tx, rfqId, 'coverage', key, u.quoteId);
    const ans = (carry?.answer ?? null) as { answer?: 'yes' | 'no'; place?: string | null; place_locode?: string | null } | null;
    if (carry && ans && (ans.answer === 'yes' || ans.answer === 'no')) {
      autoUnits.push({ unit: u, carry, quoteId: u.quoteId, destination: u.destination, basis: 'carried', answer: ans.answer, place: ans.place ?? null, placeLocode: ans.place_locode ?? null, sentence: u.sentence, read: u.read, by: carry.by, at: carry.at, text: key, confirmationId: carry.id });
      continue;
    }
    if (u.explicit && !autoAnswersOff() && !(await isBlocked(tx, rfqId, 'coverage', u.quoteId, key)) && (await independentSources(tx, rfqId, u))) {
      autoUnits.push({ unit: u, carry: null, quoteId: u.quoteId, destination: u.destination, basis: 'matched', answer: 'yes', place: null, placeLocode: null, sentence: u.sentence, read: u.read, by: null, at: null, text: key, confirmationId: null });
      continue;
    }
    pendingUnits.push(u);
  }
  const pending: CoverageAsk[] = pendingUnits.map(({ partnerId: _p, replyId: _r, explicit: _e, fromImage: _i, ...ask }) => ask);
  const answered = open.length ? null : given.find((g) => g.option_id === optionId || sameIds(g.quote_ids ?? [], quoteIds)) ?? given.find((g) => (g.quote_ids ?? []).some((x) => quoteIds.includes(x))) ?? null;
  const auto = autoUnits.map(({ unit: _u, carry: _c, ...a }) => a);
  return { needed: pending.length > 0, destination: pending[0]?.destination ?? units[units.length - 1]?.destination ?? '', quoteIds: pending.length ? pending.map((u) => u.quoteId) : quoteIds, answered, pending, auto, autoUnits };
}

/**
 * The question of choosing: EVERY chosen quote is confirmed by a person, unless the same question was already answered on this RFQ with the same words (carried) or two independent mails agree (matched): those are recorded as such
 * and never as a person's click. Needed and not answered for these quotes: 422 `coverage_question` with the destination, the quote ids and, per quote, the reading, the partner's sentence and the pre-answer.
 * The answers come in question order. The pre-answer is only a suggestion: what is recorded is the person's answer with who, when, the pre-answer and the coverage as read ('coverage_override' flagged when they differ).
 * NO: the place typed is resolved like any RFQ place (never guessed: unresolved or ambiguous is 422 with suggestions), recorded, and a second-lane review row (price_stops_short, evidence_key 'coverage-no:<option>') is opened once
 * (not when this quote already has a price_stops_short review: a stated stop-short raised it early). Returns what was recorded, or [] when nothing was asked.
 */
export async function settleCoverage(tx: Tx, actor: string, rfqId: string, o: { id: string; partnerQuoteIds: string[] }, answer: CoverageAnswer | CoverageAnswer[] | undefined, now: Date): Promise<CoverageConfirmed[]> {
  const q = await coverageQuestion(tx, rfqId, o.id, o.partnerQuoteIds);
  if (!q.needed && !q.autoUnits.length) return [];
  const answers = answer == null ? [] : Array.isArray(answer) ? answer : [answer];
  const asks = q.pending ?? [];
  if (answers.length < asks.length) throw new QuotingError('coverage_question', 'Say whether this rate covers delivery to the destination.', {
    destination: q.destination, quoteIds: q.quoteIds,
    questions: asks.map((p) => ({ quoteId: p.quoteId, destination: p.destination, read: p.read, sentence: p.sentence, preAnswer: p.preAnswer, prePlace: p.prePlace })),
  });
  const out: CoverageConfirmed[] = [];
  // what needed no person: carried from an earlier answer of this RFQ, or matched by two independent mails
  for (const a of q.autoUnits) {
    const rec: CoverageConfirmed = { option_id: o.id, quote_ids: [a.quoteId], answer: a.answer, by: actor, at: now.toISOString(), destination: a.destination, place: a.place, place_locode: a.placeLocode, preAnswer: a.unit.preAnswer, read: a.read, basis: a.basis, textKey: a.text };
    await tx.query(`UPDATE rfq SET coverage_confirmed = coverage_confirmed || $2::jsonb WHERE id = $1`, [rfqId, JSON.stringify([rec])]);
    const confId = await rememberConfirmation(tx, { rfqId, field: 'coverage', targetKey: a.quoteId, text: a.text, answer: { answer: a.answer, place: a.place, place_locode: a.placeLocode }, basis: a.basis, actor, sourceId: a.carry?.id ?? null, sourceReviewId: a.carry?.sourceReviewId ?? null, sourceRef: `quote:${a.quoteId}` });
    const partner = a.unit.partnerId ? { type: 'partner' as const, id: a.unit.partnerId } : null;
    await recordReviewRow(tx, { kind: 'coverage', actor, field: 'covers_destination', rfqId, ctx: partner, systemAnswer: a.answer, personAnswer: a.answer, basis: a.basis, sourceReviewId: a.carry?.sourceReviewId ?? null, sourceRef: a.carry ? `confirmation:${a.carry.id}` : `quote:${a.quoteId}` });
    void confId;
    out.push(rec);
  }
  for (const [i, ask] of asks.entries()) {
    const a = answers[i]!;
    let place: string | null = null, locode: string | null = null;
    if (a.answer === 'no') {
      const typed = (a.place ?? '').trim();
      if (!typed) throw new QuotingError('place_unresolved', 'Pick the place from the list.', { suggestions: [] });
      const res = (await loadPortResolver(tx, { rfqId })).resolve(typed, null, portModeOfLane((ask.mode || 'FCL') as 'FCL' | 'LCL' | 'AIR' | 'FTL' | 'LTL'));
      if (res.status !== 'known') throw new QuotingError('place_unresolved', 'Pick the place from the list.', { suggestions: res.status === 'uncertain' ? res.suggestions.map((s) => ({ code: s.code, name: s.name, country: s.country })) : [] });
      place = typed; locode = res.code;
    }
    const rec: CoverageConfirmed = { option_id: o.id, quote_ids: [ask.quoteId], answer: a.answer, by: actor, at: now.toISOString(), destination: ask.destination, place, place_locode: locode, preAnswer: ask.preAnswer, read: ask.read, ...(ask.preAnswer !== null && ask.preAnswer !== a.answer ? { flags: ['coverage_override'] } : {}), basis: 'person', textKey: ask.textKey };
    await tx.query(`UPDATE rfq SET coverage_confirmed = coverage_confirmed || $2::jsonb WHERE id = $1`, [rfqId, JSON.stringify([rec])]);
    if (ask.textKey) await rememberConfirmation(tx, { rfqId, field: 'coverage', targetKey: ask.quoteId, text: ask.textKey, answer: { answer: a.answer, place, place_locode: locode }, basis: 'person', actor });
    if (a.answer === 'no') {
      const early = await tx.query(`SELECT 1 FROM lane_review WHERE rfq_id = $1 AND kind = 'price_stops_short' AND partner_quote_id = $2 LIMIT 1`, [rfqId, ask.quoteId]);
      if (!early.rowCount) {
        const words = `The coordinator says this rate does not cover delivery to ${ask.destination}`;
        const made = await tx.query(
          `INSERT INTO lane_review (tenant_id, rfq_id, kind, evidence_key, partner_quote_id, stops_at_locode, evidence_text, state)
           VALUES (app_current_tenant(), $1, 'price_stops_short', $2, $3, $4, $5, 'open') ON CONFLICT (rfq_id, kind, evidence_key) DO NOTHING RETURNING id`,
          [rfqId, o.partnerQuoteIds.length === 1 ? `coverage-no:${o.id}` : `coverage-no:${o.id}:${ask.quoteId}`, ask.quoteId, locode, words]);
        if (made.rowCount) await carryLaneReview(tx, { rfqId, reviewId: made.rows[0].id as string, kind: 'price_stops_short', evidence: words });   // the same words were answered on this RFQ before: answered the same way
      }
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
    // one review per quote: a "No" to the coverage question, or an earlier comparison, opened it already (whatever its key)
    if ((await tx.query(`SELECT 1 FROM lane_review WHERE rfq_id = $1 AND kind = 'price_stops_short' AND partner_quote_id = $2 LIMIT 1`, [rfqId, quoteId])).rowCount) continue;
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
    if (await carryLaneReview(tx, { rfqId, reviewId: ins.rows[0].id as string, kind: 'price_stops_short', evidence: words })) continue;   // the partner's same words were answered on this RFQ before: no review, no alert
    raised++;
    if (r.assignee_id) await tx.query(`INSERT INTO alert (tenant_id, user_id, kind, rfq_id, text) VALUES (app_current_tenant(), $1, 'review_open', $2, $3)`, [r.assignee_id, rfqId, `${r.reference}: a price stops short of the destination; a second-lane review is open.`]);
  }
  return raised;
}
