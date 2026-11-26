import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPool, withTenant, type Db } from '@marsa/db';
import { dbEntitlements, internalLlmMode, type LlmProvider, type OcrProvider, type ReferenceData, type VisionReader } from '@marsa/kernel';
import type { Deps, Job, JobQueue } from './deps.ts';
import {
  CassetteLlmProvider, CassetteVisionReader, ClaudeLlmProvider, ClaudeVisionReader, ImageOcr, loadReferenceData, PdfTextLayerOcr,
  RoutingOcr, primaryModel, objectStoreFromEnv, scannerFromEnv, type OcrMode,
} from '@marsa/platform';
import { loadRules } from './reconcile/rules-loader.ts';
import { processDocumentVersion } from './extract/run.ts';
import { reconcileShipment } from './reconcile/run.ts';

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const repoRoot = path.resolve(packageRoot, '../..');
export const RULES_DIR = path.join(packageRoot, 'rules');
export const CASSETTE_DIR = path.join(repoRoot, 'fixtures', 'llm-cassettes');
export const OCR_CASSETTE_DIR = path.join(repoRoot, 'fixtures', 'ocr-cassettes');

/**
 * Sidecar endpoints by engine id (services/ocr/README.md); OCR_URL overrides. Read at call time:
 * scripts call loadEnv() after their imports, and .env.local (pnpm worktree:init) may move the ports.
 */
export const ocrEngines = (): Record<string, string> => ({
  tesseract: `http://localhost:${process.env.OCR_TESSERACT_PORT ?? 8701}/ocr`,
  'paddle-server': `http://localhost:${process.env.OCR_PADDLE_PORT ?? 8702}/ocr?model=server`,
  'paddle-mobile': `http://localhost:${process.env.OCR_PADDLE_MOBILE_PORT ?? 8704}/ocr?model=mobile`,
});

/** Model per operation (D-32: Haiku 5.5 for v1 extraction). Live calls and cassette keys both use these. */
export function llmModels() {
  return {
    extract: primaryModel('structure-digital'),
    classify: primaryModel('classify'),
    vision: primaryModel('vision-read'),
  };
}

export function llmFromEnv(): LlmProvider {
  const mode = internalLlmMode();
  const m = llmModels();
  const inner = mode === 'cassette' ? null : new ClaudeLlmProvider({ extractModel: m.extract, classifyModel: m.classify });
  return new CassetteLlmProvider(inner, CASSETTE_DIR, mode, { extract: m.extract, classify: m.classify });
}

export function visionFromEnv(): VisionReader {
  const mode = internalLlmMode();
  const m = llmModels();
  const inner = mode === 'cassette' ? null : new ClaudeVisionReader({ model: m.vision });
  return new CassetteVisionReader(inner, CASSETTE_DIR, mode, m.vision);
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
  const url = process.env.OCR_URL ?? ocrEngines()[engine] ?? null;
  return new RoutingOcr(new PdfTextLayerOcr(), new ImageOcr({ engine, url, mode, cassetteDir: OCR_CASSETTE_DIR }));
}

export async function createDeps(opts: { db?: Db; queue: JobQueue; llm?: LlmProvider; vision?: VisionReader | null; ocr?: OcrProvider; ref?: ReferenceData; now?: () => Date }): Promise<Deps> {
  const db = opts.db ?? createPool();
  const store = objectStoreFromEnv();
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

export async function handleJob(deps: Deps, job: Job): Promise<void> {
  // Reading a document is Core: every company has it (Customs alone reads the documents its declaration needs). Comparing the documents of a shipment with each other
  // (the general consistency checks) belongs to Operations and Documentation.
  if (job.type === 'extract') { await processDocumentVersion(deps, job.tenantId, job.documentVersionId); return; }
  if (!(await withTenant(deps.db, job.tenantId, (tx) => dbEntitlements(tx, deps.now).has('ops_docs')))) return;
  await reconcileShipment(deps, job.tenantId, job.shipmentId);
}
