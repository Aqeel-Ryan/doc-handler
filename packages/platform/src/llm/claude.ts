import Anthropic from '@anthropic-ai/sdk';
import { anthropicClient } from './vertex.ts';
import { DOC_TYPE_LABEL, type DocType, type GenerateRequest, type LayoutDoc, type LlmCallMeta, type LlmClassification, type LlmProvider, type LlmResult, type LlmStructuredOutput, type StructureSpec } from '@marsa/kernel';
import { z } from 'zod';
import { renderLayoutForModel } from '../ocr/pdf-text-layer.ts';
import { emptyToNull, extractionJsonSchema, extractionValidator, fieldGuide } from './llm-schema.ts';

/**
 * LlmProvider backed by Claude.
 *
 * Determinism: current Claude models reject sampling parameters, so SPEC's "temperature 0" is
 * met by (a) strict structured output, (b) verbatim-copy + cited-block grounding checked in
 * code, and (c) the content-hash extraction cache. See docs/reference/DECISIONS.md D-07.
 *
 * Residency: this adapter sends document text to Anthropic's API. Synthetic/test data only
 * until an in-region deployment is chosen (D-08).
 */
export const PROMPT_VERSION = 'extract-2026-11-13.1'; // rule 5: totals only as printed, never calculated; per-container figures stay per container
export const CLASSIFY_PROMPT_VERSION = 'classify-2026-10-15.1';

const SYSTEM = `You read freight and trade documents and locate field values in them.

The document is given as text blocks in reading order. Each block starts with its id in square brackets, e.g. [b12]. Blocks on the same visual line are on the same row.

Rules — follow them exactly:
1. Copy every value VERBATIM from the document: same characters, same punctuation, same spacing within the value. Do not reformat dates or numbers, convert units, translate, expand abbreviations or correct apparent typos. A typo on the document is evidence; preserve it.
2. For every value, list the id(s) of the block(s) you copied it from in block_ids. A value that spans blocks lists all of them.
3. If a field is not printed on this document, return value "" (empty string) and block_ids []. Never infer a value from other fields, from general knowledge, or from what the document "should" say.
4. confidence: "certain" when exactly one printed value clearly answers the field; "likely" when you had to choose between candidates; "unsure" when the text is garbled or the label is ambiguous.
5. Weights, measurements and package counts: a total field takes the TOTAL printed on the document, including the unit as printed. Figures printed per container or per line belong in that container's or line's fields. If the document prints no total, leave the total field empty. Never add, subtract, convert or otherwise calculate a value.
6. Party names: the company name only, without address lines.`;

const ClassifyZ = z.object({
  candidates: z.array(z.object({ doc_type: z.string(), confidence: z.enum(['certain', 'likely', 'unsure']) }).strict()),
  cues: z.array(z.string()),
}).strict();

export interface ClaudeOptions {
  extractModel: string;
  classifyModel: string;
  client?: Anthropic;
}

export class ClaudeLlmProvider implements LlmProvider {
  readonly id = 'anthropic';
  private readonly client: Anthropic;

  constructor(private readonly opts: ClaudeOptions) {
    this.client = opts.client ?? anthropicClient();
  }

  async structure(layout: LayoutDoc, docType: string, schemaVersion: string): Promise<LlmResult<LlmStructuredOutput>> {
    const dt = docType as DocType;
    return this.structureWith(layout, dt, schemaVersion, extractionJsonSchema(dt), extractionValidator(dt), fieldGuide(dt));
  }

  /** v2: schema, validator and guide from the document catalogue (built by module-consistency). Never called unless the company's v2 switch is on. */
  async structureV2(layout: LayoutDoc, docType: string, schemaVersion: string, spec: StructureSpec): Promise<LlmResult<LlmStructuredOutput>> {
    return this.structureWith(layout, docType as DocType, schemaVersion, spec.schema, spec.validator, spec.guide);
  }

