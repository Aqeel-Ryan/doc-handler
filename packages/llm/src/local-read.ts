import { createHash } from 'node:crypto';
import { exactPlaceholdersIn, type AvoidBox, type JsonTaskImage, type LabeledBox, type LabelFit, type LocalImageStep, type OcrWord, type PixelBox } from '@spot/kernel';
import type { Dictionary } from './shield/dictionary.ts';
import { currentTenant } from './usage.ts';
import { shieldText, type ShieldClass, type ShieldRule } from './shield/shield.ts';

/**
 * THE LOCAL READING OF AN IMAGE, inside the gateway (decision 70, round 4.1; NAME-SHIELD.md section 18). For each image of a call: the installed local step (Tesseract in @spot/vision) gives the
 * words and their boxes; the words are laid out as text (a space between words, a line break between lines) and the name shield's OWN finders run on that text with the company's dictionary
 * (shieldText: the records' customer, partner and colleague names, every address, every phone it finds, the 4.0 rules: legal-form company names, domains, phones after a phone word; ids and amounts
 * are never inside a span: keepSpans); every word under a found item is blacked out with a margin, and the item's PLACEHOLDER is written in the black box (the owner's option 1, after the
 * 4.1 measurement: "Write the placeholder inside each black box, using the same typed placeholders as for text ... The gateway restores the name as it does for text. This is decision 28 applied to
 * images"). The call's text and the OCR text of every image are shielded TOGETHER (one shieldText, one mapping), so the same name gets the same placeholder in the text and in the image, and the
 * gateway's restore turns a placeholder the model copied from a box back into the name; then, and only then, the image may be sent. What is kept: the KIND and COUNT of what was blacked out
 * ({ CUSTOMER_PERSON: 1, OUTSIDE_EMAIL: 2 }), never the text. An image where nothing was found is sent with its own bytes (so its recording key does not change).
 *
 * The brand: an image's bytes that came out of this step are remembered (a WeakSet of the byte arrays, in this module only); the gateway sends no image whose bytes are not in it.
 * Fails closed: an OCR or drawing error throws, and the gateway refuses the whole call (the person gets a failed read; the image is NOT sent).
 * The limit, stated: what the OCR does not see (a name in a logo, a stamp, handwriting, a very poor photo) is not blacked out and may still reach the model.
 */
const PASSED = new WeakSet<Uint8Array>();
/** true when this image came out of the local step (the gateway's check before sending). */
export const passedLocalStep = (img: JsonTaskImage): boolean => PASSED.has(img.data);

export type BlackedOut = Partial<Record<ShieldClass, number>>;
export type LabelFits = Partial<Record<LabelFit, number>>;
/** The OCR words as one text, and where each word sits in it. */
export function ocrLayout(words: readonly OcrWord[]): { text: string; at: Array<[number, number]> } {
  let text = '';
  const at: Array<[number, number]> = [];
  words.forEach((w, i) => {
    if (i > 0) text += words[i - 1]!.line === w.line ? ' ' : '\n';
    at.push([text.length, text.length + w.text.length]);
    text += w.text;
  });
  return { text, at };
}

const RTL = /[\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Syriac}\p{Script=Thaana}]/u;
/**
 * A word that reads as an amount is never blacked out, whatever span covers it (the owner's rule: no money figure is touched; keepSpans already keeps amounts out of every span, this is the second
 * guard against an OCR misreading): a figure with thousands separators or two decimals, or a currency code or sign with a figure.
 */
