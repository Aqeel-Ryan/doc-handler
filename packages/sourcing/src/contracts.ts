// The contracts between the parts of Round 3, written first so the quote reader, the storage package and the services can be built side by side.
import type { Tx } from '@spot/db';
import type { JsonReader } from '@spot/kernel';

export type Mode = 'FCL' | 'LCL' | 'AIR' | 'FTL' | 'LTL';

/** What a partner's rate is quoted per. Per-kg and per-truck and per-pallet are new for air and road. */
export type QuoteUnit = 'per_container' | 'per_cbm' | 'per_kg' | 'per_truck' | 'per_pallet' | 'lump_sum';

/** One charge line the partner listed (a port of the old quote-charges reader). */
export interface QuoteCharge { section: 'freight' | 'origin' | 'destination' | 'other'; label: string; /** The charge-type code the RULES gave the label (ref_charge_type); absent when the label is not recognised. */ charge_type?: string; currency: string; amount: number; basis: string; said?: string; /** The sentence of the mail this line was read from. */ evidence?: string; qty?: number | null; stated_total?: number | null; total?: number | null; all_in?: boolean; part?: boolean }

/** Where the partner's rate stops, from the partner's own words only. null fields = not stated. Never inferred. */
export interface Coverage {
  from: 'port' | 'airport' | 'door' | null; to: 'port' | 'airport' | 'door' | null; covers_to: string | null; text: string | null;
  /** True ONLY when the partner's own limiting words say the rate stops before the destination ("up to Jebel Ali only", "excl. inland", "port to port only", "CY only"). Absent = not said. */
  limited?: boolean;
  /** 'limit_words' = `covers_to` was supplied by proposal C (withLimitPlace) from the partner's limiting words, not read as the place the rate is delivered to. Such a place is never the lane's own
   *  end (stopsShort's limitsAtOwnEnd ignores it): C can only make a rate read as stopping short, never as reaching (round 4.0 W3 review). Stored with the coverage (partner_quote.coverage,
   *  quote_option.coverage, both jsonb). Absent = the place came from the reading itself or from a person. */
  covers_to_from?: 'limit_words';
}

export interface PartnerQuoteRead {
  kind: 'quote';
  currency: string; unit_amount: number; unit: QuoteUnit; unit_said?: string | null;
  transit_days: number | null; etd: string | null; valid_until: string | null; carrier: string | null; notes: string | null;
  routing: 'direct' | 'via_hub' | null; via_port: string | null;
  coverage: Coverage | null;
  charges: QuoteCharge[]; charge_notes: string[]; warnings: string[];
  confidence: 'certain' | 'likely' | 'unsure';
  read_by: 'rules' | 'model' | 'rules+model';
  /**
   * The sentence of the mail each value came from (verbatim; checked to be in the mail). Keys: price, currency, unit, total, transit, etd, validity, carrier, routing, via, coverage, warnings, working.
   * Key currency_assumed (decision 64): not a sentence but the word the currency was ASSUMED from ('$' or 'dirham'); shown beside the price as "read from $".
   * A value with no key had no sentence (not stated, or the rules could not say which one).
   */
  evidence: Record<string, string>;
  /** A total the reader worked out by arithmetic (an air weight-break pick on the chargeable weight, a minimum charge applied): used instead of totalFor. */
  worked_total?: number | null;
  /** True when the figures were read from a page image (no text to check them against): never the suggestion, cannot be chosen until a person confirms them. */
  readFromImage?: boolean;
}
export interface PartnerDecline { kind: 'declined'; reason: string | null; read_by: string; readFromImage?: boolean }
export interface PartnerOptions {
  kind: 'options'; options: Array<{ /** '' when the partner states no currency: the person must set it before the option becomes a quote. */ currency: string; unit_amount: number; unit: QuoteUnit; unit_said?: string; label: string; /** The sentence this reading came from. */ evidence?: string; /** Decision 64: '$' or 'dirham' when the currency was assumed from that word. */ currency_assumed?: string }>; read_by: string; why?: string;
  /**
   * 'ambiguous_figure': ONE price written as d.ddd ("USD 3.700 per container"), which is 3.7 or 3,700: both are offered, neither is taken, a person picks.
   * 'disagree': the model and the rules read different prices: both are shown, neither is taken.
   * 'needs_chargeable_weight': an air reply lists weight breaks and the RFQ holds no weight or volume: the breaks are listed, a person picks the one that applies.
   * 'needs_currency': figures were read but no currency is stated for them: they are offered with a blank currency, a person picks one and sets the currency (never a default).
   * 'needs_person': a figure with no stated unit, or breaks that could not be checked: nothing is taken, the figure is shown in `why`.
   */
  reason?: 'ambiguous_figure' | 'disagree' | 'needs_chargeable_weight' | 'needs_currency' | 'needs_person';
  /** Evidence of the reading as a whole (the sentence behind the figure shown in `why`). */
  evidence?: Record<string, string>;
  readFromImage?: boolean;
}
export type PartnerReplyRead = PartnerQuoteRead | PartnerDecline | PartnerOptions | null;

