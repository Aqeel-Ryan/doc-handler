import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { JsonTaskImage, OcrWord } from '@spot/kernel';
import { closeLocalOcr, OCR_ENGINE, OCR_PASSES, OCR_REPLAY_VERSION, ocrWordsWith } from './local-ocr.ts';
import { closePpocr, DET_LONG, ORT_VERSION, PPOCR_MODELS, ppocrWords } from './local-ocr-ppocr.ts';

/**
 * THE PRODUCT'S LOCAL READING since round 5.1 (decision 70): Tesseract's four passes (local-ocr.ts) and PP-OCRv5 (local-ocr-ppocr.ts) read every image; their words go to the gateway together,
 * PP-OCRv5's as the fifth pass (the least reliable rank: where readings of one place overlap, Tesseract's token is drawn first). Measured on the 34 page images (docs/records/LOCAL-READER-COMPARE.md):
 * more planted names found than either reader alone, and fewer figures missed (a figure the OCR misses is not protected from a widened box). Both run on our own server and send nothing outside.
 * Either reader failing throws: the image is not sent (fail closed).
 */
export const JOINED_PASS = OCR_PASSES.length;
export const LOCAL_OCR_ENGINE = `${OCR_ENGINE} + PP-OCRv5 mobile (ONNX, en+arabic)`;
export const JOINED_REPLAY_VERSION = `${OCR_REPLAY_VERSION} + PP-OCRv5 ${PPOCR_MODELS.det} at ${DET_LONG} px, ${PPOCR_MODELS.recs.join(' + ')}; onnxruntime-node ${ORT_VERSION}; pass ${JOINED_PASS}; line boxes half-unclipped in height; v2`;
const FIXTURES_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../fixtures');

/** OCR replay for the synthetic fixtures only, the same rules as local-ocr.ts (a folder under fixtures/, never in production), keyed on this engine's version and the bytes. */
function replayFile(image: JsonTaskImage): string | null {
  const dir = process.env.SPOT_OCR_REPLAY_DIR?.trim();
  if (!dir) return null;
  if (process.env.NODE_ENV === 'production') throw new Error('SPOT_OCR_REPLAY_DIR is for the synthetic fixtures only, never in production');
  const rel = path.relative(FIXTURES_DIR, path.resolve(dir));
  if (rel.startsWith('..') || path.isAbsolute(rel)) throw new Error('SPOT_OCR_REPLAY_DIR must be a folder under fixtures/');
  return path.join(dir, `${createHash('sha256').update(JOINED_REPLAY_VERSION).update('\u0000').update(image.data).digest('hex').slice(0, 40)}.json`);
}

/** The words of both readers, each line numbered on its own (PP-OCRv5's lines after Tesseract's), boxes in the image's own pixels. Throws when either cannot run. */
export async function localOcrWords(image: JsonTaskImage): Promise<OcrWord[]> {
  const file = replayFile(image);
  if (file && fs.existsSync(file)) return (JSON.parse(fs.readFileSync(file, 'utf8')) as { words: OcrWord[] }).words;
  const t = await ocrWordsWith(image, OCR_PASSES);
  const p = await ppocrWords(image);
  const first = t.reduce((m, w) => Math.max(m, w.line + 1), 0);
  const words = [...t, ...p.map((w) => ({ ...w, line: w.line + first, pass: JOINED_PASS }))];
  if (file) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, `${JSON.stringify({ engine: JOINED_REPLAY_VERSION, words })}\n`); }
  return words;
}

/** Ends both readers (tests and scripts). */
export async function closeLocalReaders(): Promise<void> { await Promise.all([closeLocalOcr(), closePpocr()]); }
