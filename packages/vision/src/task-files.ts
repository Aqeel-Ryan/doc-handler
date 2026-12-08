import { assertNoPlaceholderIn, ocrSpelledIn, type JsonTaskImage } from '@spot/kernel';
import type { PreparedFile } from './prepare.ts';
import './local-step.ts';   // every reader that builds a vision call has the local reading step installed

/**
 * What the two image readers put in the vision call (round 4.1, decision 70): the images (a photo, or the rendered image-only pages of a PDF, in order) and, for a PDF that has text pages too, those
 * pages' text in the call's text (the gateway shields it like any text). No PDF is sent as a document any more.
 */
export const taskImages = (files: readonly PreparedFile[]): JsonTaskImage[] => files.flatMap((f) => f.images ?? (f.image ? [f.image] : []));

const nameOf = (n: string) => Array.from(n).map((c) => (c.charCodeAt(0) < 32 ? ' ' : c)).join('').slice(0, 80);
/** The text pages of the PDFs, labelled by file and page ('' when there are none, so a call with only images keeps its text exactly). */
export const pageTextBlock = (files: readonly PreparedFile[]): string => {
  const parts = files.flatMap((f, i) => (f.pageText ?? []).map((p) => `\n--- File ${i + 1} (${nameOf(f.filename)}), page ${p.page}, its text layer ---\n${p.text}`));
  return parts.length ? `\nSome PDF pages have a text layer; their text is given here instead of an image:${parts.join('')}` : '';
};

/**
 * THE DOOR OF AN IMAGE READING (round 4.1, decision 28 applied to images): the model may copy a placeholder from a black box (CUSTOMER_1 ...); the gateway restores every one it issued. Any
 * placeholder-shaped word still in the answer (in any string: a party, a field, a sentence, a note) means the reading is not used: nothing of it is stored or shown. The readers call this on the
 * restored answer before anything else is done with it. The call's own text holds none (the gateway refuses a text that does).
 */
export const PLACEHOLDER_LEFT = 'a name placeholder was left in the image reading, so it was not used';
export function placeholderLeftIn(answer: unknown): boolean {
  try { assertNoPlaceholderIn('an image reading', answer); return false; } catch { return true; }
}

/**
 * The owner's ruling (round 4.1): "A name restored from the local reader's own spelling, because it is not in the records, is shown as read from an image and needs the person's confirmation, like
 * every other image reading." A field or party whose value holds a name the gateway restored from the OCR's spelling gets `spelling: 'image_ocr'`. On the RFQ it is stored, as every field of an image
 * reading is, as read from an image (`by: 'image'`), in the "Still need you" group (a name is never proved), and only the person's tick confirms it.
 */
export type OcrSpelling = { spelling?: 'image_ocr' };
export function markOcrSpelled<T extends { value?: unknown; name?: unknown }>(items: T[], answer: unknown, key: 'value' | 'name'): Array<T & OcrSpelling> {
  const names = [...ocrSpelledIn(answer)];
  return items.map((it) => { const v = it[key]; return typeof v === 'string' && names.some((n) => v.includes(n)) ? { ...it, spelling: 'image_ocr' as const } : it; });
}

/** The evidence key that names the fields of a partner's image price holding a name restored from the OCR's own spelling (round 4.1, the owner's ruling): "carrier", "notes" or both. */
export const OCR_SPELLED_KEY = 'ocr_spelled';
/** Which of these fields of a reading hold a name restored from the OCR's own spelling. */
export function ocrSpelledFields(obj: Record<string, unknown>, keys: readonly string[], answer: unknown): string[] {
  const names = [...ocrSpelledIn(answer)];
  return keys.filter((k) => { const v = obj[k]; return typeof v === 'string' && names.some((n) => v.includes(n)); });
}
