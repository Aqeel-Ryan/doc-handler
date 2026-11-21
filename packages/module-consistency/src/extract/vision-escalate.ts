/**
 * Vision escalation (model routing, D-54): for the fields a routing trigger flagged on a SCAN, the stronger model is shown the page IMAGE, not the OCR text:
 * first the full page (context), then the cropped, enlarged region where each flagged value was read. A stronger model that reads the same wrong OCR text cannot
 * fix an OCR error; reading the pixels can. The result stays person-confirmed (D-54):
 *   - it reads the same normalised value as the first read: confirmed (SECOND_READ_CONFIDENCE, two independent reads), unless a format check still fails (applyChecks caps it);
 *   - it reads a different value that parses: that value REPLACES the first read, held for a person (never above UNREAD_CAP), the first read kept in the reasons;
 *   - it cannot read it, or what it read does not parse: the field stays held, with the reason;
 *   - a critical field the first read left empty: a value it reads is held for a person (a single reading is not an agreement).
 * It has no block ids (it read pixels), so the field keeps the first read's page and box (the region the crop shows). Off in cassette mode with no recording: the field stays held.
 */
import { DOC_TYPE_LABEL, FIELD_CATALOGUE, collapseWhitespace, normaliseValue, type DocType, type FieldType, type LlmProvider } from '@marsa/kernel';
import type { VisionRender } from '@marsa/platform';
import { sameValue } from './dual-read.ts';
import type { FieldCandidate } from './postprocess.ts';
import { CHECK_PREFIX } from './validators.ts';
import { SECOND_READ_CONFIDENCE, UNREAD_CAP, type SecondReadResult } from './second-read.ts';

export const VISION_ESCALATION_PROMPT_VERSION = 'vision-escalation-2026-11-21.1';

const SYSTEM = `You read scanned freight and trade documents directly from images.

You are given the full page for context, then a close-up of the region where each field is printed. Read each value from its close-up; use the page to check which line it is on.

Rules, follow them exactly:
1. Copy every value exactly as printed: same characters, punctuation and spacing. Do not reformat, convert units, translate or correct.
2. Read character by character. Letters and digits that look alike (O and 0, I and 1, S and 5, B and 8, Z and 2) are decided by what the neighbouring characters and the field's format tell you.
3. If a value is not printed or you cannot read it with confidence, return "" for it. Never guess and never calculate.`;

const SCHEMA = {
  type: 'object', additionalProperties: false, required: ['fields'],
  properties: { fields: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['path', 'value'], properties: { path: { type: 'string' }, value: { type: 'string' } } } } },
} as const;
interface ReadOut { fields: Array<{ path: string; value: string }> }
const validate = (x: unknown) => {
  const f = (x as ReadOut | null)?.fields;
  return Array.isArray(f) && f.every((e) => typeof e?.path === 'string' && typeof e?.value === 'string')
    ? { success: true as const, data: x as ReadOut } : { success: false as const, error: 'expected { fields: [{ path, value }] }' };
};

const catalogue = FIELD_CATALOGUE as Record<string, { label?: string; hint?: string }>;
const basePath = (p: string) => p.replace(/\[\d+\]/g, '[*]');
const MAX_FIELDS = 20;

/** Which flagged fields are asked first when there are more than MAX_FIELDS: a failed check, then a disagreement with the vision cross-check, then the rest; critical before not critical. */
const priority = (c: FieldCandidate) => (c.reasons.some((r) => r.startsWith(CHECK_PREFIX)) ? 0 : c.reasons.some((r) => /^dual read (disagrees|could not read|found no value)/.test(r)) ? 1 : 2) * 2 + (c.critical ? 0 : 1);
export const prioritised = (candidates: readonly FieldCandidate[], paths: ReadonlySet<string> | ReadonlyMap<string, unknown>): FieldCandidate[] =>
  candidates.filter((c) => paths.has(c.path)).map((c, i) => [c, i] as const).sort((a, b) => priority(a[0]) - priority(b[0]) || a[1] - b[1]).slice(0, MAX_FIELDS).map(([c]) => c);

/** What the caller must have rendered: the pages and regions of the fields asked about (see regionsFor). */
export function regionsFor(candidates: readonly FieldCandidate[], paths: ReadonlySet<string>): Array<{ id: string; page: number; bbox: NonNullable<FieldCandidate['bbox']> }> {
  return prioritised(candidates, paths).filter((c) => c.page !== null && c.bbox).map((c) => ({ id: c.path, page: c.page!, bbox: c.bbox! }));
}