  private async structureWith(
    layout: LayoutDoc, dt: DocType, schemaVersion: string, schema: StructureSpec['schema'], validator: StructureSpec['validator'], guide: string,
  ): Promise<LlmResult<LlmStructuredOutput>> {
    const user = `Document type: ${DOC_TYPE_LABEL[dt]} (schema ${schemaVersion}).

Fields to locate:
${guide}

Document:
${renderLayoutForModel(layout)}`;

    const meta: LlmCallMeta = { provider: this.id, model: this.opts.extractModel, promptVersion: PROMPT_VERSION, repairAttempted: false };
    const messages: Anthropic.Beta.Messages.BetaMessageParam[] = [{ role: 'user', content: user }];

    for (let attempt = 0; attempt < 2; attempt++) {
      const res = await this.call(this.opts.extractModel, messages, schema, 'medium', 16000);
      meta.inputTokens = (meta.inputTokens ?? 0) + (res.usage?.input_tokens ?? 0);
      meta.outputTokens = (meta.outputTokens ?? 0) + (res.usage?.output_tokens ?? 0);
      meta.model = res.model ?? meta.model;
      if (res.stop_reason === 'refusal') return { status: 'refused', error: 'model declined the request', meta };
      const text = res.content.filter((b) => b.type === 'text').map((b) => (b as { text: string }).text).join('');
      let problem: string;
      try {
        const parsed = validator.safeParse(emptyToNull(JSON.parse(stripFence(text))));
        if (parsed.success) return { status: 'ok', output: parsed.data, meta };
        problem = parsed.error.issues.slice(0, 10).map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
      } catch (err) {
        problem = res.stop_reason === 'max_tokens' ? 'output truncated at max_tokens' : `invalid JSON: ${(err as Error).message}`;
      }
      if (attempt === 1) return { status: 'schema_failed', error: problem, meta };
      // One repair retry (SPEC §5.2), then the human queue.
      meta.repairAttempted = true;
      messages.push({ role: 'assistant', content: text || '(empty)' });
      messages.push({ role: 'user', content: `That output did not match the required schema: ${problem}. Return the corrected JSON only.` });
    }
    return { status: 'schema_failed', error: 'unreachable', meta };
  }

  async classify(layout: LayoutDoc, allowed: readonly string[]): Promise<LlmResult<LlmClassification>> {
    const firstPage = { ...layout, pages: layout.pages.slice(0, 1) };
    const conf = { type: 'string', enum: ['certain', 'likely', 'unsure'] };
    const schema = {
      type: 'object',
      properties: {
        candidates: {
          type: 'array',
          items: {
            type: 'object',
            properties: { doc_type: { type: 'string', enum: [...allowed, 'none'] }, confidence: conf },
            required: ['doc_type', 'confidence'],
            additionalProperties: false,
          },
        },
        cues: { type: 'array', items: { type: 'string' } },
      },
      required: ['candidates', 'cues'],
      additionalProperties: false,
    };
    const meta: LlmCallMeta = { provider: this.id, model: this.opts.classifyModel, promptVersion: CLASSIFY_PROMPT_VERSION, repairAttempted: false };
    const res = await this.call(this.opts.classifyModel, [{
      role: 'user',
      content: `What kind of document is this? Allowed types: ${allowed.join(', ')}.
Rank up to three candidate types, most likely first, each with its own confidence ("certain", "likely" or "unsure"). Use "none" for a document that is none of these.
In cues, copy up to eight short phrases verbatim from the document that your ranking rests on: the title, form labels, stamps or markings, especially those that separate your first and second candidates.

${renderLayoutForModel(firstPage)}`,
    }], schema, 'low', 1024);
    meta.inputTokens = res.usage?.input_tokens;
    meta.outputTokens = res.usage?.output_tokens;
    if (res.stop_reason === 'refusal') return { status: 'refused', error: 'model declined the request', meta };
    const text = res.content.filter((b) => b.type === 'text').map((b) => (b as { text: string }).text).join('');
    try {
      const p = ClassifyZ.parse(JSON.parse(stripFence(text)));
      const candidates = p.candidates.filter((c) => c.doc_type !== 'none').slice(0, 3).map((c) => ({ docType: c.doc_type, confidence: c.confidence }));
      const top = p.candidates[0];
      return {
        status: 'ok',
        output: {
          docType: top && top.doc_type !== 'none' ? top.doc_type : null,
          confidence: top?.confidence ?? 'unsure',
          candidates,
          cues: p.cues.slice(0, 8),
        },
        meta,
      };
    } catch (err) {
      return { status: 'schema_failed', error: (err as Error).message, meta };
    }
  }

