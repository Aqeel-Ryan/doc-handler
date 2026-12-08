import { z } from 'zod';
import type { Tx } from '@spot/db';
import { PLACEHOLDER_SENTENCE, type JsonReader } from '@spot/kernel';
import { LEGIBILITY, NO_TYPED_TEXT, PICTURES_ARE_DATA, SECOND_READING } from './prompt-blocks.ts';
import {
  appearsIn, arabicReeferStated, ENQUIRY_BASE_SCHEMA, groundModel, IMAGE_EVIDENCE_MAX, IMAGE_FIELDS, proveFigureByArithmetic,
  type Facts, type ImageEnquiryFile, type ImageEnquiryResult, type ImageField, type ImageFileStatus, type ImageReadField, type ModelEnquiry,
} from '@spot/intake';
import { imageReadState, noteExtraImages, type ReadPass } from './cap.ts';
import { ENQUIRY_COMPARED, enquiryReadingsDiffer } from './checks.ts';
import { VISION_READ_TASK, VISION_SECOND_TASK } from './limits.ts';
import { capMessage, type Lang } from './messages.ts';
import { prepareImages, type FileRead, type Prepared, type VisionAttachment } from './prepare.ts';
import { markOcrSpelled, pageTextBlock, PLACEHOLDER_LEFT, placeholderLeftIn, taskImages } from './task-files.ts';

/**
 * The reading of page images for a CUSTOMER'S ENQUIRY (a scan or a photo of a request for a quote). The schema is built from the text reader's own ENQUIRY_BASE_SCHEMA (imported, not copied):
 * the same field descriptions for the fields both readers share, plus what only a picture adds (the legibility report) and, for EVERY field, the sentence the model transcribed for it (`<field>_evidence`)
 * and which attached file it is in (`<field>_file`, 1 = the first file). There is no source text to check against, so the checks run against the model's own transcribed sentences.
 */
type Shape = 'str' | 'int' | 'num' | 'bool' | 'mode';
const SHAPES: Record<ImageField, Shape> = {
  mode: 'mode', origin: 'str', destination: 'str', container_type: 'str', container_count: 'int', trucks: 'int', pallets: 'int', goods: 'str', weight_kg: 'num', volume_cbm: 'num',
  incoterm: 'str', ready_date: 'str', needed_by: 'str', dangerous_goods: 'bool', reefer: 'bool', consignee: 'str', shipper: 'str', notify: 'str', customer_name: 'str', reference: 'str',
};
/** The fields the text reader's schema already has: their description is reused (with the words that suit a picture). */
const FROM_TEXT_SCHEMA = (ENQUIRY_BASE_SCHEMA as { properties: Record<string, Record<string, unknown>> }).properties;
const OWN: Partial<Record<ImageField, Record<string, unknown>>> = {
  dangerous_goods: { type: 'boolean', description: 'true only when the image says the cargo is dangerous goods (DG, IMO, hazardous, a UN number, a class); false otherwise' },
  reefer: { type: 'boolean', description: 'true only when the image says the cargo is refrigerated or temperature controlled (reefer, chilled, frozen); false otherwise' },
  consignee: { type: 'string', description: 'the consignee (receiver) as printed, when the image names one; empty otherwise' },
  shipper: { type: 'string', description: 'the shipper (exporter) as printed, when the image names one; empty otherwise' },
  notify: { type: 'string', description: 'the notify party as printed, when the image names one; empty otherwise' },
  reference: { type: 'string', description: 'the customer\'s own reference or enquiry number as printed; empty when none' },
};
const shapeOf = (f: ImageField): Record<string, unknown> => {
  const base = OWN[f] ?? { ...(FROM_TEXT_SCHEMA[f] ?? { type: 'string', description: f }) };
  return { ...base, description: `${String(base.description ?? f).replace(/mail/gi, 'image')} (as you SEE it in the image)` };
};