const CUR_WORD = String.raw`(?:USD|AED|QAR|SAR|OMR|KWD|BHD|EUR|GBP|CNY|RMB|US\$|\$|€|£)`;
export const AMOUNT_WORD = new RegExp(String.raw`^${CUR_WORD}?\d{1,3}(?:[,٬]\d{3})+(?:[.٫]\d+)?$|^\d+[.٫]\d{2}$|^${CUR_WORD}\d[\d,.]*$`, 'i');
/** Month and weekday words (English and Arabic), currency words and units, protected when a word with a digit stands next to them on the same line: a date or an amount is never covered (W3 review). */
const NEXT_TO_FIGURE = /^(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?|mon(?:day)?|tue(?:s|sday)?|wed(?:nesday)?|thu(?:rs|rsday)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?|يناير|فبراير|مارس|أبريل|ابريل|مايو|يونيو|يوليو|أغسطس|اغسطس|سبتمبر|أكتوبر|اكتوبر|نوفمبر|ديسمبر|كانون|شباط|آذار|نيسان|أيار|حزيران|تموز|آب|أيلول|تشرين|الأحد|الاحد|الاثنين|الإثنين|الثلاثاء|الأربعاء|الاربعاء|الخميس|الجمعة|السبت|usd|aed|qar|sar|omr|kwd|bhd|eur|gbp|cny|rmb|us\$|\$|€|£|ريال|درهم|دولار|kgs?|kilos?|tons?|tonnes?|mt|cbm|m3|cm|mm|lbs?|pcs|pallets?|plts?|cartons?|ctns?|teu|feu|days?|كجم|كغ|طن)[.,:]?$/i;
const overlap = (a: PixelBox, b: PixelBox) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;
const union = (a: PixelBox, b: PixelBox): PixelBox => ({ x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) });
/** Two boxes on the same row of text: their word boxes share at least half of the smaller one's height. */
const sameRow = (a: PixelBox, b: PixelBox) => Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0) >= 0.5 * Math.min(a.y1 - a.y0, b.y1 - b.y0);

/**
 * The words that are never covered, whatever span or box is near them: every word under no span that holds a digit or reads as an amount (amounts, ids, dates, phones of no one), and a month,
 * weekday, currency or unit word next to such a word on its line.
 */
export function protectedWords(words: readonly OcrWord[], under: ReadonlySet<number> | ReadonlyMap<number, PixelBox>): PixelBox[] {
  const isUnder = (i: number) => under.has(i);
  /** The part of a hidden word that is under the span (the whole word when no part is given). */
  const coreOf = (i: number): PixelBox => (under instanceof Map ? under.get(i) : undefined) ?? words[i]!;
  const inside = (w: PixelBox, c: PixelBox) => {
    const a = Math.max(1, (w.x1 - w.x0) * (w.y1 - w.y0));
    return (Math.max(0, Math.min(w.x1, c.x1) - Math.max(w.x0, c.x0)) * Math.max(0, Math.min(w.y1, c.y1) - Math.max(w.y0, c.y0))) / a;
  };
  // THE RE-READING RULE (W3 review 4: core containment): the OCR passes read the same place several times; a word with digits is the hidden item READ AGAIN, not a figure of its own, only when
  // ALL hold: it comes from a different pass than the hidden word; it is on the same row; and at least 80% of its box lies inside the part of the hidden word that is under the span (its core). Two
  // printed texts cannot occupy the same place, so a figure printed beside, below, above or glued to a name (outside the core) stays protected. No digit-similarity condition.
  const reRead = (w: OcrWord) => words.some((h, j) => isUnder(j) && (h.pass ?? 0) !== (w.pass ?? 0) && sameRow(w, h) && inside(w, coreOf(j)) >= 0.8);
  const digit = (i: number) => !!words[i] && !isUnder(i) && (/[\d٠-٩۰-۹]/.test(words[i]!.text) || AMOUNT_WORD.test(words[i]!.text));   // Western and Arabic-Indic digits
  return words.flatMap((w, i) => {
    if (isUnder(i)) return [];
    const near = (j: number) => !!words[j] && words[j]!.line === w.line && digit(j) && !reRead(words[j]!);
    if (digit(i)) return reRead(w) ? [] : [{ x0: w.x0, y0: w.y0, x1: w.x1, y1: w.y1 }];
    return NEXT_TO_FIGURE.test(w.text) && (near(i - 1) || near(i + 1)) ? [{ x0: w.x0, y0: w.y0, x1: w.x1, y1: w.y1 }] : [];
  });
}

/** A box cut back so it crosses none of these boxes: each one is cut off on the side where it lies beyond the core (the words themselves). null when the core itself crosses one. */
export function cutAt(box: PixelBox, core: PixelBox, walls: readonly PixelBox[]): PixelBox | null {
  const b = { ...box };
  for (const p of walls) {
    if (!overlap(b, p)) continue;
    if (overlap(core, p)) return null;
    if (p.x0 >= core.x1) b.x1 = Math.min(b.x1, p.x0);
    else if (p.x1 <= core.x0) b.x0 = Math.max(b.x0, p.x1);
    else if (p.y0 >= core.y1) b.y1 = Math.min(b.y1, p.y0);
    else if (p.y1 <= core.y0) b.y0 = Math.max(b.y0, p.y1);
  }
  return b;
}