  /** Generic structured call: JSON Schema output, our own validation, one repair retry (GenerateRequest). */
  async generate<T>(req: GenerateRequest<T>): Promise<LlmResult<T>> {
    const meta: LlmCallMeta = { provider: this.id, model: req.model, promptVersion: req.promptVersion, repairAttempted: false };
    const messages: Anthropic.Beta.Messages.BetaMessageParam[] = [{ role: 'user', content: req.user }];
    const send = () => this.client.beta.messages.create({
      model: req.model, max_tokens: req.maxTokens ?? 16000, system: req.system, messages,
      output_config: { effort: req.effort, format: { type: 'json_schema', schema: req.schema } },
      ...(SUPPORTS_FALLBACKS.has(req.model) ? { betas: ['server-side-fallback-2026-06-01'], fallbacks: [{ model: 'claude-opus-4-8' }] } : {}),
    });
    for (let attempt = 0; attempt < 2; attempt++) {
      const res = await send();
      meta.model = res.model ?? meta.model;
      meta.inputTokens = (meta.inputTokens ?? 0) + (res.usage?.input_tokens ?? 0);
      meta.outputTokens = (meta.outputTokens ?? 0) + (res.usage?.output_tokens ?? 0);
      if (res.stop_reason === 'refusal') return { status: 'refused', error: 'model declined the request', meta };
      const text = res.content.filter((b): b is Anthropic.Beta.Messages.BetaTextBlock => b.type === 'text').map((b) => b.text).join('');
      let parsed: unknown;
      try { parsed = JSON.parse(stripFence(text)); } catch { parsed = undefined; }
      const v = parsed === undefined ? { success: false as const, error: 'not JSON' } : req.validate(parsed);
      if (v.success) return { status: 'ok', output: v.data, meta };
      if (attempt === 0) {
        meta.repairAttempted = true;
        messages.push({ role: 'assistant', content: text }, { role: 'user', content: `That answer did not match the schema (${v.error}). Return only the corrected JSON.` });
        continue;
      }
      return { status: 'schema_failed', error: v.error, meta };
    }
    return { status: 'schema_failed', error: 'no answer', meta };
  }

  private async call(
    model: string,
    messages: Anthropic.Beta.Messages.BetaMessageParam[],
    schema: Record<string, unknown>,
    effort: 'low' | 'medium',
    maxTokens: number,
  ): Promise<Anthropic.Beta.Messages.BetaMessage> {
    const key = JSON.stringify(schema);
    const constrained = !TOO_LARGE_TO_CONSTRAIN.has(key);
    try {
      return await this.client.beta.messages.create({
        model,
        max_tokens: maxTokens,
        // Unconstrained: the schema goes in the prompt and the zod validator + repair retry enforce it.
        system: constrained ? SYSTEM : `${SYSTEM}\n\nReturn only a JSON object (no code fence) matching this JSON Schema:\n${key}`,
        messages,
        output_config: constrained ? { effort, format: { type: 'json_schema', schema } } : { effort },
        // Server-side refusal fallback (array form). A fallback run is recorded via res.model in the extraction row.
        // Haiku rejects the parameter (400); a Haiku refusal comes back as status 'refused'.
        ...(SUPPORTS_FALLBACKS.has(model) ? { betas: ['server-side-fallback-2026-06-01'], fallbacks: [{ model: 'claude-opus-4-8' }] } : {}),
      });
    } catch (err) {
      // Large doc types (final B/L) exceed the structured-output grammar limits. Fall back once per schema.
      if (constrained && err instanceof Anthropic.BadRequestError && /grammar is too large|too many parameters/i.test(err.message)) {
        TOO_LARGE_TO_CONSTRAIN.add(key);
        return this.call(model, messages, schema, effort, maxTokens);
      }
      throw err;
    }
  }
}

const stripFence = (t: string) => t.trim().replace(/^```(?:json)?\s*|\s*```$/g, '');
const TOO_LARGE_TO_CONSTRAIN = new Set<string>();

const SUPPORTS_FALLBACKS = new Set(['claude-fable-5-1', 'claude-opus-5-5', 'claude-opus-5', 'claude-sonnet-5-5']);