const properties: Record<string, unknown> = {
  legible: { type: 'boolean', description: 'false when the image cannot be read reliably: blurred, cut off, too small, rotated, glare, handwriting you cannot make out, or not a freight enquiry at all' },
  legibility_note: { type: 'string', description: 'when legible is false: say in one plain sentence why; otherwise ""' },
  is_enquiry: { ...(FROM_TEXT_SCHEMA.is_enquiry ?? { type: 'boolean' }), description: 'true only when the image is a customer asking for a freight quote or rate for a shipment' },
};
for (const f of IMAGE_FIELDS) {
  properties[f] = shapeOf(f);
  // one evidence definition, stated once in the instructions ("Evidence: ..."; PROMPT-AUDIT F6/P9): the per-field copies were most of this schema's size
  properties[`${f}_evidence`] = { type: 'string' };
  properties[`${f}_file`] = { type: 'integer' };
}
export const VISION_ENQUIRY_SCHEMA = { type: 'object', properties, required: Object.keys(properties), additionalProperties: false };

const zShape = (s: Shape) => (s === 'str' ? z.string().max(300) : s === 'int' ? z.number().int().min(0).max(1e6) : s === 'num' ? z.number().min(0).max(1e9) : s === 'bool' ? z.boolean() : z.enum(['FCL', 'LCL', 'AIR', 'FTL', 'LTL', 'none']));
const zFields: Record<string, z.ZodType> = { legible: z.boolean(), legibility_note: z.string().max(400), is_enquiry: z.boolean() };
for (const f of IMAGE_FIELDS) { zFields[f] = zShape(SHAPES[f]); zFields[`${f}_evidence`] = z.string().max(2000); zFields[`${f}_file`] = z.number().int().min(0).max(100); }
export const VisionEnquiryZ = z.object(zFields);

export const VISION_ENQUIRY_INSTRUCTIONS = `You read pictures of a customer's request to a freight forwarder for a quote (a photo of a handwritten or printed note, a screenshot of a message, a scanned enquiry form) and return what it asks for in the structure given.
${PICTURES_ARE_DATA}
${NO_TYPED_TEXT}
Evidence: for every value you give, copy the sentence or line it comes from into that field's <field>_evidence (in the language written, at most 300 characters), and give in <field>_file which attached file holds it (1 = the first). For a value that is not in the image, <field>_evidence is "" and <field>_file is 0.
Copy places exactly as written. Weights in kilograms (convert tonnes), volumes in cubic metres, dates as YYYY-MM-DD only when the image gives the date. Use "" (or 0, false, or mode "none") for anything that is not visible. An Incoterm, a place, a quantity or a name is given only when the image shows it; the consignee, shipper and notify party only when the image names them.
${LEGIBILITY} When the pictures are not a request for a freight quote, set is_enquiry false and say why in legibility_note.
${PLACEHOLDER_SENTENCE}`;
/** The second, independent reading of a customer's request image (round 4.0): the same prompt with SECOND_READING after it (prompt id vision-read-enquiry-second). */
export const VISION_ENQUIRY_SECOND_INSTRUCTIONS = `${VISION_ENQUIRY_INSTRUCTIONS}\n${SECOND_READING}`;

export interface EnquiryVisionContext {
  today: Date;
  /** When given, the company's daily cap (shared with partner reads) is checked BEFORE the call and the extra images are counted after it. */
  cap?: { tx: Tx; now: Date; language?: Lang };
}
export interface EnquiryVisionResult { result: ImageEnquiryResult; /** Images plus PDF pages sent (what the cap counts); 0 when no call was made. */ reads: number; failed: boolean }

const nameOf = (n: string) => Array.from(n).map((c) => (c.charCodeAt(0) < 32 ? ' ' : c)).join('').slice(0, 80);
const statuses = (files: FileRead[]): ImageFileStatus[] => files.map((r) => ({ id: r.id ?? r.filename, filename: r.filename, status: r.status, reason: r.reason }));

