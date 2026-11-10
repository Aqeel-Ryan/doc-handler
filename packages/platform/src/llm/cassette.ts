import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { LayoutDoc, LlmProvider, LlmResult, LlmStructuredOutput, VisionImage, VisionReadOutput, VisionReader } from '@marsa/kernel';
import { renderLayoutForModel } from '../ocr/pdf-text-layer.ts';
import { CLASSIFY_PROMPT_VERSION, PROMPT_VERSION } from './claude.ts';
import { VISION_PROMPT_VERSION } from './claude-vision.ts';

/**
 * Record/replay wrapper around an LlmProvider.
 *
 *   live      call the provider, record nothing
 *   record    call the provider and write the response to the cassette directory
 *   cassette  replay only; a missing cassette is an error (CI never calls a model)
 *
 * The key covers the operation, the model id, document type, schema version, prompt version and
 * the exact text the model sees, so any change to model, prompt, schema or layout invalidates the
 * recording. The model ids are passed in (not read from the inner provider) because replay has none.
 * Golden-corpus tests run in cassette mode: they test our rules, normalisation and gating
 * against fixed model output. Extraction accuracy is measured separately (nightly, live).
 */
export type LlmMode = 'live' | 'record' | 'cassette';

export class CassetteMissing extends Error {}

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

  static key(parts: string[]): string {
    return createHash('sha256').update(parts.join('␞')).digest('hex').slice(0, 32);
  }

  async structure(layout: LayoutDoc, docType: string, schemaVersion: string): Promise<LlmResult<LlmStructuredOutput>> {
    const key = CassetteLlmProvider.key(['structure', `model:${this.models.extract}`, docType, schemaVersion, PROMPT_VERSION, renderLayoutForModel(layout)]);
    return this.through(key, `structure ${docType}`, () => this.need().structure(layout, docType, schemaVersion));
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

  private async through<T>(key: string, label: string, call: () => Promise<T>): Promise<T> {
    const file = path.join(this.dir, `${key}.json`);
    if (this.mode === 'cassette') {
      if (!fs.existsSync(file)) {
        throw new CassetteMissing(`no recorded LLM response for ${label} (${key}); run "pnpm llm:record" with ANTHROPIC_API_KEY set`);
      }
      return JSON.parse(fs.readFileSync(file, 'utf8')).response as T;
    }
    const response = await call();
    if (this.mode === 'record' && (response as { status?: string }).status === 'ok') {
      fs.writeFileSync(file, JSON.stringify({ label, recordedAt: new Date().toISOString(), response }, null, 2) + '\n');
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
