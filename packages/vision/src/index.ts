export { VISION_LIMITS, VISION_READ_TASK, VISION_SECOND_TASK } from './limits.ts';
export { prepareImages, sniff } from './prepare.ts';
export type { VisionAttachment, FileRead, PreparedFile, Prepared } from './prepare.ts';
export { readPartnerQuoteFromImages, readPartnerQuoteFromImagesDetailed, makeReadImages, secondReadingOfQuote, transcriptionOf } from './read.ts';
export type { VisionContext, VisionResult, VisionReadResult, Unreadable, Capped } from './read.ts';
export { imageReadState, noteExtraImages, EXTRA_IMAGE_TASK, SECOND_EXTRA_IMAGE_TASK } from './cap.ts';
export type { CapState, ReadPass } from './cap.ts';
export { CAP_MESSAGE, capMessage, FROM_IMAGE_EVIDENCE } from './messages.ts';
export { VISION_QUOTE_SCHEMA, VISION_QUOTE_INSTRUCTIONS, VISION_QUOTE_SECOND_INSTRUCTIONS, VisionQuoteZ } from './model.ts';
export type { VisionQuote } from './model.ts';
export { readEnquiryFromImages, readEnquiryFromImagesDetailed, makeReadEnquiryImages, secondReadingOfEnquiry, groundImageRead, VISION_ENQUIRY_SCHEMA, VISION_ENQUIRY_INSTRUCTIONS, VISION_ENQUIRY_SECOND_INSTRUCTIONS, VisionEnquiryZ } from './enquiry.ts';
export type { EnquiryVisionContext, EnquiryVisionResult } from './enquiry.ts';
export { readAttachmentText } from './attachment-text.ts';
export { quoteArithmetic, quoteReadingsDiffer, enquiryReadingsDiffer, farFrom, median, earlierConfirmedRates, imageChecksOf, withImageChecks, fmt, FAR, QUOTE_COMPARED, ENQUIRY_COMPARED, TWO_READINGS_KEY } from './checks.ts';
export type { ImageChecks, QuoteArithmetic, ArithmeticLine, ChargeLike } from './checks.ts';
// round 4.1 (decision 70): the local reading step (importing @spot/vision installs it for the gateway)
export { TESSERACT_STEP, LOCAL_STEP, blackOutBoxes, ensureLocalImageStep } from './local-step.ts';
// round 5.1: the second local reader (PP-OCRv5, ONNX) and the two read together
export { localOcrWords, closeLocalReaders, LOCAL_OCR_ENGINE, JOINED_REPLAY_VERSION, JOINED_PASS } from './local-ocr-joined.ts';
export { ppocrWords, closePpocr, PPOCR_DIR, PPOCR_MODELS, DET_LONG } from './local-ocr-ppocr.ts';
export { ocrWords, ocrWordsWith, closeLocalOcr, skewOf, OCR_ENGINE, OCR_OPTIONS, OCR_PASSES, OCR_REPLAY_VERSION, TESSDATA_DIR } from './local-ocr.ts';
export type { OcrPass } from './local-ocr.ts';
export { splitPdf, renderPages } from './pdf-split.ts';
export type { PdfSplit } from './pdf-split.ts';
export { taskImages, pageTextBlock, placeholderLeftIn, PLACEHOLDER_LEFT, markOcrSpelled, ocrSpelledFields, OCR_SPELLED_KEY } from './task-files.ts';
export type { OcrSpelling } from './task-files.ts';
