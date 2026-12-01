import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { LayoutDoc } from '@marsa/kernel';

/**
 * The real-scan corpus (docs/guides/real-scan-intake.md): scans and phone photos of real documents, with a person's answer key, used to
 * measure how well MARSA READS them. It never leaves the machine: OCR runs on the local sidecar only and no model is ever called (D-08).
 * This file is the pure part: formats, privacy checks, the lossless EXIF clean-up, and the scoring.
 */
export const CAPTURE_KINDS = ['scan', 'phone_photo', 'fax', 'screenshot', 'digital_pdf'] as const;
export type CaptureKind = (typeof CAPTURE_KINDS)[number];

/** The redaction checklist every batch must tick off before it can be measured. Wording is shown to the person doing it. */
export const REDACTION_CHECKLIST = [
  { id: 'individuals', text: 'Names, signatures, phone numbers and emails of private individuals (drivers, staff, consignee contacts) are covered or replaced. Company names stay.' },
  { id: 'ids', text: 'Passport, national ID, driver licence and any personal tax number are covered.' },
  { id: 'bank', text: 'Bank account, IBAN, card and payment details are covered.' },
  { id: 'location', text: 'No phone photo still carries its location: the intake tool removed it (check "metadata_removed" below says true for every photo).' },
  { id: 'permission', text: 'The company that owns these documents agreed, in writing, to their use for testing MARSA. Who and when are in batch.json.' },
  { id: 'no_model', text: 'You understand these files are never sent to an AI model or any outside service. Only the local OCR runs on them.' },
] as const;

const FieldValue = z.union([z.string().min(1), z.number()]);
export const TruthFile = z.object({
  schema: z.literal(1),
  doc_type: z.string().min(1),
  /** Languages printed on the document: a mixed document lists both. */
  languages: z.array(z.enum(['en', 'ar'])).min(1),
  capture: z.object({
    kind: z.enum(CAPTURE_KINDS),
    /** What makes it hard, free words from a short list: skew, blur, low_light, shadow, stamp_over_text, handwriting, fold, glare, cropped, multi_page. */
    difficulty: z.array(z.string().max(30)).default([]),
  }).strict(),
  /** The correct value of each field, as printed. Paths are the extraction catalogue's (parties.shipper_name, cargo.gross_weight_kg, cargo.containers[0].number). */
  fields: z.record(z.string().regex(/^[a-z_]+(\.[a-z_0-9[\]]+)+$/, 'a catalogue path such as parties.shipper_name'), FieldValue),
  /** The person marked this as one a careful reader would still flag for review (illegible, cut off). */
  expect_review: z.boolean().default(false),
  notes: z.string().max(500).optional(),
}).strict();
export type Truth = z.infer<typeof TruthFile>;

export const BatchFile = z.object({
  schema: z.literal(1),
  batch: z.string().regex(/^[a-z0-9][a-z0-9-]{1,40}$/),
  source: z.string().min(2).max(200),
  collected_by: z.string().min(2).max(100),
  collected_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  permission: z.object({ from: z.string().max(200).nullable(), on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable() }).strict(),
  /** Never anything but "never" while D-08 is open. */
  model_use: z.literal('never'),
  redaction: z.object({ checked: z.record(z.string(), z.boolean()), complete: z.boolean(), done_by: z.string().max(100).nullable(), done_on: z.string().nullable() }).strict(),
  files: z.array(z.object({
    id: z.string(), file: z.string(), sha256: z.string().length(64), bytes: z.number().int(), kind_guess: z.enum(CAPTURE_KINDS),
    metadata_removed: z.boolean(), orientation: z.number().int().min(1).max(8).nullable(), skew_deg: z.number().nullable(), width: z.number().int().nullable(), height: z.number().int().nullable(),
  }).strict()),
}).strict();
export type Batch = z.infer<typeof BatchFile>;

/** What blocks a batch from being measured. Empty means ready. */
export function batchProblems(b: Batch, truths: Map<string, Truth | null>): string[] {
  const out: string[] = [];
  for (const item of REDACTION_CHECKLIST) if (!b.redaction.checked[item.id]) out.push(`redaction not ticked: ${item.id}`);
  if (!b.redaction.complete) out.push('redaction.complete is false');
  if (!b.permission.from || !b.permission.on) out.push('permission: who agreed, and when, is missing');
  for (const f of b.files) {
    if (f.kind_guess !== 'digital_pdf' && /\.jpe?g$/i.test(f.file) && !f.metadata_removed) out.push(`${f.file}: photo metadata (location) not removed`);
    const t = truths.get(f.id);
    if (t === undefined) out.push(`${f.id}: no answer key (${f.id}.truth.json)`);
    else if (t === null) out.push(`${f.id}: answer key does not match the format`);
    else if (!Object.keys(t.fields).length) out.push(`${f.id}: answer key has no fields yet`);
  }
  return out;
}

