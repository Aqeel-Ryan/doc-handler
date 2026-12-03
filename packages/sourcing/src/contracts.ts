// The contracts between the parts of Round 3, written first so the quote reader, the storage package and the services can be built side by side.
import type { JsonReader } from '@spot/kernel';

export type Mode = 'FCL' | 'LCL' | 'AIR' | 'FTL' | 'LTL';

/** What a partner's rate is quoted per. Per-kg and per-truck and per-pallet are new for air and road. */
export type QuoteUnit = 'per_container' | 'per_cbm' | 'per_kg' | 'per_truck' | 'per_pallet' | 'lump_sum';

/** One charge line the partner listed (a port of the old quote-charges reader). */
export interface QuoteCharge { section: 'freight' | 'origin' | 'destination' | 'other'; label: string; currency: string; amount: number; basis: string; said?: string; qty?: number | null; stated_total?: number | null; total?: number | null; all_in?: boolean; part?: boolean }

/** Where the partner's rate stops, from the partner's own words only. null fields = not stated. Never inferred. */
export interface Coverage {
  from: 'port' | 'airport' | 'door' | null; to: 'port' | 'airport' | 'door' | null; covers_to: string | null; text: string | null;
  /** True ONLY when the partner's own limiting words say the rate stops before the destination ("up to Jebel Ali only", "excl. inland", "port to port only", "CY only"). Absent = not said. */
  limited?: boolean;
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
}
export interface PartnerDecline { kind: 'declined'; reason: string | null; read_by: string }
export interface PartnerOptions {
  kind: 'options'; options: Array<{ currency: string; unit_amount: number; unit: QuoteUnit; unit_said?: string; label: string }>; read_by: string; why?: string;
  /** 'ambiguous_figure': ONE price written as d.ddd ("USD 3.700 per container"), which is 3.7 or 3,700: both are offered, neither is taken, a person picks. */
  reason?: 'ambiguous_figure';
}
export type PartnerReplyRead = PartnerQuoteRead | PartnerDecline | PartnerOptions | null;

export interface QuoteReaderContext {
  reader: JsonReader | null;
  today: Date;
  /** The lane the request was for: decides what a "per unit" price is multiplied by and which words mean what. */
  lane: { mode: Mode; equipment: Record<string, unknown> };
  incoterm: string | null;
}
export interface ReplyMail { subject: string; body: string; /** Text read from the partner's attachments, when there is any. */ attachments?: string }
export interface ReadPartnerReplyResult { read: PartnerReplyRead; usedModel: boolean; modelFailed: boolean; notes: string[] }
/** The one function the services call. Never throws for a bad answer from the model; a failed model call leaves the rules' reading standing. */
export type ReadPartnerReply = (mail: ReplyMail, ctx: QuoteReaderContext) => Promise<ReadPartnerReplyResult>;

/** The total for THIS shipment from a unit price (null when the lane does not hold what the unit needs, e.g. per_kg with no weight). */
export type TotalFor = (unit: QuoteUnit, unitAmount: number, lane: { mode: Mode; equipment: Record<string, unknown> }, cargo: { weightKg: number | null; volumeCbm: number | null }) => number | null;

// ── storage, as the services see it ──
export interface ObjectStorePort {
  put(key: string, bytes: Uint8Array, contentType: string): Promise<{ versionId: string | null }>;
  get(key: string): Promise<Uint8Array>;
}
export interface ScannerPort { readonly id: string; scan(bytes: Uint8Array): Promise<{ clean: boolean; result: 'clean' | 'skipped_dev'; signature?: string }> }
