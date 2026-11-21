/**
 * Second read (D-43): critical fields that extraction held back are read again, independently, by a stronger model.
 * A held value is accepted only when both reads agree on the normalised value AND the second read's value is also
 * verbatim in the blocks it cites. The first read's value is never shown to the second model. Anything else stays
 * held exactly as before. Off unless LLM_SECOND_READ_MODEL is set.
 */
import { DOC_TYPE_LABEL, FIELD_CATALOGUE, collapseWhitespace, normaliseValue, type DocType, type LayoutBlock, type LayoutDoc, type LlmProvider } from '@marsa/kernel';
import { renderLayoutForModel } from '@marsa/platform';
import { AUTO_APPLY_THRESHOLD, squash, unitFromContext, type FieldCandidate } from './postprocess.ts';

export const SECOND_READ_PROMPT_VERSION = 'second-read-2026-11-10.1';
/** Accepted on agreement: just over the auto-apply threshold, never "certain". */
export const SECOND_READ_CONFIDENCE = 0.96;


const SYSTEM = `You read freight and trade documents and locate field values in them.

The document is given as text blocks in reading order. Each block starts with its id in square brackets, e.g. [b12]. Blocks on the same visual line are on the same row.

Rules — follow them exactly:
1. Copy every value VERBATIM from the document: same characters, same punctuation, same spacing within the value. Do not reformat dates or numbers, convert units or correct typos.
2. For every value, list the id(s) of the block(s) you copied it from in block_ids.
3. If a field is not printed on this document, return value "" and block_ids [].
4. Weights, measurements and package counts: the document's TOTAL for the shipment.
5. Party names: the company name only, without address lines.`;

const SCHEMA = {
  type: 'object', additionalProperties: false, required: ['fields'],
  properties: {
    fields: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false, required: ['path', 'value', 'block_ids'],
        properties: { path: { type: 'string' }, value: { type: 'string' }, block_ids: { type: 'array', items: { type: 'string' } } },
      },
    },
  },
} as const;

interface ReadOut { fields: Array<{ path: string; value: string; block_ids: string[] }> }
const validate = (x: unknown) => {
  const f = (x as ReadOut | null)?.fields;
  if (!Array.isArray(f) || !f.every((e) => typeof e?.path === 'string' && typeof e?.value === 'string' && Array.isArray(e?.block_ids))) {
    return { success: false as const, error: 'expected { fields: [{ path, value, block_ids }] }' };
  }
  return { success: true as const, data: x as ReadOut };
};

const catalogue = FIELD_CATALOGUE as Record<string, { label?: string; hint?: string }>;
const basePath = (p: string) => p.replace(/\[\d+\]/g, '[*]');

/**
 * Which held candidates a second read may help: critical, below the threshold, grounded and parsed on the first
 * read, and held only because the model hedged ("likely", "unsure") or the unit came from a heading. A hold for
 * another cause (day/month order not provable, low OCR confidence, not verbatim) is not about reading and stays.
 */
export function secondReadable(c: FieldCandidate): boolean {
  return c.critical && c.confidence < AUTO_APPLY_THRESHOLD && c.confidence > 0 && c.norm !== null
    && c.reasons.every((r) => /^model: |^unit from /.test(r));
}

export interface SecondReadResult {
  candidates: FieldCandidate[];
  asked: number;
  accepted: number;
  usage: { inputTokens: number; outputTokens: number; model: string } | null;
}

/** `eligible` decides which candidates are asked about (default: the original rule); `because` says why, per path, and is stored on a field the second read confirms. */
export async function secondRead(llm: LlmProvider, model: string, layout: LayoutDoc, docType: string, candidates: FieldCandidate[], eligible: (c: FieldCandidate) => boolean = secondReadable, because: ReadonlyMap<string, string[]> = new Map()): Promise<SecondReadResult> {
  const held = candidates.filter(eligible);
  if (!held.length || !llm.generate) return { candidates, asked: 0, accepted: 0, usage: null };
  const guide = held.map((c) => {
    const d = catalogue[c.path] ?? catalogue[basePath(c.path)];
    return `- ${c.path}: ${d?.label ?? c.path}${d?.hint ? ` — ${d.hint}` : ''}`;
  }).join('\n');
  const r = await llm.generate({
    purpose: 'second_read', promptVersion: SECOND_READ_PROMPT_VERSION, model, effort: 'medium', system: SYSTEM, schema: SCHEMA as unknown as Record<string, unknown>, validate,
    user: `Document type: ${DOC_TYPE_LABEL[docType as DocType] ?? docType}.\n\nFields to locate (return each path exactly as given):\n${guide}\n\nDocument:\n${renderLayoutForModel(layout)}`,
  });
  if (r.status !== 'ok') return { candidates, asked: held.length, accepted: 0, usage: null };

  const blocks = new Map<string, LayoutBlock>();
  for (const p of layout.pages) for (const b of p.blocks) blocks.set(b.id, b);
  let accepted = 0;
  const out = candidates.map((c) => {
    if (!eligible(c)) return c;
    const s = r.output.fields.find((f) => f.path === c.path);
    if (!s || !s.value.trim()) return { ...c, reasons: [...c.reasons, 'second read: not found'] };
    const raw = collapseWhitespace(s.value);
    const cited = s.block_ids.map((id) => blocks.get(id)).filter((b): b is LayoutBlock => !!b);
    if (!cited.length || cited.length !== s.block_ids.length || !squash(cited.map((b) => b.text).join(' ')).includes(squash(raw))) {
      return { ...c, reasons: [...c.reasons, 'second read: not verbatim in its cited blocks'] };
    }
    let parsed = normaliseValue(c.type, raw, { dateOrder: 'DMY' });
    if (!parsed.ok && (c.type === 'weight_kg' || c.type === 'volume_cbm')) {
      const u = unitFromContext(layout, cited, c.type);
      if (u) parsed = normaliseValue(c.type, `${raw} ${u.unit}`, { dateOrder: 'DMY' });
    }
    if (!parsed.ok || JSON.stringify(parsed.value) !== JSON.stringify(c.norm)) {
      return { ...c, reasons: [...c.reasons, `second read disagrees: "${raw}"`] };
    }
    accepted++;
    return { ...c, confidence: Math.max(c.confidence, SECOND_READ_CONFIDENCE), reasons: [...c.reasons, `second read agrees (${r.meta.model})`], readModel: r.meta.model, escalatedBecause: because.get(c.path) ?? [] };
  });
  return {
    candidates: out, asked: held.length, accepted,
    usage: { inputTokens: r.meta.inputTokens ?? 0, outputTokens: r.meta.outputTokens ?? 0, model: r.meta.model },
  };
}