/**
 * THE CUT (the owner's option 1, after the third W3 review: "never cover a figure, never refuse the image ... cut the box around that word"): a box minus every protected word's box (padded by 1 px),
 * as the rectangles that remain (above, below, left and right of each), the largest first. Empty when nothing of the box is left.
 */
export function cutAround(box: PixelBox, walls: readonly PixelBox[]): PixelBox[] {
  let pieces: PixelBox[] = [{ ...box }];
  for (const w0 of walls) {
    const w = { x0: w0.x0 - 1, y0: w0.y0 - 1, x1: w0.x1 + 1, y1: w0.y1 + 1 };
    pieces = pieces.flatMap((p) => {
      if (!overlap(p, w)) return [p];
      const out: PixelBox[] = [];
      if (w.y0 > p.y0) out.push({ x0: p.x0, y0: p.y0, x1: p.x1, y1: w.y0 });                                   // above
      if (w.y1 < p.y1) out.push({ x0: p.x0, y0: w.y1, x1: p.x1, y1: p.y1 });                                   // below
      const y0 = Math.max(p.y0, w.y0), y1 = Math.min(p.y1, w.y1);
      if (w.x0 > p.x0) out.push({ x0: p.x0, y0, x1: w.x0, y1 });                                               // left
      if (w.x1 < p.x1) out.push({ x0: w.x1, y0, x1: p.x1, y1 });                                               // right
      return out.filter((q) => q.x1 - q.x0 >= 1 && q.y1 - q.y0 >= 1);
    });
  }
  return pieces.sort((a, b) => (b.x1 - b.x0) * (b.y1 - b.y0) - (a.x1 - a.x0) * (a.y1 - a.y0));
}

/**
 * The boxes to black out: every word under a span. A word wholly inside the span is covered whole; a word only partly inside it ("Email:ali@x.test") is covered from the span's first character to its
 * last, measured by character share (mirrored for a right-to-left word), widened by one character each way so that an estimate never leaves a letter showing. Every box gets a margin.
 * The protected words (anything with a digit, an amount, a month or weekday next to a figure) are known FIRST (W3 review), and no box ever crosses one: a margin is cut at a protected word as at a
 * neighbouring box, and no union is made that would cross one (the words of one span on one line are joined only while the join crosses nothing protected; otherwise they stay separate boxes with
 * the same placeholder). Boxes on different rows are never joined. Where READINGS overlap (their words, not their margins), ONE box with ONE placeholder: the best-ranked reading's (a record's name
 * first, then the most reliable OCR pass), never simply the larger; a lower-ranked reading only extends the boxes it overlaps, word by word and only where that crosses nothing protected; its words
 * that overlap nothing are blacked out with no placeholder (label ''). Two different items side by side keep their own boxes: their margins are cut halfway between them.
 * `avoid`: every word under no span (a widened label box must not cover it; `protect` as above).
 */
