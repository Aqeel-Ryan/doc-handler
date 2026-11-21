/**
 * Ports. Infrastructure adapters implement these; domain code depends only on the interfaces.
 */

export interface BBox {
  /** Page-normalised coordinates in [0,1], origin top-left. */
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface LayoutBlock {
  id: string; // stable within a LayoutDoc, e.g. "p1.b17"
  page: number;
  text: string;
  bbox: BBox;
  dir: 'ltr' | 'rtl';
  line: number; // reading-order line index within the page
  /** OCR engine confidence in [0,1]. Absent for text-layer blocks, which are exact. */
  conf?: number;
}

export interface LayoutDoc {
  source: 'text_layer' | 'ocr';
  provider: string;
  pageCount: number;
  pages: Array<{ page: number; width: number; height: number; blocks: LayoutBlock[] }>;
  /** True when the document needs OCR this provider cannot do (e.g. scanned image, no text layer). */
  needsOcr: boolean;
  /** Milliseconds spent on image cleanup (rasterise + preprocess) and on the OCR engine. Image OCR only. */
  timings?: { cleanupMs: number; ocrMs: number };
  /** Pages that measured noisy (above NOISY_ABOVE) and were smoothed; a routing trigger for a stronger second read. Image OCR only. */
  noisyPages?: number[];
}

export interface OcrProvider {
  readonly id: string;
  extract(bytes: Uint8Array, mimeType: string, opts: { languages: Array<'en' | 'ar'> }): Promise<LayoutDoc>;
  pageCount(bytes: Uint8Array, mimeType: string): Promise<number>;
}

export type LlmConfidence = 'certain' | 'likely' | 'unsure';

export interface LlmClassification {
  docType: string | null;
  confidence: LlmConfidence;
  candidates: Array<{ docType: string; confidence: LlmConfidence }>;
  cues: string[];
}

export interface LlmFieldValue {
  value: string | null;
  block_ids: string[];
  confidence: LlmConfidence;
}

/**
 * One fact printed on the document that no catalogue field holds (a rate, a validity date, a contact,
 * a term). Display-only: never reconciled, verified or gated. Same grounding as a field: the value is
 * copied verbatim and cites the blocks it came from; `label` is the document's own label where it has one.
 */
export interface LlmOtherDetail {
  label: string;
  value: string | null;
  block_ids: string[];
}

/** Key of the catch-all list in every structure() output. Field paths always contain a dot, so it never collides. */
export const OTHER_DETAILS_KEY = 'other_details';

/** Shape returned by structure(): field path -> value, or a list of values / records; plus OTHER_DETAILS_KEY -> LlmOtherDetail[]. */
export type LlmStructuredOutput = Record<
  string,
  LlmFieldValue | LlmFieldValue[] | Array<Record<string, LlmFieldValue>> | LlmOtherDetail[]
>;

export interface LlmCallMeta {
  provider: string;
  model: string;
  promptVersion: string;
  inputTokens?: number;
  outputTokens?: number;
  repairAttempted: boolean;
}

export type LlmResult<T> =
  | { status: 'ok'; output: T; meta: LlmCallMeta }
  | { status: 'schema_failed' | 'refused' | 'error'; error: string; meta: LlmCallMeta };

/** What extraction v2 asks for: the JSON schema sent to the model, the validator for its answer, and the field guide in the prompt. Built by the module that owns the catalogue. */
export interface StructureSpec {
  schema: Record<string, unknown>;
  validator: { safeParse(x: unknown): { success: true; data: LlmStructuredOutput } | { success: false; error: { issues: Array<{ path: Array<string | number>; message: string }> } } };
  guide: string;
}

/**
 * A generic structured call: one system prompt, one user message, a JSON Schema the answer must match, and a
 * validator for it. Used by the second read (D-43) and, later, the agent planner. The model and prompt version are
 * part of the request so a recording can never be replayed for another model or prompt.
 */
export interface GenerateRequest<T> {
  purpose: string;
  promptVersion: string;
  model: string;
  effort: 'low' | 'medium' | 'high';
  system: string;
  user: string;
  schema: Record<string, unknown>;
  validate: (x: unknown) => { success: true; data: T } | { success: false; error: string };
  maxTokens?: number;
  /** Page images sent before `user`, each preceded by its label (vision escalation: the full page for context, then the cropped region of each flagged field). Part of the cassette key. */
  images?: Array<{ label: string; bytes: Uint8Array; mimeType: 'image/png' | 'image/jpeg' }>;
}

export interface LlmProvider {
  readonly id: string;
  /** Generic structured call (see GenerateRequest). Optional: a provider without it cannot do second reads or plan. */
  generate?<T>(req: GenerateRequest<T>): Promise<LlmResult<T>>;
  /** Structured extraction against the fields declared for docType. Must cite block ids for every value. */
  structure(layout: LayoutDoc, docType: string, schemaVersion: string): Promise<LlmResult<LlmStructuredOutput>>;
  /** Extraction v2: the same, against the document catalogue (only the fields this document type can carry, groups as lists). Optional: a provider without it keeps v1. */
  structureV2?(layout: LayoutDoc, docType: string, schemaVersion: string, spec: StructureSpec): Promise<LlmResult<LlmStructuredOutput>>;
  /** Closed-set classification of a document's type. */
  /**
   * docType/confidence are the top choice. candidates ranks up to three types, best first; cues are
   * short phrases copied from the document that the choice rests on.
   */
  classify(layout: LayoutDoc, allowed: readonly string[]): Promise<LlmResult<LlmClassification>>;
}

/**
 * Independent second read of a scanned page, straight from the pixels (docs/archive/NEXT-OCR-AND-UI.md,
 * fault checking layer 2). A cross-check only: it has no block ids and no provenance, so its
 * values are compared against the OCR-derived ones and never stored as field values.
 */
export interface VisionImage {
  bytes: Uint8Array;
  mimeType: 'image/png' | 'image/jpeg';
}

/** Field path -> value as printed (null when not on the document); list fields -> values. */
export type VisionReadOutput = Record<string, string | null | string[]>;

export interface VisionReader {
  readonly id: string;
  /** Reads `paths` (critical field paths for docType, list paths without an index) from the page images. */
  read(images: VisionImage[], docType: string, paths: readonly string[]): Promise<LlmResult<VisionReadOutput>>;
}

export interface ObjectStore {
  ensureReady(): Promise<void>;
  put(key: string, bytes: Uint8Array, contentType: string): Promise<{ versionId: string | null }>;
  get(key: string, versionId?: string | null): Promise<Uint8Array>;
  /** Permanently removes every version (and delete marker) of a key. Returns how many were removed. */
  purge(key: string): Promise<number>;
}

export interface MalwareScanner {
  readonly id: string;
  scan(bytes: Uint8Array): Promise<{ clean: boolean; result: 'clean' | 'skipped_dev'; signature?: string }>;
}

/** Background work. Transport is Redis/BullMQ in production (@marsa/platform), in-process in tests. */
export type Job =
  | { type: 'extract'; tenantId: string; documentVersionId: string }
  | { type: 'reconcile'; tenantId: string; shipmentId: string };

export interface JobQueue {
  enqueue(job: Job): Promise<void>;
}