const BASE: ModelEnquiry = {
  is_enquiry: true, customer_name: '', mode: 'none', origin: '', destination: '', goods: '', container_type: '', container_count: 0, trucks: 0, truck_type: '', pallets: 0, pieces: 0,
  weight_kg: 0, volume_cbm: 0, incoterm: '', ready_date: '', needed_by: '', transshipment: 'none', via_hub: '', confidence: 'unsure', unsure_fields: [],
};
/** The model's key of each field that the text reader's grounding (groundModel) checks, and the fact it fills. */
const TEXT_CHECKED: Partial<Record<ImageField, { key: keyof ModelEnquiry; fact: keyof Facts }>> = {
  mode: { key: 'mode', fact: 'mode' }, origin: { key: 'origin', fact: 'originText' }, destination: { key: 'destination', fact: 'destText' }, container_type: { key: 'container_type', fact: 'containerType' },
  container_count: { key: 'container_count', fact: 'containerCount' }, trucks: { key: 'trucks', fact: 'trucks' }, pallets: { key: 'pallets', fact: 'pallets' }, goods: { key: 'goods', fact: 'goods' },
  weight_kg: { key: 'weight_kg', fact: 'weightKg' }, volume_cbm: { key: 'volume_cbm', fact: 'volumeCbm' }, incoterm: { key: 'incoterm', fact: 'incoterm' },
  ready_date: { key: 'ready_date', fact: 'readyDate' }, needed_by: { key: 'needed_by', fact: 'neededBy' }, customer_name: { key: 'customer_name', fact: 'customerName' },
};
const DANGEROUS = /dangerous|hazard|\bdgr?\b|\bimo\b|\bun\s?\d{4}\b|\bclass\s?[1-9]\b|flammable|corrosive|toxic|explosive|خطر|خطرة/i;
const REEFER = /reefer|refrigerat|chilled|frozen|temperature|cold\s*chain|°\s?[cf]\b|مبرد|مبردة|تبريد|مجمد/i;
const unset = (v: unknown) => v === '' || v === 0 || v === false || v === 'none' || v === undefined || v === null;

/**
 * Code checks that run with no source text, against each field's OWN transcribed sentence: a place must appear in it, a number must be a figure in it, an Incoterm must be a known code and appear in it,
 * a date must parse out of it. A value that fails is DROPPED, never corrected. Returns the checked facts, the fields and the notes about what was dropped.
 */
export function groundImageRead(m: z.infer<typeof VisionEnquiryZ>, files: Array<{ id: string; filename: string }>, today: Date) {
  const raw = m as Record<string, unknown>;
  const facts: Partial<Facts> = {};
  const fields: ImageReadField[] = [];
  const notes: string[] = [];
  const parties: Array<{ role: 'consignee' | 'shipper' | 'notify'; name: string }> = [];
  let dangerousGoods = false, reefer = false;
  const used = new Set<string>();
  for (const f of IMAGE_FIELDS) {
    const value = raw[f];
    if (unset(value)) continue;
    const evidence = String(raw[`${f}_evidence`] ?? '').replace(/\s+/g, ' ').trim().slice(0, IMAGE_EVIDENCE_MAX);
    const drop = (why: string) => { notes.push(`${f.replace(/_/g, ' ')} “${String(value).slice(0, 60)}” was dropped: ${why}.`); };
    if (!evidence) { drop('the model gave no sentence from the image for it'); continue; }
    let kept: string | number | boolean | null = null;
    const spec = TEXT_CHECKED[f];
    if (spec) {
      const got = groundModel({ ...BASE, [spec.key]: value } as ModelEnquiry, evidence, today);
      const v = got[spec.fact];
      if (v === undefined || v === null || v === '') { drop('it is not in the sentence the model transcribed for it'); continue; }
      Object.assign(facts, f === 'container_type' ? { containerType: got.containerType, containerSize: got.containerSize } : { [spec.fact]: v });
      kept = v as string | number;
    } else if (f === 'dangerous_goods') { if (!DANGEROUS.test(evidence)) { drop('the sentence does not say so'); continue; } dangerousGoods = true; kept = true; }
    else if (f === 'reefer') { if (!REEFER.test(evidence) && !arabicReeferStated(evidence)) { drop('the sentence does not say so'); continue; } reefer = true; kept = true; }
    else {   // a party's name or the customer's reference: it must be in its sentence
      const s = String(value).trim();
      if (!appearsIn(s, evidence)) { drop('it is not in the sentence the model transcribed for it'); continue; }
      kept = s;
      if (f === 'consignee' || f === 'shipper' || f === 'notify') parties.push({ role: f, name: s.slice(0, 200) });
      else facts.customerRef = s.slice(0, 120);
    }
    const idx = Number(raw[`${f}_file`] ?? 0);
    const file = idx >= 1 && idx <= files.length ? files[idx - 1]! : files.length === 1 ? files[0]! : null;
    fields.push({ name: f, value: kept, evidence, attachmentId: file?.id ?? null, filename: file?.filename ?? null });
    used.add(evidence);
  }
  return { facts, fields, parties, dangerousGoods, reefer, evidenceText: [...used].join('\n'), notes };
}

