import { collectUsageIds, noteAiCall } from '@marsa/kernel';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { tracked } from './usage.ts';
import path from 'node:path';
import type { GenerateRequest, LayoutDoc, LlmProvider, LlmResult, LlmStructuredOutput, StructureSpec, VisionImage, VisionReadOutput, VisionReader } from '@marsa/kernel';
import { renderLayoutForModel } from '../ocr/pdf-text-layer.ts';
import { CLASSIFY_PROMPT_VERSION, PROMPT_VERSION } from './claude.ts';
import { VISION_PROMPT_VERSION } from './claude-vision.ts';

/**
 * Record/replay wrapper around an LlmProvider.
 *
 *   live      call the provider, record nothing
 *   record    call the provider and write the response to the cassette directory
 *   cassette  replay only; a missing cassette is an error (CI never calls a model)
 *   fill      replay what is recorded; call the provider and record only what is missing (adds recordings
 *             without re-recording, so existing cassettes never change)
 *
 * The key covers the operation, the model id, document type, schema version, prompt version and
 * the exact text the model sees, so any change to model, prompt, schema or layout invalidates the
 * recording. The model ids are passed in (not read from the inner provider) because replay has none.
 * Golden-corpus tests run in cassette mode: they test our rules, normalisation and gating
 * against fixed model output. Extraction accuracy is measured separately (nightly, live).
 */
export type LlmMode = 'live' | 'record' | 'cassette' | 'fill' | 'fallback';

export class CassetteMissing extends Error {}

/** What the eval harness sees of every call, replayed or live: the label, the model that answered, its tokens and how long the live call took (kept in the cassette file, so a replay reports the recorded latency). */
export interface CallObservation { label: string; model: string | null; inputTokens: number; outputTokens: number; latencyMs: number | null; replayed: boolean }
export const callObserver: { fn: ((o: CallObservation) => void) | null } = { fn: null };
const observe = (label: string, response: unknown, latencyMs: number | null, replayed: boolean) => {
  if (!callObserver.fn) return;
  const m = (response as { meta?: { inputTokens?: number; outputTokens?: number; model?: string } } | undefined)?.meta;
  callObserver.fn({ label, model: m?.model ?? null, inputTokens: m?.inputTokens ?? 0, outputTokens: m?.outputTokens ?? 0, latencyMs, replayed });
};
const replay = (file: string, label: string) => {
  const j = JSON.parse(fs.readFileSync(file, 'utf8')) as { response: unknown; latencyMs?: number };
  observe(label, j.response, j.latencyMs ?? null, true);
  return j.response;
};

/** The model each operation runs on; part of every cassette key. */
export interface CassetteModels {
  extract: string;
  classify: string;
}

export class CassetteLlmProvider implements LlmProvider {
  readonly id: string;

  constructor(
    private readonly inner: LlmProvider | null,
    private readonly dir: string,
    private readonly mode: LlmMode,
    private readonly models: CassetteModels,
  ) {
    this.id = inner?.id ?? 'cassette';
    if (mode !== 'live') fs.mkdirSync(dir, { recursive: true });
  }

  /** Generic structured call, keyed on purpose, model, prompt version and the exact text and schema sent. */
  async generate<T>(req: GenerateRequest<T>): Promise<LlmResult<T>> {
    const body = createHash('sha256').update(JSON.stringify([req.system, req.user, req.schema, req.effort, ...(req.images?.length ? [req.images.map((i) => [i.label, createHash('sha256').update(i.bytes).digest('hex')])] : [])])).digest('hex');
    const key = CassetteLlmProvider.key(['generate', req.purpose, `model:${req.model}`, req.promptVersion, body]);
    return this.through(key, `generate ${req.purpose}`, () => {
      const inner = this.need();
      if (!inner.generate) throw new Error(`provider ${inner.id} cannot do structured calls`);
      return inner.generate(req);
    });
  }

  static key(parts: string[]): string {
    return createHash('sha256').update(parts.join('␞')).digest('hex').slice(0, 32);
  }

  async structure(layout: LayoutDoc, docType: string, schemaVersion: string): Promise<LlmResult<LlmStructuredOutput>> {
    const key = CassetteLlmProvider.key(['structure', `model:${this.models.extract}`, docType, schemaVersion, PROMPT_VERSION, renderLayoutForModel(layout)]);
    return this.through(key, `structure ${docType}`, () => this.need().structure(layout, docType, schemaVersion));
  }