// ── lossless metadata clean-up for JPEG (location lives in EXIF) ──

/** The EXIF orientation (1-8) of a JPEG, or null. */
export function jpegOrientation(b: Uint8Array): number | null {
  if (b[0] !== 0xff || b[1] !== 0xd8) return null;
  let i = 2;
  while (i + 4 < b.length && b[i] === 0xff) {
    const marker = b[i + 1]!;
    if (marker === 0xda || marker === 0xd9) break;
    const len = (b[i + 2]! << 8) | b[i + 3]!;
    if (marker === 0xe1 && Buffer.from(b.subarray(i + 4, i + 10)).toString('latin1') === 'Exif\0\0') {
      const t = i + 10; // TIFF header
      const le = b[t] === 0x49;
      const u16 = (o: number) => (le ? b[o]! | (b[o + 1]! << 8) : (b[o]! << 8) | b[o + 1]!);
      const u32 = (o: number) => (le ? (b[o]! | (b[o + 1]! << 8) | (b[o + 2]! << 16) | (b[o + 3]! << 24)) >>> 0 : ((b[o]! << 24) | (b[o + 1]! << 16) | (b[o + 2]! << 8) | b[o + 3]!) >>> 0);
      const ifd = t + u32(t + 4);
      const n = u16(ifd);
      for (let k = 0; k < n; k++) {
        const e = ifd + 2 + k * 12;
        if (u16(e) === 0x0112) { const v = u16(e + 8); return v >= 1 && v <= 8 ? v : null; }
      }
      return null;
    }
    i += 2 + len;
  }
  return null;
}

/**
 * Removes EXIF/XMP (APP1), IPTC (APP13) and comments from a JPEG without touching the picture (no re-encode), and puts back a minimal
 * EXIF that holds only the orientation, so a phone photo still opens the right way up. Returns the input unchanged if it is not a JPEG.
 */
export function stripJpegMetadata(b: Uint8Array): { bytes: Uint8Array; removed: boolean; orientation: number | null } {
  if (b[0] !== 0xff || b[1] !== 0xd8) return { bytes: b, removed: false, orientation: null };
  const orientation = jpegOrientation(b);
  const out: Buffer[] = [Buffer.from([0xff, 0xd8])];
  let i = 2; let removed = false;
  while (i + 4 <= b.length && b[i] === 0xff) {
    const marker = b[i + 1]!;
    if (marker === 0xda) break; // start of scan: the rest is picture data
    const len = (b[i + 2]! << 8) | b[i + 3]!;
    const seg = Buffer.from(b.subarray(i, i + 2 + len));
    if (marker === 0xe1 || marker === 0xed || marker === 0xfe) removed = true; else out.push(seg);
    i += 2 + len;
  }
  if (orientation && orientation !== 1) {
    // APP1: "Exif\0\0", big-endian TIFF, one IFD entry (Orientation, SHORT, 1, value).
    const tiff = Buffer.from([0x4d, 0x4d, 0, 0x2a, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, orientation, 0, 0, 0, 0, 0, 0]);
    const body = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiff]);
    const head = Buffer.from([0xff, 0xe1, ((body.length + 2) >> 8) & 255, (body.length + 2) & 255]);
    out.splice(1, 0, Buffer.concat([head, body]));
  }
  out.push(Buffer.from(b.subarray(i)));
  return { bytes: new Uint8Array(Buffer.concat(out)), removed, orientation };
}

export const sha256 = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');

// ── what MARSA read, as text ──

export const layoutText = (l: LayoutDoc): string => l.pages.flatMap((p) => [...p.blocks].sort((a, b) => a.line - b.line).map((x) => x.text)).join('\n');

