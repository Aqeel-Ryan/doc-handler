import {
  DOC_FIELDS, FIELD_CATALOGUE, OTHER_DETAILS_KEY, inferDateOrder, isCriticalPath, normaliseValue, collapseWhitespace,
  type BBox, type DocType, type FieldDef, type FieldType, type LayoutBlock, type LayoutDoc, type LlmFieldValue,
  type LlmOtherDetail, type LlmStructuredOutput, type NormalisedValue,
} from '@marsa/kernel';

/**
 * Turns model output into candidate extracted_field rows. Confidence is assigned by code, not
 * taken from the model: a value must be grounded in the blocks it cites and must parse for its
 * field type, or its confidence is 0 (SPEC §5.2: deterministic validation failures zero the field).
 */

export interface FieldCandidate {
  path: string;
  type: FieldType;
  raw: string;
  norm: NormalisedValue | null;
  confidence: number;
  reasons: string[];
  page: number | null;
  bbox: BBox | null;
  blockIds: string[];
  critical: boolean;
  /** Set when a stronger model confirmed this value (model routing): the model, and the triggers that asked for it. Stored per field. */
  readModel?: string;
  escalatedBecause?: string[];
  /** Read by code from the page (a QR code), not by a model: it has no place in the AI decision trail. */
  decoded?: boolean;
}

const MODEL_CONFIDENCE = { certain: 0.99, likely: 0.85, unsure: 0.5 } as const;
/** OCR engine confidence below this on any cited block keeps the field out of auto-apply. */
export const OCR_LOW_CONFIDENCE = 0.8;

/** Whitespace- and case-insensitive containment. */
export function squash(s: string): string {
  return collapseWhitespace(s).replace(/\s/g, '').toUpperCase();
}

export const unionBoxes = (boxes: BBox[]): BBox | null => union(boxes);
function union(boxes: BBox[]): BBox | null {
  if (boxes.length === 0) return null;
  return {
    x0: Math.min(...boxes.map((b) => b.x0)),
    y0: Math.min(...boxes.map((b) => b.y0)),
    x1: Math.max(...boxes.map((b) => b.x1)),
    y1: Math.max(...boxes.map((b) => b.y1)),
  };
}

interface Flat {
  path: string;
  type: FieldType;
  v: LlmFieldValue;
}

/** Which fields to read from the output and how each is defined. v1: DOC_FIELDS + FIELD_CATALOGUE. v2: the catalogue (extract-v2/spec.ts). */
export interface FieldSpec { paths: readonly string[]; def(path: string): FieldDef }
export const v1Spec = (docType: DocType): FieldSpec => ({ paths: DOC_FIELDS[docType], def: (p) => (FIELD_CATALOGUE as Record<string, FieldDef>)[p]! });

function flatten(spec: FieldSpec, output: LlmStructuredOutput): Flat[] {
  const out: Flat[] = [];
  for (const path of spec.paths) {
    const def = spec.def(path);
    const val = output[path];
    if (val === undefined) continue;
    if (def.kind === 'scalar') {
      out.push({ path, type: def.type, v: val as LlmFieldValue });
    } else if (typeof def.item === 'string') {
      (val as LlmFieldValue[]).forEach((v, i) => out.push({ path: `${path}[${i}]`, type: def.item as FieldType, v }));
    } else {
      const sub = def.item;
      (val as Array<Record<string, LlmFieldValue>>).forEach((rec, i) => {
        for (const [k, v] of Object.entries(rec)) out.push({ path: `${path}[${i}].${k}`, type: sub[k]!.type, v });
      });
    }
  }
  return out.filter((f) => f.v.value !== null && f.v.value.trim() !== '');
}

export function postprocess(docType: DocType, layout: LayoutDoc, output: LlmStructuredOutput): FieldCandidate[] {
  return postprocessWith(v1Spec(docType), layout, output);
}

