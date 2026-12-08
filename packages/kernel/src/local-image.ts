import type { JsonTaskImage } from './json-reader.ts';

/**
 * THE LOCAL READING STEP for images (decision 70, round 4.1). Before an image goes to the model, a local OCR step on our own server finds the words and where they are; the name shield's own
 * finders run on that text, and every box of a name, address or phone found is blacked out. Only then may the image be sent. The step itself (Tesseract, in-process) lives in @spot/vision; the
 * gateway in @spot/llm runs it with the company's dictionary. This file is the meeting point: the interface and the one installed step (no step installed: every image is refused, fail closed).
 */
export interface OcrWord {
  text: string;
  /** The word's box in the image's own pixels. */
  x0: number; y0: number; x1: number; y1: number;
  /** Words of one line share this number (in reading order); a new number starts a new line. */
  line: number;
  /** Round 4.1: which OCR pass read it (0 = the most reliable, the order of the passes). */
  pass?: number;
}
export interface PixelBox { x0: number; y0: number; x1: number; y1: number }
/**
 * A box to black out and the placeholder to write inside it (round 4.1, the owner's option 1: "Write the placeholder inside each black box, using the same typed placeholders as for text").
 * `avoid`: the boxes of words that stay readable, which a widened box must not cover; `protect` among them: amounts and ids, never covered in any case.
 */
/** `label` '' (round 4.1, Fix B): a word of a reading that was not kept, where it overlaps no kept box: blacked out with no placeholder. */
export interface LabeledBox extends PixelBox { label: string }
export interface AvoidBox extends PixelBox { protect: boolean }
/** How each label was fitted (counts, for the record): inside the box; inside after widening over blank paper; on two lines; widened over a neighbouring word that is not an amount or id; smaller than the minimum. */
export type LabelFit = 'inside' | 'widened' | 'two_lines' | 'over_neighbour' | /** W3 review: no room without crossing an amount, id, date or another box: the token is written smaller than the minimum */ 'small' | /** W3 review 3: even smaller than 6 px would be needed: blacked out with no token */ 'no_label';

export interface LocalImageStep {
  /** The engine, for the record (never sent anywhere): "tesseract.js 6, eng+ara (tessdata_best)". */
  readonly engine: string;
  /** The words of the image with their boxes. Throws when the image cannot be read locally: the caller then refuses to send it. */
  ocr(image: JsonTaskImage): Promise<OcrWord[]>;
  /** The same image with each box filled black and its placeholder written in it (white, plain sans). Throws on any failure. */
  blackOut(image: JsonTaskImage, boxes: readonly LabeledBox[], avoid?: readonly AvoidBox[]): Promise<JsonTaskImage & { fits?: Partial<Record<LabelFit, number>> }>;
}

/**
 * The owner's ruling (round 4.1): "A name restored from the local reader's own spelling, because it is not in the records, is shown as read from an image and needs the person's confirmation, like
 * every other image reading." The gateway notes, on the restored answer object, the names it restored from the OCR's own spelling (no record); the image readers mark the fields holding one
 * (`spelling: 'image_ocr'`). Memory only, tied to the answer object.
 */
const ocrSpelled = new WeakMap<object, ReadonlySet<string>>();
export const noteOcrSpelled = (answer: unknown, names: ReadonlySet<string>): void => { if (names.size && answer && typeof answer === 'object') ocrSpelled.set(answer, names); };
export const ocrSpelledIn = (answer: unknown): ReadonlySet<string> => (answer && typeof answer === 'object' ? ocrSpelled.get(answer) : undefined) ?? new Set();

let installed: LocalImageStep | null = null;
/** Installed once per process by @spot/vision (importing it installs Tesseract). A test may install its own. */
export const installLocalImageStep = (s: LocalImageStep | null): void => { installed = s; };
export const localImageStep = (): LocalImageStep | null => installed;
