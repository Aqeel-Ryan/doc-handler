import type { Tx } from '@spot/db';
import type { JsonReader } from '@spot/kernel';
import type { ImageReadFile, ImageReadResult, PartnerReplyRead, QuoteReaderContext } from '@spot/sourcing';
import { askedFor, figuresIn, groundModelRead, type ModelQuote } from '@spot/sourcing/quote';
import { imageReadState, noteExtraImages, type ReadPass } from './cap.ts';
import { quoteArithmetic, quoteReadingsDiffer, TWO_READINGS_KEY } from './checks.ts';
import { VISION_READ_TASK, VISION_SECOND_TASK } from './limits.ts';
import { capMessage, FROM_IMAGE_EVIDENCE, type Lang } from './messages.ts';
import { VISION_QUOTE_INSTRUCTIONS, VISION_QUOTE_SECOND_INSTRUCTIONS, VISION_QUOTE_SCHEMA, VisionQuoteZ, type VisionQuote } from './model.ts';
import { groundTables } from './tables.ts';
import { prepareImages, type FileRead, type Prepared, type VisionAttachment } from './prepare.ts';
import { OCR_SPELLED_KEY, ocrSpelledFields, pageTextBlock, PLACEHOLDER_LEFT, placeholderLeftIn, taskImages } from './task-files.ts';

export interface VisionContext extends QuoteReaderContext {
  /** When given, the company's daily cap is checked BEFORE the call (each image or PDF page is one read) and the extra images are counted after it. */
  cap?: { tx: Tx; now: Date; language?: Lang };
}
export type Unreadable = { kind: 'unreadable'; reason: string };
export type Capped = { kind: 'capped'; message: string };
/** What a reading of page images gives: a quote, options or a decline (each marked readFromImage, confidence 'unsure'), or why there is no reading. */
export type VisionResult = Exclude<PartnerReplyRead, null> | Unreadable | Capped;
export interface VisionReadResult { result: VisionResult; notes: string[]; files: FileRead[]; /** Images plus PDF pages sent (what the cap counts); 0 when no call was made. */ reads: number; /** The call itself failed (an API error), as distinct from the model not being able to read the image. */ failed: boolean }

const sentences = (m: VisionQuote): string[] => [
  ...[...m.options, ...m.breaks].flatMap((o) => [o.header_evidence, o.row_origin, o.row_destination, o.row_equipment]),
  m.price_evidence, m.min_evidence, m.transit_evidence, m.etd_evidence, m.valid_evidence, m.carrier_evidence, m.routing_evidence, m.coverage_text,
  ...m.breaks.map((b) => b.evidence), ...m.charges.map((c) => c.evidence), ...m.options.map((o) => o.evidence), ...m.warnings, ...m.not_included, m.conditions,
].filter((s) => s && s.trim());

/** The text the checks run against: the model's own transcribed sentences, one per line. There is no other text. */
export const transcriptionOf = (m: VisionQuote): string => [...new Set(sentences(m))].join('\n');

const unreadable = (reason: string, files: FileRead[], notes: string[] = [], reads = 0, failed = false): VisionReadResult => ({ result: { kind: 'unreadable', reason }, notes, files, reads, failed });

/** Names go to the model as data: no line breaks, a short length. */
const nameOf = (n: string) => Array.from(n).map((c) => (c.charCodeAt(0) < 32 ? ' ' : c)).join('').slice(0, 80);

/**
 * ONE vision call per mail: every prepared image and PDF of the mail goes in one request, in order, with the partner-quote fields. The model transcribes; the code then runs the checks that
 * can run with no source text (the same checks as the text reader, run against the model's own transcribed sentences) plus: the price must be a figure in the model's transcribed price sentence.
 * A reading is never trusted: it is marked readFromImage, confidence 'unsure', and cannot be chosen until a person confirms the figures.
 */