export function postprocessWith(spec: FieldSpec, layout: LayoutDoc, output: LlmStructuredOutput): FieldCandidate[] {
  const blocks = new Map<string, LayoutBlock>();
  for (const p of layout.pages) for (const b of p.blocks) blocks.set(b.id, b);

  const flat = flatten(spec, output);
  const dateRaws = flat.filter((f) => f.type === 'date' || f.type === 'datetime').map((f) => f.v.value!);
  const { order, proven } = inferDateOrder(dateRaws, 'DMY');

  return flat.map((f): FieldCandidate => {
    const raw = collapseWhitespace(f.v.value!);
    const reasons: string[] = [];
    let confidence: number = MODEL_CONFIDENCE[f.v.confidence];
    if (f.v.confidence !== 'certain') reasons.push(`model: ${f.v.confidence}`);

    const cited = f.v.block_ids.map((id) => blocks.get(id)).filter((b): b is LayoutBlock => !!b);
    if (cited.length === 0) {
      confidence = 0;
      reasons.push('no valid source block cited');
    } else if (cited.length !== f.v.block_ids.length) {
      confidence = 0;
      reasons.push('cited a block id that does not exist');
    } else if (!squash(cited.map((b) => b.text).join(' ')).includes(squash(raw))) {
      confidence = 0;
      reasons.push('value not found verbatim in the cited blocks');
    }

    const lowOcr = cited.filter((b) => b.conf !== undefined && b.conf < OCR_LOW_CONFIDENCE);
    if (lowOcr.length) {
      confidence = Math.min(confidence, 0.9);
      reasons.push(`OCR confidence ${Math.min(...lowOcr.map((b) => b.conf!)).toFixed(2)} on the source text`);
    }

    let parsed = normaliseValue(f.type, raw, { dateOrder: order });
    // A bare number in a kg or CBM field: the unit is often only in the column heading ("Gross kg") or the label
    // beside it. Take it from there when the page prints one; never guess it (D-43).
    if (!parsed.ok && (f.type === 'weight_kg' || f.type === 'volume_cbm') && /^no (weight|volume) unit/.test(parsed.error) && cited.length) {
      const ctx = unitFromContext(layout, cited, f.type);
      if (ctx) {
        const withUnit = normaliseValue(f.type, `${raw} ${ctx.unit}`, { dateOrder: order });
        if (withUnit.ok) {
          parsed = withUnit;
          reasons.push(`unit from ${ctx.where} "${ctx.text}"`);
        }
      }
    }
    let norm: NormalisedValue | null = null;
    if (parsed.ok) {
      norm = parsed.value;
      if ((f.type === 'date' || f.type === 'datetime') && !proven && isDayMonthAmbiguous(raw)) {
        confidence = Math.min(confidence, 0.9);
        reasons.push('day/month order not provable from this document');
      }
    } else {
      confidence = 0;
      reasons.push(`parse: ${parsed.error}`);
    }

    return {
      path: f.path,
      type: f.type,
      raw,
      norm,
      confidence: Math.round(confidence * 1000) / 1000,
      reasons,
      page: cited[0]?.page ?? null,
      bbox: union(cited.map((b) => b.bbox)),
      blockIds: f.v.block_ids,
      critical: isCriticalPath(f.path),
    };
  });
}

const UNIT_TOKEN: Record<'weight_kg' | 'volume_cbm', RegExp> = {
  weight_kg: /\b(KGS?|KILOS?|KILOGRAMS?)\b/i,
  volume_cbm: /\b(CBM|M3|CUM)\b|M³/i,
};
/** How far (page-normalised) a heading's centre may sit from the value's centre and still head its column. */
const COLUMN_SLACK = 0.12;

/**
 * The unit printed for a bare value: in the label on its line, to its left ("Gross weight kg 24,680.00"), or in the
 * heading of its column ("Gross kg" above a column of numbers). Only blocks on the same page; the nearest heading
 * above wins. Returns the unit as written, or null when the page prints none.
 */
export function unitFromContext(layout: LayoutDoc, cited: LayoutBlock[], type: 'weight_kg' | 'volume_cbm'): { unit: string; where: 'label' | 'column heading'; text: string } | null {
  const first = cited[0]!;
  const page = layout.pages.find((p) => p.page === first.page);
  if (!page) return null;
  const box = union(cited.map((b) => b.bbox))!;
  const cx = (box.x0 + box.x1) / 2;
  const ids = new Set(cited.map((b) => b.id));
  const token = UNIT_TOKEN[type];
  // The model sometimes cites the label with the value ("Gross weight kg" + "24,680.00"): a cited block that names
  // the unit is the label.
  for (const c of cited) {
    const m = c.text.match(token);
    if (m) return { unit: m[0], where: 'label', text: c.text };
  }
  const label = page.blocks
    .filter((b) => !ids.has(b.id) && b.line === first.line && b.bbox.x1 <= box.x0 + 0.005)
    .sort((a, b) => b.bbox.x1 - a.bbox.x1)[0];
  const lm = label?.text.match(token);
  if (label && lm) return { unit: lm[0], where: 'label', text: label.text };
  const above = page.blocks
    .filter((b) => !ids.has(b.id) && b.bbox.y1 <= box.y0 + 0.002 && Math.abs((b.bbox.x0 + b.bbox.x1) / 2 - cx) <= COLUMN_SLACK
      && b.bbox.x0 <= box.x1 && b.bbox.x1 >= box.x0 - COLUMN_SLACK)
    .sort((a, b) => b.bbox.y1 - a.bbox.y1)
    .slice(0, 8);
  for (const h of above) {
    const m = h.text.match(token);
    if (m) return { unit: m[0], where: 'column heading', text: h.text };
  }
  return null;
}