type Placed = { box: PixelBox; core: PixelBox; label: string; rank: number };
export function boxesFor(
  words: readonly OcrWord[], at: ReadonlyArray<[number, number]>, spans: ReadonlyArray<{ start: number; end: number; ph: string; /** a lower rank wins a shared box (round 4.1, Fix B) */ rank?: number }>,
): { boxes: LabeledBox[]; hit: boolean[]; avoid: AvoidBox[]; /** a placeholder whose box was taken by another's (Fix B): the loser and the winner */ merged: Map<string, string>; /** placeholders whose own words were cut around a protected word: partly visible */ cut: Set<string> } {
  const hit = spans.map(() => false);
  const under = new Set<number>();
  const cut = new Set<string>();
  type Part = { box: PixelBox; core: PixelBox };
  const perSpan: Array<{ k: number; i: number; line: number; part: Part }> = [];
  spans.forEach((s, k) => {
    words.forEach((w, i) => {
      const [ws, we] = at[i]!;
      if (s.end <= ws || we <= s.start || AMOUNT_WORD.test(w.text)) return;
      hit[k] = true;
      under.add(i);
      const len = Math.max(1, we - ws), width = w.x1 - w.x0;
      let a = (Math.max(s.start, ws) - ws) / len, b = (Math.min(s.end, we) - ws) / len;
      // a word only partly under the span ("Email:ali@x.test", "Mona:1,450"): one character more each way, but never toward a digit or a currency sign (W3 review 3); when the span's edge touches
      // one, that side is drawn half a character short instead (the owner's option 1: the figure stays visible, the item is counted partly visible)
      const ia = Math.max(s.start, ws) - ws, ib = Math.min(s.end, we) - ws;
      const figure = (c: string | undefined) => !!c && /[\d\u0660-\u0669\u06F0-\u06F9$€£]/.test(c);
      if (ia > 0 && figure(w.text[ia - 1])) { a = Math.min(b, a + 0.5 / len); cut.add(s.ph); }
      if (ib < len && figure(w.text[ib])) { b = Math.max(a, b - 0.5 / len); cut.add(s.ph); }
      const padL = !(ia > 0 && figure(w.text[ia - 2])), padR = !(ib < len && figure(w.text[ib + 1]));
      if (a > 0 && padL) a = Math.max(0, a - 1 / len);
      if (b < 1 && padR) b = Math.min(1, b + 1 / len);
      const [fa, fb] = RTL.test(w.text) ? [1 - b, 1 - a] : [a, b];
      const pad = Math.max(2, Math.round((w.y1 - w.y0) * 0.2));
      const core = { x0: w.x0 + fa * width, y0: w.y0, x1: w.x0 + fb * width, y1: w.y1 };
      const [leftPad, rightPad] = RTL.test(w.text) ? [padR, padL] : [padL, padR];   // a right-to-left word's text end is on the left
      if (b <= a) return;
      perSpan.push({ k, i, line: w.line, part: { box: { x0: core.x0 - (leftPad ? pad : 0), y0: core.y0 - pad, x1: core.x1 + (rightPad ? pad : 0), y1: core.y1 + pad }, core } });
    });
  });
  // 1. the protected words, before anything is joined
  const underCore = new Map<number, PixelBox>();
  for (const e of perSpan) underCore.set(e.i, underCore.has(e.i) ? union(underCore.get(e.i)!, e.part.core) : e.part.core);
  const protect = protectedWords(words, underCore);
  const safe = (b: PixelBox) => !protect.some((p) => overlap(b, p));
  const clip = (p: Part): Part | null => { const box = cutAt(p.box, p.core, protect); return box ? { box, core: p.core } : null; };
  // 2. the words of one span on one line, joined left to right only while the join crosses nothing protected
  type Group = Part & { label: string; rank: number; parts: Part[] };
  const groups: Group[] = [];
  const byKey = new Map<string, Array<{ part: Part }>>();
  for (const e of perSpan) { const key = `${e.k}\u0000${e.line}`; byKey.set(key, [...(byKey.get(key) ?? []), { part: e.part }]); }
  for (const [key, list] of byKey) {
    const k = Number(key.split('\u0000')[0]);
    // a word of the name whose own box crosses a protected word: the box is CUT around the protected word (the owner's option 1), the rest of the word black; counted partly visible
    const parts = list.flatMap((x) => {
      const c = clip(x.part);
      if (c) return [c];
      cut.add(spans[k]!.ph);
      return cutAround(x.part.box, protect).map((box) => ({ box, core: { x0: Math.max(box.x0, x.part.core.x0), y0: Math.max(box.y0, x.part.core.y0), x1: Math.min(box.x1, x.part.core.x1), y1: Math.min(box.y1, x.part.core.y1) } }));
    }).sort((p, q) => p.core.x0 - q.core.x0);
    let run: Group | null = null;
    for (const p of parts) {
      if (run && safe(union(run.box, p.box))) { run.box = union(run.box, p.box); run.core = union(run.core, p.core); run.parts.push(p); continue; }
      run = { box: { ...p.box }, core: { ...p.core }, label: spans[k]!.ph, rank: spans[k]!.rank ?? 0, parts: [p] };
      groups.push(run);
    }
  }
  const area = (b: PixelBox) => (b.x1 - b.x0) * (b.y1 - b.y0);
  const grow = (o: Placed, b: Part): boolean => { const box = union(o.box, b.box); if (!safe(box)) return false; o.box = box; o.core = union(o.core, b.core); return true; };
  // 3. one box, one placeholder where readings overlap (Fix B); never across rows, never across a protected word
  const boxes: Placed[] = [];
  const merged = new Map<string, string>();
  for (const g of groups.sort((p, q) => p.rank - q.rank || area(q.box) - area(p.box))) {
    const same = boxes.find((x) => x.label === g.label && overlap(x.box, g.box) && sameRow(x.core, g.core));
    if (same && grow(same, g)) continue;   // the same token read twice (two passes) on the same row: one box
    const hits = boxes.filter((x) => x.label && g.parts.some((w) => overlap(x.core, w.core)));
    if (!hits.length) { boxes.push({ box: g.box, core: g.core, label: g.label, rank: g.rank }); continue; }
    for (const w of g.parts) {
      const o = hits.find((x) => overlap(x.core, w.core));
      if (!(o && sameRow(o.core, w.core) && grow(o, w))) boxes.push({ box: w.box, core: w.core, label: '', rank: g.rank });
    }
    if (!hits.some((x) => x.label === g.label)) merged.set(g.label, hits[0]!.label);
  }
  // 4. readings that came to overlap after growing (their words): the better-ranked takes the other in, when that is safe and on one row; otherwise both stay
  for (let again = true; again;) {
    again = false;
    for (let i = 0; i < boxes.length && !again; i++) for (let j = i + 1; j < boxes.length && !again; j++) {
      const [x, y] = [boxes[i]!, boxes[j]!];
      if (!(x.label === y.label ? overlap(x.box, y.box) : overlap(x.core, y.core)) || !sameRow(x.core, y.core) || !safe(union(x.box, y.box))) continue;
      const [win, lose] = !x.label === !y.label ? (x.rank <= y.rank ? [x, y] : [y, x]) : x.label ? [x, y] : [y, x];
      grow(win, lose);
      if (lose.label && lose.label !== win.label && win.label) merged.set(lose.label, win.label);
      if (!win.label) win.label = lose.label;
      boxes.splice(boxes.indexOf(lose), 1);
      again = true;
    }
  }
  // 5. margins reaching into a neighbouring box are cut halfway between the two readings
  for (const x of boxes) for (const y of boxes) {
    if (x === y || !overlap(x.box, y.box) || overlap(x.core, y.core)) continue;
    if (x.core.x1 <= y.core.x0) { const m = (x.core.x1 + y.core.x0) / 2; x.box.x1 = Math.min(x.box.x1, m); y.box.x0 = Math.max(y.box.x0, m); }
    else if (x.core.y1 <= y.core.y0) { const m = (x.core.y1 + y.core.y0) / 2; x.box.y1 = Math.min(x.box.y1, m); y.box.y0 = Math.max(y.box.y0, m); }
  }
  // 6. the last check: no box crosses a protected word. A margin is cut back; where the words themselves cross one, the box is cut AROUND it (the owner's option 1): the remaining rectangles,
  //    the largest carrying the placeholder, the others plain black; the item is counted partly visible
  for (const b of [...boxes]) {
    const c = cutAt(b.box, b.core, protect);
    if (c && safe(c)) { b.box = c; continue; }
    const pieces = cutAround(b.box, protect);
    if (b.label) cut.add(b.label);
    boxes.splice(boxes.indexOf(b), 1, ...pieces.map((box, n) => ({ box, core: box, label: n === 0 ? b.label : '', rank: b.rank })));
  }
  if (boxes.some((b) => !safe(b.box))) throw new Error('a black box would cover a protected word');   // a bug, never expected: the cut leaves nothing protected inside
  // a cut item writes its placeholder once per row, in its largest remaining piece; the other pieces are plain black
  for (const label of cut) {
    const mine = boxes.filter((b) => b.label === label).sort((p, q) => area(q.box) - area(p.box));
    const kept: Placed[] = [];
    // pieces of one cut are on one row when their heights touch or overlap (a band above or below the figure is part of the same row)
    const touch = (x: PixelBox, y: PixelBox) => Math.min(x.y1, y.y1) - Math.max(x.y0, y.y0) >= -2;
    for (const b of mine) { if (kept.some((k) => touch(k.box, b.box))) b.label = ''; else kept.push(b); }
  }
  const avoid: AvoidBox[] = words.flatMap((w, i) => (under.has(i) ? [] : [{ x0: w.x0, y0: w.y0, x1: w.x1, y1: w.y1, protect: protect.some((p) => p.x0 === w.x0 && p.y0 === w.y0 && p.x1 === w.x1 && p.y1 === w.y1) }]));
  return { boxes: boxes.map((b) => ({ ...b.box, label: b.label })), hit, avoid, merged, cut };
}