/** Hints that personal data may still be in a file, found in what OCR read. A hint is a reason to look again, not proof either way. */
export function privacyHints(text: string): string[] {
  const hints: string[] = [];
  if (/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i.test(text)) hints.push('an email address');
  if (/(?:\+|00)\d[\d\s().-]{8,}\d/.test(text)) hints.push('a phone number');
  if (/\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]{3,4}){3,8}\b/.test(text)) hints.push('something shaped like an IBAN');
  for (const m of text.matchAll(/\b(?:\d[ -]?){13,19}\b/g)) { if (luhn(m[0].replace(/\D/g, ''))) { hints.push('a card-like number'); break; } }
  if (/\b(?:passport|iqama|national id|emirates id|qid)\b/i.test(text)) hints.push('the word passport / ID');
  return hints;
}
function luhn(d: string): boolean {
  if (d.length < 13 || d.length > 19) return false;
  let sum = 0;
  for (let i = 0; i < d.length; i++) { let n = Number(d[d.length - 1 - i]); if (i % 2) { n *= 2; if (n > 9) n -= 9; } sum += n; }
  return sum % 10 === 0;
}

// ── scoring: is the value that is printed on the page present in what OCR read? (OCR quality, no model involved) ──

const ARABIC_DIGITS = '٠١٢٣٤٥٦٧٨٩';
const latinDigits = (s: string) => s.replace(/[٠-٩]/g, (c) => String(ARABIC_DIGITS.indexOf(c))).replace(/[۰-۹]/g, (c) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(c)));
const squash = (s: string) => latinDigits(s.replace(/[\u066B\u066C]/g, '')).toUpperCase().replace(/[^A-Z0-9\u0600-\u06FF]/g, '');
// OCR mixes up look-alikes; a value counts as read if it matches after folding them, which is how a person would still recognise it.
const fold = (s: string) => squash(s).replace(/O/g, '0').replace(/[IL]/g, '1').replace(/S/g, '5').replace(/B/g, '8');

/** Edit distance, capped: cheap enough for values of a few dozen characters. */
export function editDistance(a: string, b: string, cap = 6): number {
  if (Math.abs(a.length - b.length) > cap) return cap + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length]!;
}

export type Found = 'exact' | 'near' | 'missing';

/** Was `expected` read? exact: present as printed (ignoring case, spacing, punctuation, digit script); near: present within a small edit distance (a person would still read it); missing. */
export function valueRead(expected: string | number, text: string): Found {
  const want = squash(String(expected));
  if (!want) return 'missing';
  const hay = squash(text);
  if (hay.includes(want)) return 'exact';
  const fw = fold(String(expected)); const fh = fold(text);
  if (fh.includes(fw)) return 'near';
  if (fw.length >= 6) {
    const allowed = Math.max(1, Math.floor(fw.length / 8));
    for (let i = 0; i + fw.length - allowed <= fh.length; i++) {
      for (const len of [fw.length - allowed, fw.length, fw.length + allowed]) {
        if (len > 0 && editDistance(fw, fh.slice(i, i + len), allowed) <= allowed) return 'near';
      }
    }
  }
  return 'missing';
}

export interface DocScore { id: string; kind: CaptureKind; languages: string[]; difficulty: string[]; fields: Record<string, Found> }
export interface Rate { exact: number; near: number; total: number }
export interface RealSummary { overall: Rate; byKind: Record<string, Rate>; byLanguage: Record<string, Rate>; byDifficulty: Record<string, Rate>; byField: Record<string, Rate>; docs: number }

export function scoreDocument(truth: Truth, text: string, id: string): DocScore {
  return { id, kind: truth.capture.kind, languages: truth.languages, difficulty: truth.capture.difficulty, fields: Object.fromEntries(Object.entries(truth.fields).map(([p, v]) => [p, valueRead(v, text)])) };
}

export function summariseReal(scores: DocScore[]): RealSummary {
  const blank = (): Rate => ({ exact: 0, near: 0, total: 0 });
  const add = (r: Rate, f: Found) => { r.total++; if (f === 'exact') r.exact++; else if (f === 'near') r.near++; };
  const s: RealSummary = { overall: blank(), byKind: {}, byLanguage: {}, byDifficulty: {}, byField: {}, docs: scores.length };
  for (const d of scores) for (const [path, f] of Object.entries(d.fields)) {
    add(s.overall, f);
    add((s.byKind[d.kind] ??= blank()), f);
    for (const l of d.languages) add((s.byLanguage[l] ??= blank()), f);
    for (const x of d.difficulty) add((s.byDifficulty[x] ??= blank()), f);
    add((s.byField[path.replace(/\[\d+\]/g, '[]')] ??= blank()), f);
  }
  return s;
}
export const rate = (r: Rate) => (r.total ? `${((100 * (r.exact + r.near)) / r.total).toFixed(0)}% (${r.exact} exact, ${r.near} near, ${r.total - r.exact - r.near} missing of ${r.total})` : 'n/a');