/** A place of the asked lane, as a rate sheet's row is compared with it. */
export interface QuotePlace { locode: string | null; /** The names it goes by on the request (as written, and the reference name). */ names: string[] }

export interface QuoteReaderContext {
  reader: JsonReader | null;
  today: Date;
  /** The lane the request was for: decides what a "per unit" price is multiplied by and which words mean what. */
  lane: { mode: Mode; equipment: Record<string, unknown> };
  incoterm: string | null;
  /** What the RFQ holds about the cargo (for a weight-break pick on the chargeable weight). Absent = unknown. */
  cargo?: { weightKg: number | null; volumeCbm: number | null };
  /** The company's volumetric divisor (cm3 per kg) for air freight; 6000 when absent. */
  volumetricDivisor?: number;
  /** The lane's origin and destination, for picking the lane's row of a sheet that prices several (images). Absent (or no single lane) = no row is picked. */
  places?: { origin: QuotePlace; destination: QuotePlace; /** The UN/LOCODE a written place resolves to, or null. */ codeOf?: (written: string) => string | null };
}
export interface ReplyMail { subject: string; body: string; /** Text read from the partner's attachments, when there is any. */ attachments?: string }
export interface ReadPartnerReplyResult { read: PartnerReplyRead; usedModel: boolean; modelFailed: boolean; notes: string[] }
/** The one function the services call. Never throws for a bad answer from the model; a failed model call leaves the rules' reading standing. */
export type ReadPartnerReply = (mail: ReplyMail, ctx: QuoteReaderContext) => Promise<ReadPartnerReplyResult>;

/** The total for THIS shipment from a unit price (null when the lane does not hold what the unit needs, e.g. per_kg with no weight). */
/** `said`: the partner's own words for the basis ("W/M"), when read: a per-cbm price the partner calls W/M is charged W/M on any mode (@spot/kernel isWm). */
export type TotalFor = (unit: QuoteUnit, unitAmount: number, lane: { mode: Mode; equipment: Record<string, unknown> }, cargo: { weightKg: number | null; volumeCbm: number | null }, said?: string | null) => number | null;

// ── storage, as the services see it ──
export interface ObjectStorePort {
  put(key: string, bytes: Uint8Array, contentType: string): Promise<{ versionId: string | null }>;
  get(key: string): Promise<Uint8Array>;
}
export interface ScannerPort { readonly id: string; scan(bytes: Uint8Array): Promise<{ clean: boolean; result: 'clean' | 'skipped_dev'; signature?: string }> }

// ── page images (scanned PDFs, photos, screenshots): read by @spot/vision, injected into the reply service ──
/** One attached file as the image reader sees it, and what became of it: 'read' (sent to the model), 'not_read' (with the reason), 'text' (has a text layer: the text reading handles it). */
export interface ImageFileResult { id: string | null; filename: string; status: 'read' | 'not_read' | 'text'; reason: string | null }
export interface ImageReadFile { id: string; filename: string; mime: string; bytes: Uint8Array }
/** The image reading of one mail: a reading (kind 'read', marked readFromImage), or why there is none (the reply says so and offers hand entry). */
export type ImageReadResult =
  | { kind: 'read'; read: Exclude<PartnerReplyRead, null>; files: ImageFileResult[]; notes: string[] }
  | { kind: 'unreadable'; reason: string; files: ImageFileResult[]; notes: string[] }
  | { kind: 'capped'; message: string; files: ImageFileResult[]; notes: string[] }
  | { kind: 'none'; files: ImageFileResult[]; notes: string[] };
export type ReadImages = (tx: Tx, files: ImageReadFile[], ctx: QuoteReaderContext, o: { now: Date }) => Promise<ImageReadResult>;