export async function readPartnerQuoteFromImagesDetailed(input: Prepared | VisionAttachment[], reader: JsonReader | null, ctx: VisionContext, o: { /** 'second': the second, independent reading (round 4.0): its own task, prompt and cap. */ pass?: ReadPass } = {}): Promise<VisionReadResult> {
  const pass: ReadPass = o.pass ?? 'first';
  const prepared = Array.isArray(input) ? await prepareImages(input, { textPdfs: 'send' }) : input;   // round 5.1b: a partner's text PDF is read as text (rebuilt tables), not left
  const { files, results } = prepared;
  if (!files.length) return unreadable(results.find((r) => r.status === 'not_read')?.reason ?? 'there is no image or scanned page to read', results);
  if (!reader) return unreadable('the model is not connected, so images cannot be read', results);
  const reads = prepared.reads;
  if (ctx.cap) {
    const st = await imageReadState(ctx.cap.tx, ctx.cap.now, pass);
    if (st.limit <= 0 || reads > st.remaining) {
      const message = capMessage(ctx.cap.language);
      return { result: { kind: 'capped', message }, notes: [message], files: results.map((r) => (r.status === 'read' ? { ...r, status: 'not_read' as const, reason: `not read: ${capMessage('en')}` } : r)), reads: 0, failed: false };
    }
  }
  const order = files.map((f, i) => `${i + 1}. ${nameOf(f.filename)} (${f.kind === 'pdf' ? `${f.pages} page${f.pages === 1 ? '' : 's'}` : 'image'})`).join('\n');
  const text = `${askedFor(ctx)}The files below are attached in this order; the names are labels only:\n${order}\nRead them together as one reply.${pageTextBlock(files)}`;   // round 4.1: the text pages of a PDF, as text
  const before = reader.failures ?? 0;
  const calls0 = (reader as { usage?: { calls: number } }).usage?.calls;
  let threw = false;
  const raw = await reader.readJson({
    name: pass === 'second' ? VISION_SECOND_TASK : VISION_READ_TASK, instructions: pass === 'second' ? VISION_QUOTE_SECOND_INSTRUCTIONS : VISION_QUOTE_INSTRUCTIONS, schema: VISION_QUOTE_SCHEMA, text, maxTokens: 8000,
    images: taskImages(files),   // round 4.1: photos and rendered PDF pages; no PDF document
  }).catch(() => { threw = true; return null; });
  const failed = threw || (reader.failures ?? 0) > before;
  const live = failed || calls0 === undefined || ((reader as { usage?: { calls: number } }).usage?.calls ?? 0) > calls0;
  if (ctx.cap && live) await noteExtraImages(ctx.cap.tx, reads, 'vision', failed ? 'failed' : 'ok', ctx.cap.now, pass);
  const asRead = (r: FileRead): FileRead => r;
  if (failed) return unreadable('the reading service did not answer, so the image was not read', results.map(asRead), ['The image reading failed.'], reads, true);
  if (placeholderLeftIn(raw)) return unreadable(PLACEHOLDER_LEFT, results, ['The image reading held a name placeholder: it was not used.'], reads);   // round 4.1: the door of an image reading
  const parsed = VisionQuoteZ.safeParse(raw);
  if (!parsed.success) return unreadable('the model gave no usable reading of the image', results, ['The model gave no usable answer.'], reads);
  const m = parsed.data;
  if (!m.legible) return unreadable(m.legibility_note.trim() || 'the image is not clear enough to read', results, [], reads);

  const T = transcriptionOf(m);
  const notes: string[] = [];
  // the price must be a figure of the model's own transcribed price sentence (a figure found only in another sentence is not enough)
  if (m.outcome === 'quote' && !m.breaks.length && m.unit_amount > 0 && !figuresIn(m.price_evidence).some((x) => Math.abs(x - m.unit_amount) < 0.006)) {
    const why = `The rate read from the image (${m.unit_amount}) is not a figure in the line the model transcribed for it (“${m.price_evidence.slice(0, 160)}”): nothing was taken, a person reads the image.`;
    return { result: { kind: 'options', options: [], read_by: 'model', reason: 'needs_person', why, readFromImage: true, evidence: { from_image: FROM_IMAGE_EVIDENCE, ...(m.price_evidence ? { price: m.price_evidence } : {}) } }, notes: [why], files: results, reads, failed: false };
  }
  const g = groundTables(m, T, ctx) ?? groundModelRead(m as ModelQuote, T, ctx, null, () => null);
  notes.push(...g.notes);
  if (!g.read) return unreadable(g.notes.join(' ') || 'no price could be found in the image', results, notes, reads);
  const r = g.read;
  // round 4.1, the owner's ruling: a carrier or note holding a name restored from the local reader's own spelling is named in the evidence (the price is confirmed by a person, as every image price)
  const spelled = (q: object): Record<string, string> => { const f = ocrSpelledFields(q as Record<string, unknown>, ['carrier', 'notes'], raw); return f.length ? { [OCR_SPELLED_KEY]: f.join(',') } : {}; };
  const marked: Exclude<PartnerReplyRead, null> =
    r.kind === 'quote' ? { ...r, readFromImage: true, confidence: 'unsure', read_by: 'model', evidence: { ...r.evidence, from_image: FROM_IMAGE_EVIDENCE, ...spelled(r) } }
    : r.kind === 'options' ? { ...r, readFromImage: true, evidence: { ...(r.evidence ?? {}), from_image: FROM_IMAGE_EVIDENCE } }
    : { ...r, readFromImage: true };
  return { result: marked, notes, files: results, reads, failed: false };
}