  /** Extraction v2 (the document catalogue's own schema). The key covers the schema and the guide, so a new field changes it and the recording misses. */
  async structureV2(layout: LayoutDoc, docType: string, schemaVersion: string, spec: StructureSpec): Promise<LlmResult<LlmStructuredOutput>> {
    const shape = createHash('sha256').update(JSON.stringify([spec.schema, spec.guide])).digest('hex');
    const key = CassetteLlmProvider.key(['structureV2', `model:${this.models.extract}`, docType, schemaVersion, PROMPT_VERSION, shape, renderLayoutForModel(layout)]);
    return this.through(key, `structure ${docType}`, () => {
      const inner = this.need();
      if (!inner.structureV2) throw new Error(`provider ${inner.id} cannot do extraction v2`);
      return inner.structureV2(layout, docType, schemaVersion, spec);
    });
  }

  async classify(layout: LayoutDoc, allowed: readonly string[]) {
    const first = { ...layout, pages: layout.pages.slice(0, 1) };
    const key = CassetteLlmProvider.key(['classify', `model:${this.models.classify}`, CLASSIFY_PROMPT_VERSION, allowed.join(','), renderLayoutForModel(first)]);
    return this.through(key, 'classify', () => this.need().classify(layout, allowed));
  }

  private need(): LlmProvider {
    if (!this.inner) throw new Error('LLM provider not configured');
    return this.inner;
  }

  /** Shared record/replay mechanics (also used by CassetteVisionReader). */
  replayOrCall<T>(key: string, label: string, call: () => Promise<T>): Promise<T> {
    return this.through(key, label, call);
  }

  /** Every call, replayed or live, is noted for the AI decision trail with the recording it came from and the usage rows it wrote. */
  private async through<T>(key: string, label: string, call: () => Promise<T>): Promise<T> {
    const { result, usageIds } = await collectUsageIds(() => this.answer(key, label, call));
    const meta = (result as { meta?: { model?: string; promptVersion?: string } } | null)?.meta;
    noteAiCall({ label, model: meta?.model ?? null, promptVersion: meta?.promptVersion ?? null, recordingId: key, usageIds });
    return result;
  }

  private async answer<T>(key: string, label: string, call: () => Promise<T>): Promise<T> {
    const file = path.join(this.dir, `${key}.json`);
    // fill and fallback both answer from a recording when there is one; only fill writes a new one (fallback never writes what a customer sent).
    if ((this.mode === 'fill' || this.mode === 'fallback') && fs.existsSync(file)) return replay(file, label) as T;
    if (this.mode === 'cassette') {
      if (!fs.existsSync(file)) {
        throw new CassetteMissing(`no recorded LLM response for ${label} (${key}); run "pnpm llm:record" with ANTHROPIC_API_KEY set`);
      }
      return replay(file, label) as T;
    }
    const t0 = performance.now();
    const response = await tracked(label, call);   // the task name every usage record carries
    const latencyMs = Math.round(performance.now() - t0);
    observe(label, response, latencyMs, false);
    // MARSA_USAGE_LOG=<file>: one line per paid call (what it was, the model's own token counts), so a recording run can be checked against the Anthropic console.
    if (process.env.MARSA_USAGE_LOG && (this.mode === 'record' || this.mode === 'fill')) {
      const m = (response as { meta?: { inputTokens?: number; outputTokens?: number; model?: string } }).meta;
      fs.appendFileSync(process.env.MARSA_USAGE_LOG, `${JSON.stringify({ label, model: m?.model ?? null, in: m?.inputTokens ?? 0, out: m?.outputTokens ?? 0, status: (response as { status?: string }).status ?? null })}\n`);
    }
    if ((this.mode === 'record' || this.mode === 'fill') && (response as { status?: string }).status === 'ok') {
      fs.writeFileSync(file, JSON.stringify({ label, recordedAt: new Date().toISOString(), latencyMs, response }, null, 2) + '\n');
    }
    return response;
  }
}

/** Record/replay for the vision dual read. Keyed on the model, page images, document type, paths and prompt version. */
export class CassetteVisionReader implements VisionReader {
  readonly id: string;
  private readonly llm: CassetteLlmProvider;

  constructor(
    private readonly inner: VisionReader | null,
    dir: string,
    mode: LlmMode,
    private readonly model: string,
  ) {
    this.id = inner?.id ?? 'cassette-vision';
    this.llm = new CassetteLlmProvider(null, dir, mode, { extract: model, classify: model });
  }

  read(images: VisionImage[], docType: string, paths: readonly string[]): Promise<LlmResult<VisionReadOutput>> {
    const key = CassetteLlmProvider.key([
      'vision', `model:${this.model}`, docType, [...paths].join(','), VISION_PROMPT_VERSION,
      ...images.map((im) => createHash('sha256').update(im.bytes).digest('hex')),
    ]);
    return this.llm.replayOrCall(key, `vision ${docType}`, () => {
      if (!this.inner) throw new Error('vision reader not configured');
      return this.inner.read(images, docType, paths);
    });
  }
}