// The OCR of an image depends only on its bytes: kept for a short while so a second reading of the same image (or the replay check, then the call) does not read it again. Memory only, a few
// entries, two minutes; never written anywhere.
const OCR_KEEP_MS = 120_000, OCR_KEEP_N = 40;
const ocrKept = new WeakMap<LocalImageStep, Map<string, { at: number; words: Promise<OcrWord[]> }>>();
function ocrOnce(step: LocalImageStep, img: JsonTaskImage): Promise<OcrWord[]> {
  const now = Date.now();
  let kept = ocrKept.get(step);
  if (!kept) ocrKept.set(step, (kept = new Map()));
  for (const [k, v] of kept) if (now - v.at > OCR_KEEP_MS) kept.delete(k);
  const key = `${img.mediaType}\u0000${createHash('sha256').update(img.data).digest('hex')}`;
  const got = kept.get(key);
  if (got) return got.words;
  const words = step.ocr(img);
  words.catch(() => kept.delete(key));
  kept.set(key, { at: now, words });
  while (kept.size > OCR_KEEP_N) kept.delete(kept.keys().next().value!);
  return words;
}

export interface LocalCall {
  /** The call's text, shielded (the same mapping as the images'). */
  text: string;
  mapping: Map<string, string>;
  counts: Partial<Record<ShieldClass, number>>;
  images: JsonTaskImage[];
  /** Per class, the distinct items blacked out in the images (counts only). */
  blackedOut: BlackedOut;
  fits: LabelFits;
  /** The written forms restored from the OCR's own spelling: names first read in an image that are not in the records (the owner's ruling: shown as read from an image, confirmed by a person). */
  ocrSpelled: Set<string>;
  /** The placeholders whose box was cut around a protected word (the owner's option 1): those items are only partly blacked out (counts for the measurement; never stored). */
  partlyVisible: Set<string>;
}
const SEP = '\n\n';

