/**
 * The 10 image cases with PLANTED names (round 4.1, decision 70): synthetic partner quotes and customer requests in which the names of a customer, a partner and a colleague, their emails and
 * phones are written in five ways (typed text, letterhead, logo, stamp, handwriting). Written by the blind-set writer (docs/records/blind-brief/images-planted-10.md) into
 * docs/records/blind-drafts/, rendered by tools/scripts/make-planted-image-cases.ts into this folder. Every name, number and address is invented.
 * Used by tools/scripts/local-read-measure.ts: fields right, wrong and blank before and after the local black-out, and how many planted items survived it, by kind.
 */
import type { ImageCase } from '../image-cases/types.ts';

export type PlantedKind = 'typed' | 'letterhead' | 'logo' | 'stamp' | 'handwriting';
export type PlantedRole = 'customer' | 'partner' | 'colleague';
export type PlantedWhat = 'company' | 'person' | 'email' | 'phone';
export interface PlantedItem {
  /** Exactly as written on the page. */
  text: string;
  kind: PlantedKind;
  role: PlantedRole;
  what: PlantedWhat;
}
export interface PlantedCase extends ImageCase { planted: PlantedItem[] }
