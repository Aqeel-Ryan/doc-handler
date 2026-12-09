// The local readers tools/scripts/local-reader-compare.ts compares (round 5.1, decision 70). Each runs on our own server; a reader whose runtime is not installed says why and is skipped.
import type { JsonTaskImage, OcrWord } from '../../../packages/kernel/src/index.ts';
import { ppocrReader } from './ppocr-onnx.ts';

export interface CompareReader {
  id: string;
  label: string;
  /** null when it can run here; otherwise why not (a missing runtime or model file). */
  available(): Promise<string | null>;
  /** The words of the page with their boxes in the page's own pixels (the LocalImageStep's OcrWord). */
  read(image: JsonTaskImage): Promise<OcrWord[]>;
  close?(): Promise<void>;
}

/** The current reader: Tesseract 5 through tesseract.js, eng+ara tessdata_best, the four passes of round 4.1 (OCR_PASSES), read live (never from the replay folder). */
const tesseract: CompareReader = {
  id: 'tesseract-v3',
  label: 'Tesseract 5 (tesseract.js 6, eng+ara best, 4 passes)',
  available: async () => null,
  read: async (image) => { const { ocrWordsWith, OCR_PASSES } = await import('../../../packages/vision/src/index.ts'); return ocrWordsWith(image, OCR_PASSES); },
  close: async () => { const { closeLocalOcr } = await import('../../../packages/vision/src/index.ts'); await closeLocalOcr(); },
};

/** PaddleOCR PP-OCRv5 through ONNX Runtime (candidates; skipped until onnxruntime-node is installed and PPOCR_DIR names the model folder). */
const PPOCR: CompareReader[] = [
  ppocrReader({ id: 'ppocr5-mobile-en', label: 'PP-OCRv5 mobile det + en rec (ONNX)', det: 'PP-OCRv5_mobile_det_onnx', recs: ['en_PP-OCRv5_mobile_rec_onnx'], detLong: 4000 }),
  ppocrReader({ id: 'ppocr5-mobile-enar', label: 'PP-OCRv5 mobile det + en and arabic rec (ONNX)', det: 'PP-OCRv5_mobile_det_onnx', recs: ['en_PP-OCRv5_mobile_rec_onnx', 'arabic_PP-OCRv5_mobile_rec_onnx'], detLong: 4000 }),
  ppocrReader({ id: 'ppocr5-server-enar', label: 'PP-OCRv5 server det + en and arabic rec (ONNX)', det: 'PP-OCRv5_server_det_onnx', recs: ['en_PP-OCRv5_mobile_rec_onnx', 'arabic_PP-OCRv5_mobile_rec_onnx'], detLong: 4000 }),
  ppocrReader({ id: 'ppocr5-mobile-enar-2400', label: 'PP-OCRv5 mobile det at 2400 px + en and arabic rec (ONNX)', det: 'PP-OCRv5_mobile_det_onnx', recs: ['en_PP-OCRv5_mobile_rec_onnx', 'arabic_PP-OCRv5_mobile_rec_onnx'], detLong: 2400, upscale: true }),
  ppocrReader({ id: 'ppocr5-server-enar-2400', label: 'PP-OCRv5 server det at 2400 px + en and arabic rec (ONNX)', det: 'PP-OCRv5_server_det_onnx', recs: ['en_PP-OCRv5_mobile_rec_onnx', 'arabic_PP-OCRv5_mobile_rec_onnx'], detLong: 2400, upscale: true }),
];

/** Both together: Tesseract's four passes and one PP-OCRv5 reading as a fifth pass (the product joins the words of every pass, so a name either reader sees is hidden). */
function joined(id: string, label: string, pp: CompareReader): CompareReader {
  return {
    id, label,
    available: () => pp.available(),
    async read(image) { const t = await tesseract.read(image); const n = Math.max(-1, ...t.map((w) => w.pass ?? 0)) + 1; const l = Math.max(-1, ...t.map((w) => w.line)) + 1; return [...t, ...(await pp.read(image)).map((w) => ({ ...w, pass: n, line: w.line + l }))]; },
    async close() { await tesseract.close?.(); await pp.close?.(); },
  };
}

/** The product's reader since round 5.1 (packages/vision/src/local-ocr-joined.ts: Tesseract's four passes and PP-OCRv5 mobile at 2400 px), read live. */
const product: CompareReader = {
  id: 'product',
  label: 'Product step 5.1: Tesseract 4 passes + PP-OCRv5 mobile 2400 (packages/vision)',
  available: async () => null,
  read: async (image) => { const v = await import('../../../packages/vision/src/index.ts'); const was = process.env.SPOT_OCR_REPLAY_DIR; delete process.env.SPOT_OCR_REPLAY_DIR; try { return await v.localOcrWords(image); } finally { if (was !== undefined) process.env.SPOT_OCR_REPLAY_DIR = was; } },
  close: async () => { const v = await import('../../../packages/vision/src/index.ts'); await v.closeLocalReaders(); },
};

export const READERS: CompareReader[] = [tesseract, product, ...PPOCR, joined('tesseract+ppocr5-mobile-2400', 'Tesseract 4 passes + PP-OCRv5 mobile det at 2400 px, en and arabic rec', PPOCR[3]!), joined('tesseract+ppocr5-server-2400', 'Tesseract 4 passes + PP-OCRv5 server det at 2400 px, en and arabic rec', PPOCR[4]!)];
