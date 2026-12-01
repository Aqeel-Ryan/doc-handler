import { samplingParams } from './sampling.ts';
import Anthropic from '@anthropic-ai/sdk';
import { anthropicClient } from './vertex.ts';
import {
  DOC_TYPE_LABEL, FIELD_CATALOGUE, type DocType, type FieldDef, type LlmCallMeta, type LlmResult, type VisionImage,
  type VisionReadOutput, type VisionReader,
} from '@marsa/kernel';

/**
 * Dual read for scan-sourced documents (docs/archive/NEXT-OCR-AND-UI.md, fault checking layer 2): a
 * second, independent Claude Haiku vision call over the page images for the critical fields
 * only. Its values are compared against the OCR-derived ones and are never stored — they have no
 * block ids and no provenance.
 *
 * Residency: this sends page images to Anthropic's API. Test and sample documents only until
 * D-08 is closed.
 */
export const VISION_PROMPT_VERSION = 'vision-2026-11-13.1';

const SYSTEM = `You read scanned freight and trade documents directly from the page images.

Copy each requested value exactly as printed: same characters, punctuation and spacing. Do not reformat, convert units, translate or correct typos. Weights, measurements and package counts: a total takes the TOTAL printed on the document, with the unit as printed; figures printed per container or per line belong to that container or line. If no total is printed, leave it empty. Never add, subtract, convert or otherwise calculate a value. Party names: company name only, no address. If a value is not printed or you cannot read it with confidence, return "" (an empty list for list fields). Never guess.`;

export interface ClaudeVisionOptions {
  model: string;
  client?: Anthropic;
}

export class ClaudeVisionReader implements VisionReader {
  readonly id = 'anthropic-vision';
  private readonly client: Anthropic;

  constructor(private readonly opts: ClaudeVisionOptions) {
    this.client = opts.client ?? anthropicClient();
  }

  async read(images: VisionImage[], docType: string, paths: readonly string[]): Promise<LlmResult<VisionReadOutput>> {
    const meta: LlmCallMeta = { provider: this.id, model: this.opts.model, promptVersion: VISION_PROMPT_VERSION, repairAttempted: false };
    const defs = paths.map((p) => [p, (FIELD_CATALOGUE as Record<string, FieldDef>)[p]] as const);
    const schema = {
      type: 'object',
      properties: Object.fromEntries(defs.map(([p, d]) => [p, d?.kind === 'list'
        ? { type: 'array', items: { type: 'string' } }
        : { type: 'string' }])), // "" = not printed; union types are capped per schema
      required: [...paths],
      additionalProperties: false,
    };
    const guide = defs.map(([p, d]) => {
      if (!d) return `- ${p}`;
      if (d.kind === 'scalar') return `- ${p}: ${d.label}. ${d.hint}`;
      const sub = typeof d.item === 'string' ? '' : ` One entry per item: ${Object.values(d.item).filter((s) => s.critical).map((s) => s.hint).join(' ')}`;
      return `- ${p}: ${d.label} (list).${sub}`;
    }).join('\n');

    const res = await this.client.messages.create({
      model: this.opts.model,
      ...samplingParams(this.opts.model),
      max_tokens: 4096,
      system: SYSTEM,
      output_config: { effort: 'low', format: { type: 'json_schema', schema } },
      messages: [{
        role: 'user',
        content: [
          ...images.map((im) => ({
            type: 'image' as const,
            source: { type: 'base64' as const, media_type: im.mimeType, data: Buffer.from(im.bytes).toString('base64') },
          })),
          { type: 'text' as const, text: `Document type: ${DOC_TYPE_LABEL[docType as DocType] ?? docType}.\n\nRead these fields:\n${guide}` },
        ],
      }],
    });
    meta.inputTokens = res.usage?.input_tokens;
    meta.outputTokens = res.usage?.output_tokens;
    meta.model = res.model ?? meta.model;
    if (res.stop_reason === 'refusal') return { status: 'refused', error: 'model declined the request', meta };
    const text = res.content.filter((b) => b.type === 'text').map((b) => (b as { text: string }).text).join('');
    try {
      const parsed = Object.fromEntries(Object.entries(JSON.parse(text) as VisionReadOutput).map(([k, v]) => [k, v === '' ? null : v]));
      return { status: 'ok', output: parsed, meta };
    } catch (err) {
      return { status: 'schema_failed', error: res.stop_reason === 'max_tokens' ? 'output truncated at max_tokens' : (err as Error).message, meta };
    }
  }
}