/**
 * A fact printed on the document that no catalogue field holds, as stored on document_version.other_details and
 * shown in Review. Display-only: never reconciled, verified or gated, so there is no confidence to carry.
 */
export interface OtherDetail {
  label: string;
  value: string;
  page: number | null;
  bbox: BBox | null;
  block_ids: string[];
  /** OCR engine confidence was low on a cited block (scans only). */
  low_ocr?: true;
}

export interface OtherDetailsResult {
  details: OtherDetail[];
  /** What was left out and why, for the audit trail: a high `ungrounded` count means the model is inventing. */
  dropped: { ungrounded: number; duplicate: number; over_cap: number };
}

export const MAX_OTHER_DETAILS = 80;

/**
 * The model's other_details, kept only when grounded the same way a field is (every cited block exists and the
 * value is in them verbatim); an ungrounded value is dropped, not shown at confidence 0, because nothing
 * downstream would ever check it. Also dropped: a detail that only repeats the blocks of a grounded field
 * (the same fact twice), and a repeat of a label and value already kept (headers printed on every page).
 */
export function otherDetails(layout: LayoutDoc, output: LlmStructuredOutput, fields: Array<Pick<FieldCandidate, 'blockIds' | 'confidence'>>): OtherDetailsResult {
  const dropped = { ungrounded: 0, duplicate: 0, over_cap: 0 };
  const list = output[OTHER_DETAILS_KEY];
  if (!Array.isArray(list)) return { details: [], dropped };
  const blocks = new Map<string, LayoutBlock>();
  for (const p of layout.pages) for (const b of p.blocks) blocks.set(b.id, b);
  const taken = new Set(fields.filter((f) => f.confidence > 0).flatMap((f) => f.blockIds));
  const seen = new Set<string>();
  const details: OtherDetail[] = [];
  for (const d of list as LlmOtherDetail[]) {
    const value = collapseWhitespace(d.value ?? '');
    if (!value) continue;
    const cited = (d.block_ids ?? []).map((id) => blocks.get(id));
    if (cited.length === 0 || cited.some((b) => !b) || !squash(cited.map((b) => b!.text).join(' ')).includes(squash(value))) {
      dropped.ungrounded++;
      continue;
    }
    const label = collapseWhitespace(d.label ?? '').replace(/[\s:]+$/, '').slice(0, 80) || 'Detail';
    const key = `${squash(label)}\u241e${squash(value)}`;
    if (d.block_ids.every((id) => taken.has(id)) || seen.has(key)) {
      dropped.duplicate++;
      continue;
    }
    if (details.length >= MAX_OTHER_DETAILS) {
      dropped.over_cap++;
      continue;
    }
    seen.add(key);
    const src = cited as LayoutBlock[];
    details.push({
      label, value, page: src[0]!.page, bbox: union(src.map((b) => b.bbox)), block_ids: d.block_ids,
      ...(src.some((b) => b.conf !== undefined && b.conf < OCR_LOW_CONFIDENCE) ? { low_ocr: true as const } : {}),
    });
  }
  return { details, dropped };
}

function isDayMonthAmbiguous(raw: string): boolean {
  const m = raw.match(/\b(\d{1,2})[-/.](\d{1,2})[-/.]\d{2,4}\b/);
  return !!m && Number(m[1]) <= 12 && Number(m[2]) <= 12 && m[1] !== m[2];
}

export const AUTO_APPLY_THRESHOLD = 0.95; // SPEC §5.2: all critical fields ≥ 0.95 -> auto-apply

export function gate<T extends Pick<FieldCandidate, 'path' | 'confidence' | 'critical' | 'reasons'>>(cands: T[]): { autoApply: boolean; blocking: T[] } {
  const blocking = cands.filter((c) => c.critical && c.confidence < AUTO_APPLY_THRESHOLD);
  return { autoApply: blocking.length === 0, blocking };
}
