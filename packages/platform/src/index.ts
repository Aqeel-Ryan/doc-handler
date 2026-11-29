/**
 * Shared infrastructure: concrete adapters behind the ports in @marsa/kernel (storage, queue, LLM,
 * OCR, malware scanning, reference data). Imports kernel and db only, never a module.
 */
export { MemoryObjectStore, ObjectMissing, S3ObjectStore } from './storage/s3.ts';
export { GcsObjectStore, objectStoreFromEnv, openDataBucket } from './storage/gcs.ts';
export { anchorStoreFromEnv, FileAnchorStore, GcsAnchorStore, type AnchorBucket } from './storage/anchors.ts';
export { BullJobQueue, QUEUE_NAMES, redisConnection, obliterateQueues } from './queue/bull-queue.ts';
export { ClaudeLlmProvider, PROMPT_VERSION, CLASSIFY_PROMPT_VERSION, type ClaudeOptions } from './llm/claude.ts';
export { ClaudeVisionReader, VISION_PROMPT_VERSION, type ClaudeVisionOptions } from './llm/claude-vision.ts';
export { CassetteLlmProvider, CassetteMissing, CassetteVisionReader, type LlmMode } from './llm/cassette.ts';
export { visionImages } from './llm/vision-images.ts';
export { FieldValueZ, OTHER_DETAILS_GUIDE, OTHER_DETAILS_JSON, OtherDetailsZ, extractionJsonSchema, extractionValidator, fieldGuide } from './llm/llm-schema.ts';
export { ImageOcr, OcrCassetteMissing, type OcrMode, type ImageOcrOptions } from './ocr/image-ocr.ts';
export { RoutingOcr } from './ocr/routing-ocr.ts';
export { PdfTextLayerOcr, renderLayoutForModel } from './ocr/pdf-text-layer.ts';
export { preprocessImage, estimateSkew, flattenIllumination, noiseLevel, NOISY_ABOVE, type PreprocessOptions, type PreprocessResult } from './ocr/image-preprocess.ts';
export { splitPages } from './ocr/page-split.ts';
export { rasterisePdf, HIRES_LONG_SIDE } from './ocr/pdf-raster.ts';
export { decodeQr, type QrFound } from './ocr/qr.ts';
export { renderForVision, type VisionRegion, type VisionRender } from './ocr/crop.ts';
export { cropRegion, cropBox, cropKey, storedCrops, CROP_MAX_BYTES, type CropOptions, type CropResult, type CropSource } from './ocr/crop.ts';
export { ClamAvScanner, NoopScanner, scannerFromEnv } from './malware.ts';
export { loadReferenceData } from './reference-db.ts';
export { installUsageSink } from './llm/usage-db.ts';
export { runBatch, BatchTimeout, type BatchItem, type BatchOutcome } from './llm/batch.ts';
export { callObserver, type CallObservation } from './llm/cassette.ts';
export { BATCH_DISCOUNT_DEFAULT, DEFAULT_PRICES, costOf, priceFor, recordUsage, type Price, fileSink, hasUsageSink, moduleOfTask, TASK_MODULE, runWithUsage, setUsageSink, tracked, usageFetch, UsageSinkMissing, type UsageEntry, type UsageSink } from './llm/usage.ts';
export { CassetteJsonReader, AIR_ROAD_CASSETTE_DIR, airRoadReaderFromEnv, ALEX_CASSETTE_DIR, alexReaderFromEnv, SORTER_CASSETTE_DIR, STATUS_CASSETTE_DIR, sorterReaderFromEnv, statusReaderFromEnv, type JsonReaderMode } from './llm/cassette-json.ts';
export { ClaudeJsonReader, jsonReaderFromEnv, quoteReaderFromEnv, type JsonReaderPort, type JsonTask } from './llm/claude-json.ts';
export { attachmentsToText, layoutToText, type AttachmentLike } from './ocr/attachment-text.ts';
export * from './data-sync.ts';
export { anthropicClient, hasCredentials, mapModelInUrl, modelMap, providerInfo, providerName, ProviderConfigError, vertexBaseURL, type LlmProviderName, type ProviderInfo } from './llm/vertex.ts';
export { DEFAULT_ROUTES, HAIKU, SONNET, RoutingConfigError, TASKS, TRIGGERS, allRoutes, escalationModel, primaryModel, routeFor, type Route, type Task, type Trigger } from './llm/routing.ts';
export { consoleObservability, noopObservability, obs, setObservability, withContext, currentContext, type Observability, type Context as ObsContext, type Fields as ObsFields, type Level as ObsLevel } from './observability.ts';