const unreadable = (reason: string, files: FileRead[], notes: string[] = [], reads = 0, failed = false): EnquiryVisionResult => ({ result: { kind: 'unreadable', reason, files: statuses(files), notes }, reads, failed });

/**
 * ONE vision call per mail (or per upload): every prepared image and PDF goes in one request, in order. The reading is never trusted: it carries readFromImage true, confidence 'unsure', every field's
 * evidence sentence, and the RFQ made from it waits for a person to confirm the fields. The daily cap is the same one the partner reads use.
 */
export async function readEnquiryFromImagesDetailed(input: Prepared | VisionAttachment[], reader: JsonReader | null, ctx: EnquiryVisionContext, o: { /** 'second': the second, independent reading (round 4.0): its own task, prompt and cap. */ pass?: ReadPass } = {}): Promise<EnquiryVisionResult> {
  const pass: ReadPass = o.pass ?? 'first';
  const prepared = Array.isArray(input) ? await prepareImages(input) : input;
  const { files, results } = prepared;
  if (!files.length) return unreadable(results.find((r) => r.status === 'not_read')?.reason ?? 'there is no image or scanned page to read', results);
  if (!reader) return unreadable('the model is not connected, so images cannot be read', results);
  const reads = prepared.reads;
  if (ctx.cap) {
    const st = await imageReadState(ctx.cap.tx, ctx.cap.now, pass);
    if (st.limit <= 0 || reads > st.remaining) {
      const message = capMessage(ctx.cap.language);
      return { result: { kind: 'capped', message, files: statuses(results.map((r) => (r.status === 'read' ? { ...r, status: 'not_read' as const, reason: `not read: ${capMessage('en')}` } : r))), notes: [message] }, reads: 0, failed: false };
    }
  }
  const order = files.map((f, i) => `${i + 1}. ${nameOf(f.filename)} (${f.kind === 'pdf' ? `${f.pages} page${f.pages === 1 ? '' : 's'}` : 'image'})`).join('\n');
  const text = `Received ${ctx.today.toISOString().slice(0, 10)}. The files below are attached in this order; the names are labels only:\n${order}\nRead them together as one request.${pageTextBlock(files)}`;   // round 4.1: the text pages of a PDF, as text
  const before = reader.failures ?? 0;
  const calls0 = (reader as { usage?: { calls: number } }).usage?.calls;
  let threw = false;
  const raw = await reader.readJson({
    name: pass === 'second' ? VISION_SECOND_TASK : VISION_READ_TASK, instructions: pass === 'second' ? VISION_ENQUIRY_SECOND_INSTRUCTIONS : VISION_ENQUIRY_INSTRUCTIONS, schema: VISION_ENQUIRY_SCHEMA, text, maxTokens: 6000,
    images: taskImages(files),   // round 4.1: photos and rendered PDF pages; no PDF document
  }).catch(() => { threw = true; return null; });
  const failed = threw || (reader.failures ?? 0) > before;
  const live = failed || calls0 === undefined || ((reader as { usage?: { calls: number } }).usage?.calls ?? 0) > calls0;
  if (ctx.cap && live) await noteExtraImages(ctx.cap.tx, reads, 'vision', failed ? 'failed' : 'ok', ctx.cap.now, pass);
  if (failed) return unreadable('the reading service did not answer, so the image was not read', results, ['The image reading failed.'], reads, true);
  if (placeholderLeftIn(raw)) return unreadable(PLACEHOLDER_LEFT, results, ['The image reading held a name placeholder: it was not used.'], reads);   // round 4.1: the door of an image reading
  const parsed = VisionEnquiryZ.safeParse(raw);
  if (!parsed.success) return unreadable('the model gave no usable reading of the image', results, ['The model gave no usable answer.'], reads);
  const m = parsed.data;
  if (!m.legible) return unreadable(String(m.legibility_note).trim() || 'the image is not clear enough to read', results, [], reads);
  if (!m.is_enquiry) return unreadable(String(m.legibility_note).trim() || 'the image does not read as a request for a freight quote', results, [], reads);
  const g = groundImageRead(m, files.map((f) => ({ id: f.id ?? f.filename, filename: f.filename })), ctx.today);
  // round 4.1, the owner's ruling: a name restored from the local reader's own spelling is marked as such (it is confirmed by the person like every image reading)
  g.fields = markOcrSpelled(g.fields, raw, 'value'); g.parties = markOcrSpelled(g.parties, raw, 'name');
  if (!g.fields.length) return unreadable(g.notes.join(' ') || 'nothing in the image could be read as part of a freight request', results, g.notes, reads);
  return {
    result: { kind: 'read', read: { facts: g.facts, dangerousGoods: g.dangerousGoods, reefer: g.reefer, parties: g.parties, evidenceText: g.evidenceText, fields: g.fields, readFromImage: true, confidence: 'unsure' }, files: statuses(results), notes: g.notes },
    reads, failed: false,
  };
}