export async function visionEscalate(
  llm: LlmProvider, model: string, render: VisionRender, docType: string, candidates: FieldCandidate[],
  paths: ReadonlyMap<string, string[]>, absent: ReadonlyMap<string, string[]>,
): Promise<SecondReadResult> {
  const held = prioritised(candidates, paths);
  const asking = [...held.map((c) => c.path), ...[...absent.keys()].slice(0, Math.max(0, MAX_FIELDS - held.length))];
  if (!asking.length || !llm.generate || !render.pages.size) return { candidates, asked: 0, accepted: 0, usage: null };
  const guide = asking.map((p) => { const d = catalogue[p] ?? catalogue[basePath(p)]; return `- ${p}: ${d?.label ?? p}${d?.hint ? `. ${d.hint}` : ''}`; }).join('\n');
  const images = [
    ...[...render.pages].sort((a, b) => a[0] - b[0]).map(([n, im]) => ({ label: `Full page ${n}:`, ...im })),
    ...held.filter((c) => render.crops.has(c.path)).map((c) => ({ label: `Close-up where "${c.path}" is printed:`, ...render.crops.get(c.path)! })),
  ];
  const r = await llm.generate({
    purpose: 'vision_escalation', promptVersion: VISION_ESCALATION_PROMPT_VERSION, model, effort: 'medium', system: SYSTEM, schema: SCHEMA as unknown as Record<string, unknown>, validate, images,
    user: `Document type: ${DOC_TYPE_LABEL[docType as DocType] ?? docType}.\n\nRead these fields (return each path exactly as given; a field with no close-up is read from the full page):\n${guide}`,
  });
  if (r.status !== 'ok') return { candidates, asked: asking.length, accepted: 0, usage: null };

  let accepted = 0;
  const readMap = new Map(r.output.fields.map((f) => [f.path, f.value]));
  const out = candidates.map((c) => {
    if (!paths.has(c.path) || !held.includes(c)) return c;
    const said = readMap.get(c.path);
    if (said === undefined || !said.trim()) return { ...c, reasons: [...c.reasons, 'vision escalation: could not read it'] };
    const raw = collapseWhitespace(said);
    const parsed = normaliseValue(c.type, raw, { dateOrder: 'DMY' });
    if (!parsed.ok) return { ...c, reasons: [...c.reasons, `vision escalation read "${raw}", which is not a valid ${c.type}`] };
    if (c.norm && sameValue(c.norm, parsed.value)) {
      accepted++;
      return { ...c, confidence: Math.max(c.confidence, SECOND_READ_CONFIDENCE), reasons: [...c.reasons, `vision escalation agrees (${r.meta.model}, from the page image)`], readModel: r.meta.model, escalatedBecause: paths.get(c.path) ?? [] };
    }
    accepted++;
    return { ...c, raw, norm: parsed.value, confidence: Math.min(c.confidence > 0 ? c.confidence : UNREAD_CAP, UNREAD_CAP),
      reasons: [...c.reasons, `first read said "${c.raw}"; ${r.meta.model} read "${raw}" from the page image instead, so a person confirms it`], readModel: r.meta.model, escalatedBecause: paths.get(c.path) ?? [] };
  });
  for (const [path, why] of absent) {
    const said = readMap.get(path);
    const def = catalogue[path] as { type?: FieldType } | undefined;
    if (!said?.trim() || !def?.type) continue;
    const raw = collapseWhitespace(said);
    const parsed = normaliseValue(def.type, raw, { dateOrder: 'DMY' });
    if (!parsed.ok) continue;
    accepted++;
    out.push({ path, type: def.type, raw, norm: parsed.value, confidence: UNREAD_CAP, reasons: [`not found by the first read; read by ${r.meta.model} from the page image only, so a person confirms it`], page: null, bbox: null, blockIds: [], critical: true, readModel: r.meta.model, escalatedBecause: why });
  }
  return { candidates: out, asked: asking.length, accepted, usage: { inputTokens: r.meta.inputTokens ?? 0, outputTokens: r.meta.outputTokens ?? 0, model: r.meta.model } };
}