/**
 * The text and the images of one call through the shield together. Returns 'placeholder_in_image' when an image already holds a placeholder-shaped word (as a mail does: the call is refused).
 * Throws on an OCR or drawing error (the gateway refuses the call).
 */
export async function shieldWithImages(text: string, images: readonly JsonTaskImage[], dict: Dictionary, rules: readonly ShieldRule[], step: LocalImageStep): Promise<LocalCall | 'placeholder_in_image'> {
  // the OCR replay folder is for the synthetic fixtures only: never with a company in context (W3 review), so a customer's image is never read from, or written to, that folder
  if (process.env.SPOT_OCR_REPLAY_DIR?.trim() && currentTenant()) throw new Error('SPOT_OCR_REPLAY_DIR is set while a company is in context');
  const read = await Promise.all(images.map(async (img) => { const words = await ocrOnce(step, img); return { words, ...ocrLayout(words) }; }));
  // an image that already shows a real token (CUSTOMER_1) is refused as a mail is; the OCR's noise is not held to the loose shapes ("Party 1"), only to the exact ones
  if (read.some((r) => exactPlaceholdersIn(r.text).length > 0)) return 'placeholder_in_image';
  const starts: number[] = [];
  let all = text;
  for (const r of read) { all += SEP; starts.push(all.length); all += r.text; }
  const s = shieldText(all, dict, rules);
  try {
    // the text part: its own spans (a span never crosses the blank line between parts; one that would is cut at the text's end)
    let out = '', pos = 0;
    for (const sp of s.spans) {
      if (sp.start >= text.length) break;
      out += text.slice(pos, sp.start) + sp.ph;
      pos = Math.min(sp.end, text.length);
    }
    out += text.slice(pos);
    // Fix A (round 4.1): a record's name whose FIRST appearance is in an image is restored to the record's own written name, not to the OCR's reading of it (a misread letter, a lost hamza);
    // a name the mail's text shows first keeps the text's own form, as for any mail
    const firstAt = new Map<string, { start: number; entity: string }>();
    for (const sp of s.spans) if (!firstAt.has(sp.ph)) firstAt.set(sp.ph, { start: sp.start, entity: sp.entity });
    const ocrSpelled = new Set<string>();
    for (const [ph, f] of firstAt) {
      if (f.start < text.length) continue;
      const w = dict.written?.get(f.entity);
      if (w) s.mapping.set(ph, w); else { const v = s.mapping.get(ph); if (v) ocrSpelled.add(v); }
    }
    const imagesOut: JsonTaskImage[] = [];
    const losers = new Map<string, string>(), drawnAll = new Set<string>(), partlyVisible = new Set<string>();
    const blackedOut: BlackedOut = {};
    const fits: LabelFits = {};
    for (const [i, r] of read.entries()) {
      const base = starts[i]!, end = base + r.text.length;
      // the rank of a span (Fix B): a record's name first, then the most reliable OCR pass among its words (0 = the first pass)
      const passOf = (st: number, en: number) => Math.min(...r.words.filter((_w, k) => r.at[k]![0] < en && st < r.at[k]![1]).map((w) => w.pass ?? 0), 99);
      const local = s.spans.filter((sp) => sp.end > base && sp.start < end).map((sp) => {
        const st = Math.max(0, sp.start - base), en = Math.min(r.text.length, sp.end - base);
        return { start: st, end: en, ph: sp.ph, cls: sp.cls, rank: (dict.written?.has(sp.entity) ? 0 : 1000) + passOf(st, en) };
      });
      const { boxes, hit, avoid, merged, cut } = boxesFor(r.words, r.at, local);
      for (const c of cut) partlyVisible.add(c);
      for (const [lose, win] of merged) losers.set(lose, win);
      const drawn = new Set(boxes.map((b) => b.label));
      for (const l of drawn) drawnAll.add(l);
      const seen = new Set<string>();
      local.forEach((sp, k) => { if (hit[k] && drawn.has(sp.ph) && !seen.has(sp.ph)) { seen.add(sp.ph); blackedOut[sp.cls] = (blackedOut[sp.cls] ?? 0) + 1; } });
      const img = images[i]!;
      const sent = boxes.length ? await step.blackOut(img, boxes, avoid) : { mediaType: img.mediaType, data: new Uint8Array(img.data) };
      for (const [k, n] of Object.entries((sent as { fits?: LabelFits }).fits ?? {})) fits[k as LabelFit] = (fits[k as LabelFit] ?? 0) + n!;
      const clean: JsonTaskImage = { mediaType: sent.mediaType, data: sent.data };
      PASSED.add(clean.data);
      imagesOut.push(clean);
    }
    // a placeholder whose box was taken (Fix B) restores as the winner does ONLY when it stands nowhere else in the call: not in the text part, and no box of its own in any image (W3 review);
    // otherwise its own value stays (the model may copy it from where it is still written)
    const inText = new Set(s.spans.filter((sp) => sp.start < text.length).map((sp) => sp.ph));
    // and only within the SAME kind of thing (round 5.1): an email only with an email, a phone with a phone, a person with a person, a company with a company: a token of one kind never
    // restores to a value of another (an email token to a name); where the winner is another kind the loser keeps its own value
    /** The KIND of thing a placeholder stands for, from its class: a person's name is PERSON-classed or COLLEAGUE (a colleague's own name), a company is any class with no suffix (CUSTOMER, PARTNER, OUTSIDE, OWN_COMPANY). */
    const whatOf = (ph: string): string => { const c = ph.replace(/_\d+$/, ''); return c.endsWith('_EMAIL') ? 'email' : c.endsWith('_PHONE') ? 'phone' : c.endsWith('_DOMAIN') ? 'domain' : c.endsWith('_PERSON') || c === 'COLLEAGUE' ? 'person' : 'company'; };
    for (const [lose, win] of losers) {
      if (inText.has(lose) || drawnAll.has(lose) || whatOf(lose) !== whatOf(win)) continue;
      const v = s.mapping.get(win);
      if (v !== undefined) s.mapping.set(lose, v);   // the winner's value is already noted as OCR-spelled when it is
    }
    return { text: out, mapping: s.mapping, counts: s.counts, images: imagesOut, blackedOut, fits, ocrSpelled, partlyVisible };
  } catch (e) { s.mapping.clear(); throw e; }
}
