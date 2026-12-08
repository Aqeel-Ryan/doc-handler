// HOW DESTINATION CHARGES ARE TREATED (round 5.0, the owner's order of 9 Dec 2026): the one table of docs/records/DESTINATION-CHARGES.md, as code. PURE: no database.
// "Each case is either settled by the partner's words or asked of the person. Nothing is assumed." The comparison (components.ts comparedPrice, build.ts) and the quotation's
// exclusions (ack.ts, through the stored reasons) both follow `destinationOutcome`: a component priced by our tariff is never stated as not included, and the exclusion names
// exactly what is not priced (the destination charges, the charges AT the stop when the partner leaves them out, the delivery FROM the stop TO the destination).
// Corrected in round 5.0 on the main session's order (and its W3 review): when the partner says nothing of the destination charges (rows R, Q) the PERSON is asked about them by name; a stop short keeps
// our tariff for the destination (S1 to S4).

/** What the partner's own words say about the DESTINATION CHARGES (not the delivery): 'both' = they say included AND not included (contradictory); null = nothing. */
export type DestWords = 'included' | 'not_included' | 'both' | null;
/**
 * Where the partner's rate ends, from the coverage reading only (compare/coverage.ts), or a person's answer:
 *   reaches      a door end, or the destination named as where it is delivered (reachesDestination);
 *   stops_short  ends at a port, airport, border or named place before the destination (stopsShort), or a person answered No / "one lane is enough";
 *   stated       a stated end that neither reaches nor stops short: a port or airport end that IS the destination ("port to port" to Hamad port);
 *   not_stated   the partner says nothing about where the rate ends.
 */
export type DestReach = 'reaches' | 'stops_short' | 'stated' | 'not_stated';
/** Our destination tariff for this shipment: 'priced' = a line applies and every line can be worked out; 'unpriced' = a line applies but cannot be worked out (said); 'none' = no line. */
export type TariffState = 'priced' | 'unpriced' | 'none';

export interface DestCase {
  /** The Incoterm and the customer's role make the destination ours to price (neededComponents: 'destination' in needs). No Incoterm or an unknown one: freight only, so not ours. */
  ours: boolean;
  /** The partner listed destination charge lines (priced from them), or a PERSON ticked "destination" as covered by a typed price. null = neither. */
  priced: 'lines' | 'covered' | null;
  words: DestWords;
  reach: DestReach;
  tariff: TariffState;
  /**
   * A PERSON's answer to "The partner's price does not say whether destination charges at <destination> are included" (rows R and Q: the partner says nothing of them), asked on choosing and stored with
   * the coverage answers (rfq.coverage_confirmed, field 'dest_charges'). null / absent = not answered yet.
   */
  answer?: 'included' | 'not_included' | null;
}

/** The row ids of DESTINATION-CHARGES.md (each has a test "[dest-row:<id>]"). */
export type DestRowId = 'N' | 'P1' | 'P2' | 'I1' | 'I2' | 'X1' | 'X2' | 'R1' | 'R2' | 'E1' | 'E2' | 'Q1' | 'Q2' | 'S1' | 'S2' | 'S3' | 'S4' | 'C1' | 'C2';

