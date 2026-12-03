import type { Mode } from '../../packages/sourcing/src/contracts.ts';

/** Synthetic partner replies for the model recording run. Every name, address and figure is invented; nothing here came from a partner. */
export const TODAY = new Date('2026-12-01T00:00:00Z');

export type PartnerOutcome = 'quote' | 'options' | 'declined' | 'nothing';
export type Unit = 'per_container' | 'per_cbm' | 'per_kg' | 'per_truck' | 'per_pallet' | 'lump_sum';

/** What a careful person reads in the reply. Only the keys that apply to the outcome are set. */
export interface PartnerTruth {
  outcome: PartnerOutcome;
  currency?: string; unit?: Unit; unit_amount?: number;
  routing?: 'direct' | 'via_hub' | null; via_port?: string | null;
  coverage?: { from: 'port' | 'airport' | 'door' | null; to: 'port' | 'airport' | 'door' | null; covers_to: string | null } | null;
  transit_days?: number | null; valid_until?: string | null;
  /** The reader is expected to carry a warning (the partner's own schedule warning, an expired validity). */
  warnings?: boolean;
  /** A word that must be kept somewhere in the reading (a warning, a charge, a charge note or the notes): "PSS". */
  mentions?: string;
  /** What the unit price comes to for THIS lane and cargo; null when the lane does not hold what the unit needs. */
  total?: number | null;
  /** How many priced options a person sees (outcome 'options'). */
  options?: number;
  /** Why a person sees options (a note for the record, not compared): e.g. a dotted figure "3.700" is 3.7 or 3,700. */
  note?: string;
  /** The partner's OWN limiting words say the rate stops before the destination ("up to Jebel Ali only", "excl. inland", "port to port only", "CY only", Arabic "فقط" / "غير شامل التوصيل"). */
  stopShort?: boolean;
  /** Where the whole flow with the model is expected to have found a value: key of the quote's evidence (price, routing, transit, validity, coverage...) to a part of the sentence it must hold. Checked only when the case's cassette exists. */
  evidence?: Record<string, string>;
}

export interface PartnerCase {
  id: string;
  group: string;
  /** The lane the request was for. */
  lane: { mode: Mode; equipment: Record<string, unknown> };
  incoterm: string | null;
  /** The cargo the total is worked out from (the lane's equipment holds the counts). */
  cargo: { weightKg: number | null; volumeCbm: number | null };
  reply: { subject: string; body: string; attachments?: string };
  truth: PartnerTruth;
}
