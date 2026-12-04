/** Synthetic image cases for the image reader. Every name, company, number and address is invented; the images are made by tools/scripts/make-image-cases.ts. */
export const TODAY_ISO = '2026-12-01';

export type ImageKind = 'partner_rate' | 'customer_rfq' | 'unreadable' | 'not_a_quote';
export type ImageOutcome = 'quote' | 'options' | 'declined' | 'unreadable';
export type ImageUnit = 'per_container' | 'per_cbm' | 'per_kg' | 'per_truck' | 'per_pallet' | 'lump_sum';

export interface AirBreak { from_kg: number; to_kg: number | null; rate: number }

/** What a customer's enquiry says (customer_rfq). A field the image does not state is null. */
export interface RfqTruth {
  mode: 'FCL' | 'LCL' | 'AIR' | null;
  origin: string | null; destination: string | null;
  equipment: { type: string; count: number } | null;
  goods: string | null; weight_kg: number | null; incoterm: string | null; ready_date: string | null;
  consignee: string | null; shipper: string | null; notify: string | null;
}

/** What a careful person reads in the image. Only the keys that apply to the kind and outcome are set. */
export interface ImageTruth {
  kind: ImageKind;
  outcome?: ImageOutcome;
  /** For a sheet with several lines: the ONE line the truth is about, in words. */
  target?: string;
  currency?: string; unit?: ImageUnit; unit_amount?: number;
  transit_days?: number | null; valid_until?: string | null;
  /** 'direct' only when the image says so in words; 'via_hub' when it names a transshipment port. */
  routing?: 'direct' | 'via_hub' | null; via_port?: string | null;
  coverage?: { from: 'port' | 'airport' | 'door' | null; to: 'port' | 'airport' | 'door' | null; covers_to: string | null } | null;
  /** The reader is expected to carry a warning (subject to space, schedule may change). */
  warnings?: boolean;
  /** A word that must be kept somewhere in the reading: "PSS", "FSC". */
  mentions?: string;
  /** What the unit price comes to for this lane's cargo (air: chargeable kg x rate). */
  total?: number | null;
  /** Air: the whole break list of the target row. */
  air_breaks?: AirBreak[];
  rfq?: RfqTruth;
  /** Why the right answer is what it is (for unreadable / not_a_quote / ambiguity). */
  why?: string;
}

export interface ImageLane {
  mode: 'FCL' | 'LCL' | 'AIR';
  origin: string; destination: string;
  equipment: Record<string, unknown>;
  incoterm: string | null;
  cargo: { weightKg: number | null; volumeCbm: number | null };
  /** The date the reader is told it is. */
  today: string;
}

export interface ImageCase {
  id: string;
  group: string;
  /** Paths relative to fixtures/image-cases/. */
  files: string[];
  mimeTypes: string[];
  truth: ImageTruth;
  lane: ImageLane;
  notes: string;
}