export interface DestOutcome {
  row: DestRowId;
  /**
   * Who prices the destination charges AT THE DESTINATION: 'not_ours' (the Incoterm: nothing priced, nothing stated); 'partner' (its lines, a person's tick, or its words "included": only what the partner
   * SAYS settles it); 'tariff' (our own tariff line for the destination); 'not_included' (nobody: stated on the quotation); 'ask' (the partner's words differ: the person reads both and acknowledges them).
   */
  by: 'not_ours' | 'partner' | 'tariff' | 'not_included' | 'ask';
  /** How a partner prices it (PartResult.from): its lines, a person's tick, or its words "included". */
  from: 'quote' | 'covered' | 'included' | null;
  /** The quotation states "Destination charges not included" (the destination's own charges). Never when our tariff or the partner prices them. */
  chargesExcluded: boolean;
  /** The quotation states "Destination charges at <stop> not included": only a rate that stops short whose partner SAYS the destination charges are not included (or whose words differ, C2). */
  stopChargesExcluded: boolean;
  /** The quotation states "Delivery from <stop> to <destination> not included": only a rate that stops short. */
  deliveryExcluded: boolean;
  /** What is asked of the person, not settled by the partner's words: 'coverage' = "This rate covers delivery to <destination>?" (the existing question on choosing; the mark reads "Lowest price, coverage
   *  not confirmed" until a person's Yes); 'charges' = the partner says nothing of the destination charges: the person answers "Included in the partner's price" or "Not included" on choosing (until then the
   *  option is incomplete, never marked, and cannot be chosen without the answer); 'words' = the two sentences that differ. null = settled (by the partner's words or the person's answer). */
  ask: 'coverage' | 'words' | 'charges' | null;
  /**
   * A rate that stops short whose charges at the STOP are the partner's (its lines, its "included", a person's "included") or asked (its words differ): rows P2, I2, C2 (second W3 review of round 5.0).
   * The partner's words say the rate stops short, so those lines and words are about the stop, not the destination's OWN charges: 'tariff' = our tariff prices the destination's own charges (added to the
   * partner's); 'not_included' = no tariff line: "Destination charges not included" is stated. null on every other row (there `by` is about the destination's own charges).
   */
  own: 'tariff' | 'not_included' | null;
  /** The destination is priced (the option can be complete as far as the destination goes). */
  complete: boolean;
}

type Opts = Partial<Pick<DestOutcome, 'chargesExcluded' | 'stopChargesExcluded' | 'deliveryExcluded' | 'ask' | 'own'>>;
const out = (row: DestRowId, by: DestOutcome['by'], from: DestOutcome['from'], o: Opts = {}): DestOutcome => {
  const chargesExcluded = o.chargesExcluded ?? (by === 'not_included' || by === 'ask');
  const deliveryExcluded = o.deliveryExcluded ?? false;
  const stopChargesExcluded = o.stopChargesExcluded ?? false;
  return { row, by, from, chargesExcluded, stopChargesExcluded, deliveryExcluded, ask: o.ask ?? null, own: o.own ?? null, complete: by === 'not_ours' || ((by === 'partner' || by === 'tariff') && !deliveryExcluded && !stopChargesExcluded) };
};

/**
 * The outcome of one case (the last quote of an option: the one that reaches, or should reach, the final destination). The Incoterm first; then the partner's lines; then its words about the charges
 * (only "included" settles them as priced by the partner); when it says nothing of them (rows R, Q) the person is asked; then our tariff (its line for the destination prices the destination charges, whatever the rate's end, and a tariff-priced component is never
 * "not included"); a rate that stops short adds the delivery from the stop, and the charges at the stop when the partner says they are not included.
 */
export function destinationOutcome(c: DestCase): DestOutcome {
  if (!c.ours) return out('N', 'not_ours', null);
  const tariff = c.tariff === 'priced';
  const short = c.reach === 'stops_short';
  // on a rate that stops short, the partner's lines / "included" / differing words are about the charges at the STOP; the destination's own charges: our tariff, else stated (P2, I2, C2)
  const own = short ? { own: tariff ? 'tariff' as const : 'not_included' as const, chargesExcluded: !tariff, deliveryExcluded: true } : {};
  if (c.priced) return out(short ? 'P2' : 'P1', 'partner', c.priced === 'lines' ? 'quote' : 'covered', { ...own, ask: c.reach === 'not_stated' ? 'coverage' : null });
  if (c.words === 'included') return out(short ? 'I2' : 'I1', 'partner', 'included', { ...own, ask: c.reach === 'not_stated' ? 'coverage' : null });
  // a person answered "included" (R, Q, E1) and then No to the coverage: the charges at the stop stay the partner's; the destination's own and the delivery as P2
  if (short && c.answer === 'included' && c.words === null) return out('I2', 'partner', 'included', own);
  if (c.words === 'both') return out(short ? 'C2' : 'C1', 'ask', null, { ask: 'words', ...own, stopChargesExcluded: short, chargesExcluded: short ? !tariff : true });
  if (short) {
    const said = c.words === 'not_included';
    return tariff ? out(said ? 'S3' : 'S1', 'tariff', null, { deliveryExcluded: true, stopChargesExcluded: said }) : out(said ? 'S4' : 'S2', 'not_included', null, { deliveryExcluded: true, stopChargesExcluded: said });
  }
  if (c.words === 'not_included') return tariff ? out('X1', 'tariff', null, c.reach === 'not_stated' ? { ask: 'coverage' } : {}) : out('X2', 'not_included', null, c.reach === 'not_stated' ? { ask: 'coverage' } : {});
  // nothing said about the charges (a door rate, a port end at the destination port, or nothing at all: port-to-port words do not settle the port's charges either way): never assumed either way. The PERSON is asked, by name; their answer
  // settles it: included -> the partner's price; not included -> our tariff where it has a line, else stated as not included.
  const row = (t: boolean): DestRowId => (c.reach === 'reaches' ? (t ? 'R1' : 'R2') : c.reach === 'stated' ? (t ? 'E1' : 'E2') : (t ? 'Q1' : 'Q2'));
  if (c.answer === 'included') return out(row(tariff), 'partner', 'included');
  if (c.answer === 'not_included') return tariff ? out(row(true), 'tariff', null) : out(row(false), 'not_included', null);
  return out(row(tariff), 'ask', null, { ask: 'charges', chargesExcluded: false });
}