/** The harness's entry: the reading itself (a quote / options / declined marked readFromImage, or {kind:'unreadable', reason} or {kind:'capped', message}). */
export async function readPartnerQuoteFromImages(input: Prepared | VisionAttachment[], reader: JsonReader | null, ctx: VisionContext): Promise<VisionResult> {
  return (await readPartnerQuoteFromImagesDetailed(input, reader, ctx)).result;
}

/**
 * THE SECOND READING of a partner's image price (round 4.0; LEARNING.md 3.7 "Two readings: check"): when the first reading gave ONE price whose rate is not already proved by arithmetic (rule 7 (b)), the same
 * images are read again by a second, independent call (task vision-read-second, prompt vision-read-quote-second, its own daily cap) and the figures the panel shows are compared. The quote keeps the FIRST
 * reading's values whatever the second says: only the names of the fields that differ are kept (evidence key two_readings; 'agree' when none). No second reading (capped, failed, no single price): no mark.
 */
export async function secondReadingOfQuote(prepared: Prepared, reader: JsonReader | null, ctx: VisionContext, first: VisionReadResult): Promise<VisionReadResult> {
  if (first.result.kind !== 'quote' || !reader) return first;
  if (quoteArithmetic(first.result).rate) return first;   // already confirmed by arithmetic: no second reading (saves most of the cost, LEARNING.md 3.7)
  const second = await readPartnerQuoteFromImagesDetailed(prepared, reader, ctx, { pass: 'second' });
  const differ = quoteReadingsDiffer(first.result, second);
  if (differ === null) return first;
  return { ...first, result: { ...first.result, evidence: { ...first.result.evidence, [TWO_READINGS_KEY]: differ.length ? differ.join(',') : 'agree' } } };
}

/**
 * What the reply service calls (injected as ReplyDeps.readImages): prepares the files, checks the cap, makes the one call and says what became of every file.
 * Build it with a reader: `readImages: makeReadImages(reader)`.
 */
export const makeReadImages = (reader: JsonReader | null, language: Lang = 'en') => async (tx: Tx, files: ImageReadFile[], ctx: QuoteReaderContext, o: { now: Date }): Promise<ImageReadResult> => {
  const prepared = await prepareImages(files.map((f) => ({ id: f.id, filename: f.filename, mime: f.mime, bytes: f.bytes })), { textPdfs: 'send' });
  const fileResults = (rs: FileRead[]) => rs.map((r) => ({ id: r.id, filename: r.filename, status: r.status, reason: r.reason }));
  if (!prepared.files.length) {
    const bad = prepared.results.filter((r) => r.status === 'not_read');
    return bad.length ? { kind: 'unreadable', reason: bad.map((r) => `${r.filename}: ${r.reason}`).join('; '), files: fileResults(prepared.results), notes: [] } : { kind: 'none', files: fileResults(prepared.results), notes: [] };
  }
  const vctx: VisionContext = { ...ctx, cap: { tx, now: o.now, language } };
  const d = await secondReadingOfQuote(prepared, reader, vctx, await readPartnerQuoteFromImagesDetailed(prepared, reader, vctx));
  const out = fileResults(d.files);
  const failReason = (reason: string) => out.map((f) => (f.status === 'read' ? { ...f, status: 'not_read' as const, reason: `not read: ${reason}` } : f));
  if (d.result.kind === 'capped') return { kind: 'capped', message: d.result.message, files: out, notes: d.notes };
  if (d.result.kind === 'unreadable') return { kind: 'unreadable', reason: d.result.reason, files: failReason(d.result.reason), notes: d.notes };
  return { kind: 'read', read: d.result, files: out, notes: d.notes };
};