/** The harness's entry: the reading itself (marked readFromImage, confidence 'unsure', every field with its evidence) or {kind:'unreadable', reason} / {kind:'capped', message}. */
export async function readEnquiryFromImages(input: Prepared | VisionAttachment[], reader: JsonReader | null, ctx: EnquiryVisionContext): Promise<ImageEnquiryResult> {
  return (await readEnquiryFromImagesDetailed(input, reader, ctx)).result;
}

/**
 * THE SECOND READING of a customer's request image (round 4.0; LEARNING.md 3.7 "Two readings: check"): when the first reading has a figure (a count, the weight, the volume, a date) that is not already proved by
 * arithmetic inside its own sentence (rule 7 (b)), the same images are read again by a second, independent call (task vision-read-second, prompt vision-read-enquiry-second, its own daily cap) and each figure
 * is compared. A figure the two give otherwise is marked readings 'differ' ("Two readings differ"); its value stays the FIRST reading's, nothing is picked. No second reading (capped, failed, no usable answer): no mark.
 */
export async function secondReadingOfEnquiry(prepared: Prepared, reader: JsonReader | null, ctx: EnquiryVisionContext, first: EnquiryVisionResult): Promise<EnquiryVisionResult> {
  if (first.result.kind !== 'read' || !reader) return first;
  const open = first.result.read.fields.filter((f) => (ENQUIRY_COMPARED as readonly string[]).includes(f.name) && !proveFigureByArithmetic(f.name, f.value, f.evidence));
  if (!open.length) return first;
  const differ = enquiryReadingsDiffer(open, await readEnquiryFromImagesDetailed(prepared, reader, ctx, { pass: 'second' }));
  if (!differ?.length) return first;
  const read = first.result.read;
  return { ...first, result: { ...first.result, read: { ...read, fields: read.fields.map((f) => (differ.includes(f.name) ? { ...f, readings: 'differ' as const } : f)) } } };
}

/** What the inbound intake and the API call (injected as ReadEnquiryImages): `readEnquiryImages: makeReadEnquiryImages(reader)`. Prepares the files, checks the shared cap, makes the one call. */
export const makeReadEnquiryImages = (reader: JsonReader | null, language: Lang = 'en') => async (tx: Tx, files: ImageEnquiryFile[], ctx: { today: Date }, o: { now: Date }): Promise<ImageEnquiryResult> => {
  const prepared = await prepareImages(files.map((f) => ({ id: f.id, filename: f.filename, mime: f.mime, bytes: f.bytes })));
  if (!prepared.files.length) {
    const bad = prepared.results.filter((r) => r.status === 'not_read');
    return bad.length ? { kind: 'unreadable', reason: bad.map((r) => `${r.filename}: ${r.reason}`).join('; '), files: statuses(prepared.results), notes: [] } : { kind: 'none', files: statuses(prepared.results), notes: [] };
  }
  const vctx: EnquiryVisionContext = { today: ctx.today, cap: { tx, now: o.now, language } };
  const d = await secondReadingOfEnquiry(prepared, reader, vctx, await readEnquiryFromImagesDetailed(prepared, reader, vctx));
  return d.result;
};
