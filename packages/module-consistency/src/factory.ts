import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPool, type Db } from '@marsa/db';
import type { LlmProvider, OcrProvider, ReferenceData, VisionReader } from '@marsa/kernel';
import type { Deps, Job, JobQueue } from './deps.ts';
import { CassetteLlmProvider, CassetteVisionReader, type LlmMode } from './infra/cassette.ts';
import { ClaudeLlmProvider } from './infra/claude.ts';
import { ClaudeVisionReader } from './infra/claude-vision.ts';
import { ImageOcr, type OcrMode } from './infra/image-ocr.ts';
import { RoutingOcr } from './infra/routing-ocr.ts';
import { scannerFromEnv } from './infra/malware.ts';
import { PdfTextLayerOcr } from './infra/pdf-text-layer.ts';
import { loadReferenceData } from './infra/reference-db.ts';
import { S3ObjectStore } from './infra/s3.ts';
import { loadRules } from './reconcile/rules-loader.ts';
import { processDocumentVersion } from './extract/run.ts';
import { reconcileShipment } from './reconcile/run.ts';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
export const RULES_DIR = path.join(repoRoot, 'rules');
export const CASSETTE_DIR = path.join(repoRoot, 'fixtures', 'llm-cassettes');
export const OCR_CASSETTE_DIR = path.join(repoRoot, 'fixtures', 'ocr-cassettes');

/** Sidecar endpoints by engine id (services/ocr/README.md); OCR_URL overrides. */
export const OCR_ENGINES: Record<string, string> = {
  tesseract: 'http://localhost:8701/ocr',
  'paddle-server': 'http://localhost:8702/ocr?model=server',
  'paddle-mobile': 'http://localhost:8704/ocr?model=mobile',
};

export function llmFromEnv(): LlmProvider {
  const mode = (process.env.LLM_MODE ?? 'cassette') as LlmMode;
  const inner = mode === 'cassette' ? null : new ClaudeLlmProvider({
    extractModel: process.env.LLM_EXTRACT_MODEL ?? 'claude-haiku-5-5',
    classifyModel: process.env.LLM_CLASSIFY_MODEL ?? 'claude-haiku-5-5',
  });
  return new CassetteLlmProvider(inner, CASSETTE_DIR, mode);
}

export function visionFromEnv(): VisionReader {
  const mode = (process.env.LLM_MODE ?? 'cassette') as LlmMode;
  const inner = mode === 'cassette' ? null : new ClaudeVisionReader({ model: process.env.LLM_VISION_MODEL ?? 'claude-haiku-5-5' });
  return new CassetteVisionReader(inner, CASSETTE_DIR, mode);
}

/**
 * Text layer for digital PDFs, plus image OCR for scans and photos. OCR_MODE=cassette (default)
 * replays fixtures/ocr-cassettes; live/record call the sidecar for OCR_ENGINE. OCR_ENGINE=none
 * turns image OCR off (scans go to manual review).
 */
export function ocrFromEnv(): OcrProvider {
  const engine = process.env.OCR_ENGINE ?? 'paddle-server';
  if (engine === 'none') return new RoutingOcr(new PdfTextLayerOcr(), null);
  const mode = (process.env.OCR_MODE ?? 'cassette') as OcrMode;
  const url = process.env.OCR_URL ?? OCR_ENGINES[engine] ?? null;
  return new RoutingOcr(new PdfTextLayerOcr(), new ImageOcr({ engine, url, mode, cassetteDir: OCR_CASSETTE_DIR }));
}

export async function createDeps(opts: { db?: Db; queue: JobQueue; llm?: LlmProvider; vision?: VisionReader | null; ocr?: OcrProvider; ref?: ReferenceData; now?: () => Date }): Promise<Deps> {
  const db = opts.db ?? createPool();
  const store = S3ObjectStore.fromEnv();
  await store.ensureReady();
  return {
    db,
    store,
    scanner: scannerFromEnv(),
    ocr: opts.ocr ?? ocrFromEnv(),
    llm: opts.llm ?? llmFromEnv(),
    vision: opts.vision === undefined ? visionFromEnv() : opts.vision,
    ref: opts.ref ?? (await loadReferenceData(db)),
    rules: loadRules(RULES_DIR),
    queue: opts.queue,
    now: opts.now ?? (() => new Date()),
    maxPagesWithoutConfirmation: Number(process.env.MAX_PAGES_WITHOUT_CONFIRMATION ?? 30),
  };
}

/** finalAttempt defaults to true: queues without retries (InlineQueue) never run a job twice. */
export async function handleJob(deps: Deps, job: Job, opts: { finalAttempt?: boolean } = {}): Promise<void> {
  if (job.type === 'extract') await processDocumentVersion(deps, job.tenantId, job.documentVersionId, opts);
  else await reconcileShipment(deps, job.tenantId, job.shipmentId);
}