// ───────────── the partner's words about destination charges ─────────────

/** Words that name the destination CHARGES (not the delivery, not duties): "destination charges", "DTHC", "THC at destination", "import local charges", "POD charges". */
const DEST_CHARGES = /\b(?:dest(?:ination)?\.?\s+(?:local\s+)?(?:charges?|chgs?|costs?|fees?|thc|handling)|d\.?\s?thc|thd|(?:thc|terminal\s+handling)(?:\s+charges?)?\s+(?:at|in)\s+(?:the\s+)?(?:destination|pod|discharge)|import\s+(?:local\s+)?(?:charges?|costs?)|pod\s+(?:charges?|costs?|thc)|charges?\s+at\s+(?:the\s+)?(?:destination|pod))\b|رسوم\s+(?:ال)?وجهة|رسوم\s+(?:ال)?تفريغ|رسوم\s+ميناء\s+(?:ال)?وصول/i;
/** The partner says they are NOT in the price: not included, excluded, extra, for the consignee's account, payable at destination. */
const NOT_IN = /\b(?:not\s+incl\w*|excl\w*|exclusive\s+of|extra|additional|on\s+top|payable\s+(?:by|at)\s+(?:the\s+)?(?:consignee|receiver|buyer|importer|destination)|(?:for|on)\s+(?:the\s+)?(?:consignee|receiver|buyer|importer)['’]?s?\s+(?:a\/c|account))\b|غير\s+شامل|غير\s+مشمول|لا\s+يشمل|على\s+حساب\s+المستلم/i;
/** The partner says they ARE in the price: included, inclusive, covered, "all in incl.". Checked only after NOT_IN (so "not included" never counts as included). */
const IN = /\b(?:incl(?:uded|uding|usive|\.)?|inclusive\s+of|covered|all[\s-]?in)\b|شامل|مشمول/i;

/** A clause: the partner's words split at a full stop, a semicolon, a comma or a line, so "DTHC included, duties not included" says two things. */
const clauses = (s: string): string[] => s.split(/[.;,\n،؛]+/).map((x) => x.trim()).filter(Boolean);

/**
 * What the partner's OWN sentences say about the destination charges: each clause that names them is read as "not included" (its words say so) or "included". Both found: 'both' (contradictory, asked
 * of the person). Nothing found: null. Only the partner's sentences are read (the coverage phrase, the sentences the values were read from, and the charge reader's notes of what is not included);
 * nothing is inferred from the mode, the Incoterm or the price.
 */
export function destinationWordsOf(sentences: Array<string | null | undefined>): DestWords {
  let yes = false, no = false;
  for (const s of sentences) {
    if (!s || !s.trim()) continue;
    for (const c of clauses(s)) {
      if (!DEST_CHARGES.test(c)) continue;
      if (NOT_IN.test(c)) no = true;
      else if (IN.test(c)) yes = true;
    }
  }
  return yes && no ? 'both' : no ? 'not_included' : yes ? 'included' : null;
}
