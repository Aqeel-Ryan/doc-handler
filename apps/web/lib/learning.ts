/** What the API says about learning (docs/plans/LEARNING.md; decision 46). The server decides everything here; the web only draws it. */
export type SuggestionKind = 'place' | 'customer_name' | 'customer_pick' | 'image_words';
export interface SuggestionItem {
  kind: SuggestionKind; target: string; field: string; written: string; value: unknown; display: string; recommended: boolean; from: number;
  /** The learned entry: "Stop recommending this" revokes it. */
  entryId: string;
  lane?: number; side?: 'origin' | 'dest';
}
export interface RfqSuggestions { paused: boolean; items: SuggestionItem[]; recommended: number }

export interface LearnEntry {
  id: string; kind: string; field: string; scope: string; mode: string; shown: string | null; hash: string; valueLabel: string; value: unknown;
  state: 'learning' | 'recommended' | 'trusted' | 'revoked';
  agreements: number; accepted: number; corrections: number; streak: number; measured: number; threshold: number | null; lastUsedAt: string | null; createdAt: string; private: boolean;
}
export interface LearnEntries { entries: LearnEntry[]; paused: boolean }
export interface LearnSettings { paused: boolean; kinds: Array<{ kind: string; wired: boolean; threshold: number | null; trusted: boolean; switchable: boolean; entries: number }> }

/** The value of an entry in plain words (a LOCODE, a name, a customer's name needs the API: an id is shown short). */
export function valueText(v: unknown): string {
  if (v == null) return '';
  if (typeof v === 'string' || typeof v === 'number') return String(v);
  if (typeof v === 'object' && v && 'customerId' in v) return `customer ${String((v as { customerId: string }).customerId).slice(0, 8)}`;
  return JSON.stringify(v).slice(0, 80);
}
