// The local reading step inside the gateway (decision 70, round 4.1; NAME-SHIELD.md section 18): what is blacked out, what never is, what is recorded, and every fail-closed path.
// A stub OCR (words with boxes laid out from fixed lines) and a recording blackOut: no Tesseract here (that is packages/vision/test/local-read-ocr.unit.test.ts).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { assertNoPlaceholderIn, type JsonTaskImage, type LabeledBox, type LocalImageStep, type OcrWord } from '@spot/kernel';
import { buildDictionary, createGateway, fixedDictionary, runWithUsage, setUsageSink, type MessagesCreate, type UsageEntry } from '../src/index.ts';
import { AMOUNT_WORD, boxesFor, ocrLayout, passedLocalStep, protectedWords, shieldWithImages } from '../src/local-read.ts';
import { blackedOutJson } from '../src/usage.ts';

const DICT = buildDictionary({
  customers: [{ id: 'c1', name: 'Al Noor Trading' }], partners: [{ id: 'p1', name: 'Seaway Lines' }],
  persons: [{ id: 'u1', name: 'Mona Farid', kind: 'CUSTOMER' }, { id: 'u2', name: 'Sami Haddad', kind: 'COLLEAGUE' }],
  ownDomains: ['marsa.example'], emails: [{ address: 'mona@alnoor.test', kind: 'CUSTOMER' }],
});
const LINES = [
  'Al Noor Trading',
  'Attn: Mona Farid',
  'Email: mona@alnoor.test',
  'Tel: +974 4412 3456',
  'Rate USD 1,450 per 40HC Shanghai to Jebel Ali',
  'Ref RFQ-2026-0042 valid 31 Dec 2026',
  'Carrier: Maersk, booked by Sami Haddad',
];
/** One word per token, 10 px a character, 20 px a line. */
function wordsOf(lines: readonly string[]): OcrWord[] {
  const out: OcrWord[] = [];
  lines.forEach((l, line) => { let x = 0; for (const t of l.split(' ')) { out.push({ text: t, x0: x * 10, y0: line * 20, x1: (x + t.length) * 10, y1: line * 20 + 14, line }); x += t.length + 1; } });
  return out;
}
const WORDS = wordsOf(LINES);
const RULES = ['names', 'emails', 'phones', 'domains', 'sender', 'parties', 'cues', 'companies', 'signoff'] as const;
const IMG: JsonTaskImage = { mediaType: 'image/png', data: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1]) };
const BLACKED = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 2]);
function stub(o: { words?: OcrWord[]; ocrThrows?: boolean; drawThrows?: boolean } = {}) {
  const drawn: LabeledBox[][] = [];
  const step: LocalImageStep = {
    engine: 'stub',
    ocr: async () => { if (o.ocrThrows) throw new Error('ocr failed'); return o.words ?? WORDS; },
    blackOut: async (img, boxes) => { if (o.drawThrows) throw new Error('draw failed'); drawn.push([...boxes]); return { mediaType: img.mediaType, data: new Uint8Array(BLACKED) }; },
  };
  return { step, drawn };
}
/** The words a set of boxes covers (a word is covered when a box holds its middle). */
const covered = (boxes: readonly LabeledBox[]) => WORDS.filter((w) => boxes.some((b) => b.x0 <= (w.x0 + w.x1) / 2 && (w.x0 + w.x1) / 2 <= b.x1 && b.y0 <= w.y0 + 7 && w.y0 + 7 <= b.y1)).map((w) => w.text);

function fake() {
  const calls: Array<Record<string, any>> = [];
  const client: MessagesCreate = { beta: { messages: { create: async (p) => { calls.push(p); return { content: [{ type: 'text', text: '{"note":"x"}' }], usage: { input_tokens: 10, output_tokens: 5 } }; } } } };
  return { client, calls };
}
let dir: string;
const usage: UsageEntry[] = [];
const quiet = console.error;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'local-read-')); usage.length = 0; setUsageSink((e) => { usage.push(e); }); console.error = () => undefined; });
afterEach(() => { console.error = quiet; setUsageSink(null); fs.rmSync(dir, { recursive: true, force: true }); });
const gw = (step: LocalImageStep | undefined, f = fake()) => ({ r: createGateway({ mode: 'live', dir, client: f.client, env: {} as never, dictionary: fixedDictionary(DICT), ...(step ? { localStep: step } : {}) }), f });
const task = (o: Record<string, unknown> = {}) => ({ name: 'vision-read', instructions: 'Read the files.', schema: { type: 'object' }, text: 'Files: 1. sheet.png (image)', images: [IMG], ...o });

describe('what the local step blacks out', () => {
  it('the records\' names, an address, a phone after a phone word and a colleague are blacked out; an amount, an id, a date, a place and a carrier are not', async () => {
    const { step, drawn } = stub();
    const r = await shieldWithImages('Files: 1. sheet.png (image)', [IMG], DICT, RULES, step) as Exclude<Awaited<ReturnType<typeof shieldWithImages>>, string>;
    const hidden = covered(drawn[0]!);
    // every box carries the placeholder of its item, the same as the text shield's
    expect(new Set(drawn[0]!.map((b) => b.label))).toEqual(new Set(['CUSTOMER_1', 'CUSTOMER_PERSON_1', 'CUSTOMER_EMAIL_1', 'OUTSIDE_PHONE_1', 'COLLEAGUE_1']));
    expect(r.mapping.get('CUSTOMER_PERSON_1')).toBe('Mona Farid');
    for (const w of ['Al', 'Noor', 'Trading', 'Mona', 'Farid', 'mona@alnoor.test', '+974', '4412', '3456', 'Sami', 'Haddad']) expect(hidden, w).toContain(w);
    for (const w of ['USD', '1,450', '40HC', 'Shanghai', 'Jebel', 'Ali', 'RFQ-2026-0042', '31', 'Dec', '2026', 'Maersk,', 'Rate', 'Tel:', 'Email:']) expect(hidden, w).not.toContain(w);
    expect(r.images[0]!.data).toEqual(BLACKED);
    expect(passedLocalStep(r.images[0]!)).toBe(true);
    // kinds and counts only
    expect(r.blackedOut).toEqual({ CUSTOMER: 1, CUSTOMER_PERSON: 1, CUSTOMER_EMAIL: 1, OUTSIDE_PHONE: 1, COLLEAGUE: 1 });
  });
  it('a word only partly inside a span is covered from the span on, and a word that reads as an amount is never covered', () => {
    const words = wordsOf(['Email:mona@alnoor.test', 'USD 1,450']);
    const { text, at } = ocrLayout(words);
    expect(text).toBe('Email:mona@alnoor.test\nUSD 1,450');
    const s = text.indexOf('mona');
    const { boxes, avoid } = boxesFor(words, at, [{ start: s, end: s + 'mona@alnoor.test'.length, ph: 'CUSTOMER_EMAIL_1' }, { start: text.indexOf('1,450'), end: text.length, ph: 'X_1' }]);
    expect(boxes[0]!.label).toBe('CUSTOMER_EMAIL_1');
    expect(avoid.find((a) => a.x0 === words[2]!.x0)).toMatchObject({ protect: true });   // "1,450" stays readable and may never be covered by a widened box
    expect(boxes).toHaveLength(1);
    expect(boxes[0]!.x0).toBeGreaterThan(words[0]!.x0 + 30);   // "Email" stays readable (one character of margin each way, and the pad)
    expect(boxes[0]!.x1).toBeGreaterThanOrEqual(words[0]!.x1);
    for (const a of ['1,450', 'USD1,450', '1450.00', 'AED3,200.50', '$980']) expect(AMOUNT_WORD.test(a), a).toBe(true);
    for (const n of ['4412', '+974', 'Farid', '2026']) expect(AMOUNT_WORD.test(n), n).toBe(false);
  });
  it('an image in which nothing is found goes with its own bytes (its recording key does not change), and it has passed the step', async () => {
    const { step, drawn } = stub({ words: wordsOf(['Rate USD 1,450 per 40HC Shanghai to Jebel Ali']) });
    const r = await shieldWithImages('Files', [IMG], DICT, ['names', 'emails', 'phones'], step) as Exclude<Awaited<ReturnType<typeof shieldWithImages>>, string>;
    expect(drawn).toHaveLength(0);
    expect(r.images[0]!.data).toEqual(IMG.data);
    expect(r.images[0]!.data).not.toBe(IMG.data);   // a copy: the caller's own array is never marked
    expect(passedLocalStep(r.images[0]!)).toBe(true);
    expect(passedLocalStep(IMG)).toBe(false);
    expect(r.blackedOut).toEqual({});
  });
});

describe('round 5.0: a sign-off name in a scanned letter (the image path uses the same shieldText)', () => {
  it('the name after "Regards," and the name-like line below are blacked out with OUTSIDE_PERSON; the title, the amount and the reference are not', async () => {
    const lines = ['Rate USD 1,450 per 40HC Shanghai to Jebel Ali', 'Ref RFQ-2026-0042', 'Regards, Khalid Mansour', 'Rashid Kareem', 'Sales Manager'];
    const words = wordsOf(lines);
    const { step, drawn } = stub({ words });
    const r = await shieldWithImages('Files: 1. letter.png (image)', [IMG], DICT, RULES, step) as Exclude<Awaited<ReturnType<typeof shieldWithImages>>, string>;
    const hidden = words.filter((w) => drawn[0]!.some((b) => b.x0 <= (w.x0 + w.x1) / 2 && (w.x0 + w.x1) / 2 <= b.x1 && b.y0 <= w.y0 + 7 && w.y0 + 7 <= b.y1)).map((w) => w.text);
    for (const w of ['Khalid', 'Mansour', 'Rashid', 'Kareem']) expect(hidden, w).toContain(w);
    for (const w of ['Regards,', 'Sales', 'Manager', 'USD', '1,450', 'RFQ-2026-0042', 'Shanghai']) expect(hidden, w).not.toContain(w);
    expect(new Set(drawn[0]!.map((b) => b.label))).toEqual(new Set(['OUTSIDE_PERSON_1', 'OUTSIDE_PERSON_2']));
    expect(r.blackedOut).toEqual({ OUTSIDE_PERSON: 2 });
  });
});

describe('through the gateway', () => {
  it('the model gets the blacked-out image; the usage row gets the kinds and counts, never the text', async () => {
    const { step } = stub();
    const { r, f } = gw(step);
    expect(await r.readJson(task())).toEqual({ note: 'x' });
    const content = f.calls[0]!.messages[0].content as Array<Record<string, any>>;
    expect(content[0]!.source.data).toBe(Buffer.from(BLACKED).toString('base64'));
    expect(usage).toHaveLength(1);
    expect(usage[0]!.blackedOut).toEqual({ CUSTOMER: 1, CUSTOMER_PERSON: 1, CUSTOMER_EMAIL: 1, OUTSIDE_PHONE: 1, COLLEAGUE: 1 });
    const row = JSON.stringify(usage[0]);
    for (const n of ['Mona', 'Farid', 'Noor', 'alnoor', '4412', 'Sami']) expect(row).not.toContain(n);
    expect(r.stats.blackedOut.CUSTOMER_PERSON).toBe(1);
  });
  it('a text call has no blacked-out record (null)', async () => {
    const { step } = stub();
    const { r } = gw(step);
    await r.readJson({ name: 'enquiry', instructions: 'i', schema: {}, text: 'hello' });
    expect(usage[0]!.blackedOut).toBeNull();
  });
  it('the stored form keeps class names and whole counts only', () => {
    expect(blackedOutJson(null)).toBeNull();
    expect(JSON.parse(blackedOutJson({ CUSTOMER_PERSON: 1, OUTSIDE_EMAIL: 2 })!)).toEqual({ CUSTOMER_PERSON: 1, OUTSIDE_EMAIL: 2 });
    expect(JSON.parse(blackedOutJson({ 'Mona Farid': 1, CUSTOMER: 1.5, OUTSIDE: -1, COLLEAGUE: 3 } as never)!)).toEqual({ COLLEAGUE: 3 });
  });
});

describe('fail closed: the image is NOT sent', () => {
  it.each([
    ['the OCR fails', () => gw(stub({ ocrThrows: true }).step), 'local_read_failed'],
    ['the blacking out fails', () => gw(stub({ drawThrows: true }).step), 'local_read_failed'],
  ] as const)('%s', async (_what, make, reason) => {
    const { r, f } = make();
    expect(await r.readJson(task())).toBeNull();
    expect(f.calls).toHaveLength(0);
    expect(r.failures).toBe(1);
    expect(r.stats.refused[reason]).toBe(1);
  });
  it('no local step installed', async () => {
    const { r, f } = gw(undefined);
    expect(await r.readJson(task())).toBeNull();
    expect(f.calls).toHaveLength(0);
    expect(r.stats.refused.no_local_step).toBe(1);
  });
  it('a PDF document is never sent whole (its pages are made into text and images first, by @spot/vision)', async () => {
    const { r, f } = gw(stub().step);
    expect(await r.readJson(task({ images: [], documents: [{ mediaType: 'application/pdf', data: new Uint8Array([0x25, 0x50, 0x44, 0x46]) }] }))).toBeNull();
    expect(f.calls).toHaveLength(0);
    expect(r.stats.refused.pdf_document).toBe(1);
  });
  it('only bytes that came out of the step are marked: the caller\'s own image, or any other array, never is', async () => {
    const r = await shieldWithImages('Files', [IMG], DICT, ['names'], stub().step) as Exclude<Awaited<ReturnType<typeof shieldWithImages>>, string>;
    expect(passedLocalStep(r.images[0]!)).toBe(true);
    expect(passedLocalStep(IMG)).toBe(false);
    expect(passedLocalStep({ mediaType: 'image/png', data: new Uint8Array(r.images[0]!.data) })).toBe(false);
  });
});

describe('the placeholder in the box (owner\'s option 1: decision 28 applied to images)', () => {
  it('the same name in the text part and in the image gets ONE placeholder: in the text, and written in the box', async () => {
    const { step, drawn } = stub({ words: wordsOf(['Consignee: Al Noor Trading', 'Rate USD 1,450']) });
    const r = await shieldWithImages('Request from Al Noor Trading, files: 1. po.png (image)', [IMG], DICT, RULES, step) as Exclude<Awaited<ReturnType<typeof shieldWithImages>>, string>;
    expect(r.text).toBe('Request from CUSTOMER_1, files: 1. po.png (image)');
    expect(drawn[0]!.map((b) => b.label)).toEqual(['CUSTOMER_1']);
    expect([...r.mapping.keys()]).toEqual(['CUSTOMER_1']);
  });
  it('a placeholder the model copied from a box is restored to the name before the answer leaves the gateway; nothing stored or shown holds it', async () => {
    const { step } = stub({ words: wordsOf(['Consignee: Al Noor Trading', 'Notify: Mona Farid', 'Rate USD 1,450']) });
    const f = fake();
    const client: MessagesCreate = { beta: { messages: { create: async (p) => { f.calls.push(p); return { content: [{ type: 'text', text: JSON.stringify({ consignee: 'CUSTOMER_1', consignee_evidence: 'Consignee: CUSTOMER_1', notify: 'CUSTOMER_PERSON_1', note: 'read CUSTOMER_1 at Jebel Ali' }) }], usage: { input_tokens: 1, output_tokens: 1 } }; } } } };
    const r = createGateway({ mode: 'live', dir, client, env: {} as never, dictionary: fixedDictionary(DICT), localStep: step });
    const answer = await r.readJson(task());
    expect(answer).toEqual({ consignee: 'Al Noor Trading', consignee_evidence: 'Consignee: Al Noor Trading', notify: 'Mona Farid', note: 'read Al Noor Trading at Jebel Ali' });
    expect(() => assertNoPlaceholderIn('an RFQ', answer)).not.toThrow();
  });
  it('a placeholder the call did not issue (a misread token) means the whole answer is not used', async () => {
    const { step } = stub({ words: wordsOf(['Consignee: Al Noor Trading']) });
    const client: MessagesCreate = { beta: { messages: { create: async () => ({ content: [{ type: 'text', text: JSON.stringify({ consignee: 'CUSTOMER_7' }) }], usage: { input_tokens: 1, output_tokens: 1 } }) } } };
    const r = createGateway({ mode: 'live', dir, client, env: {} as never, dictionary: fixedDictionary(DICT), localStep: step });
    expect(await r.readJson(task())).toBeNull();
    expect(r.stats.refused.leak).toBe(1);
  });
  it('an image that already shows a placeholder-shaped word is refused, as a mail is', async () => {
    const { step } = stub({ words: wordsOf(['Consignee: CUSTOMER_1']) });
    const { r, f } = gw(step);
    expect(await r.readJson(task())).toBeNull();
    expect(f.calls).toHaveLength(0);
    expect(r.stats.refused.placeholder_in_text).toBe(1);
  });
});

describe('Fix A and Fix B (round 4.1, after the paid measurement)', () => {
  const W = (text: string, x0: number, x1: number, line: number, pass: number, y = 100): OcrWord => ({ text, x0, y0: y, x1, y1: y + 14, line, pass });
  it('rfq-po-scan: a noisy pass that read the two form columns as one line never takes the consignee\'s box, never joins the columns, and its token restores as the good reading', async () => {
    const words = [
      W('SHIPPER', 100, 170, 0, 0, 80), W('CONSIGNEE', 500, 590, 0, 0, 80),
      W('Linhai', 100, 160, 1, 0), W('Ceramics', 170, 250, 1, 0), W('Co.,', 260, 290, 1, 0), W('Ltd', 300, 330, 1, 0),
      W('Al', 500, 520, 2, 0), W('Fanar', 530, 580, 2, 0), W('Trading', 590, 660, 2, 0), W('WLL', 670, 710, 2, 0),
      // pass 3 (block at 1.5x) read across both columns: "Ltd Al Fanax Trading WLL"
      W('Ltd', 300, 330, 3, 3), W('Al', 500, 520, 3, 3), W('Fanax', 530, 580, 3, 3), W('Trading', 590, 660, 3, 3), W('WLL', 670, 710, 3, 3),
    ];
    const { step, drawn } = stub({ words });
    const r = await shieldWithImages('Files: 1. po.jpg (image)', [IMG], buildDictionary({}), RULES, step) as Exclude<Awaited<ReturnType<typeof shieldWithImages>>, string>;
    const labelled = drawn[0]!.filter((b) => b.label);
    const consignee = labelled.find((b) => b.x0 <= 505 && b.x1 >= 705)!;
    expect(r.mapping.get(consignee.label)).toBe('Al Fanar Trading WLL');                          // the good reading's token is in the box
    expect(labelled.every((b) => b.x1 - b.x0 < 300)).toBe(true);                                 // no box runs across both columns
    expect(r.mapping.size).toBe(3);                                                              // the noisy reading WAS found (a third token) ...
    expect([...r.mapping.values()].filter((v) => v === 'Al Fanar Trading WLL')).toHaveLength(2);   // ... and its token is aliased to exactly the consignee's good reading
    for (const [ph, v] of r.mapping) expect(v, ph).not.toMatch(/Fanax/);                        // the noisy reading restores as the good one
    expect(new Set(labelled.map((b) => b.label)).size).toBe(2);                                  // shipper and consignee: two tokens drawn
    const shipper = labelled.find((b) => b.x0 < 150)!;
    expect(r.mapping.get(shipper.label)).toBe('Linhai Ceramics Co');
  });
  it('pl08: a record\'s name first read in an image restores to the record\'s own spelling (the OCR lost the hamza); first read in the text, the text\'s own form stays', async () => {
    const dict = buildDictionary({ customers: [{ id: 'c8', name: 'شركة الأفق الطبية' }] });
    const words = [W('المرسل', 400, 460, 0, 0), W('إليه:', 340, 390, 0, 0), W('شركة', 280, 330, 0, 0), W('الافق', 220, 270, 0, 0), W('الطبية', 150, 210, 0, 0)];
    const img = await shieldWithImages('Files: 1. req.png (image)', [IMG], dict, RULES, stub({ words }).step) as Exclude<Awaited<ReturnType<typeof shieldWithImages>>, string>;
    expect([...img.mapping.entries()]).toEqual([['CUSTOMER_1', 'شركة الأفق الطبية']]);
    const txt = await shieldWithImages('Request from شركة الافق الطبية', [IMG], dict, RULES, stub({ words }).step) as Exclude<Awaited<ReturnType<typeof shieldWithImages>>, string>;
    expect(txt.mapping.get('CUSTOMER_1')).toBe('شركة الافق الطبية');
  });
});

describe('W3 review: items side by side keep their own box and token', () => {
  it('person, email and phone on one line (margins touching), the same email alone on another line, the person also in the text: each token restores to its own value', async () => {
    // tight spacing (4 px) and tall words (30 px: a 6 px margin) so the margins of neighbouring items overlap
    const at = (text: string, x0: number, line: number): OcrWord => ({ text, x0, y0: line * 50, x1: x0 + text.length * 10, y1: line * 50 + 30, line, pass: 0 });
    const words: OcrWord[] = [];
    let x = 0;
    for (const t of ['Attn', 'Mona', 'Farid', 'mona@alnoor.test', 'Tel:', '+974', '4412', '3456']) { words.push(at(t, x, 0)); x += t.length * 10 + 4; }
    words.push(at('mona@alnoor.test', 0, 1));
    const { step, drawn } = stub({ words });
    const r = await shieldWithImages('From Mona Farid, files: 1. card.png (image)', [IMG], DICT, RULES, step) as Exclude<Awaited<ReturnType<typeof shieldWithImages>>, string>;
    expect(r.text).toBe('From CUSTOMER_PERSON_1, files: 1. card.png (image)');
    const labelled = drawn[0]!.filter((b) => b.label);
    expect(new Set(labelled.map((b) => b.label))).toEqual(new Set(['CUSTOMER_PERSON_1', 'CUSTOMER_EMAIL_1', 'OUTSIDE_PHONE_1']));
    expect(labelled.filter((b) => b.label === 'CUSTOMER_EMAIL_1')).toHaveLength(2);
    for (const a of labelled) for (const b of labelled) if (a !== b) expect(a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1, `${a.label} / ${b.label}`).toBe(false);
    expect(Object.fromEntries(r.mapping)).toEqual({ CUSTOMER_PERSON_1: 'Mona Farid', CUSTOMER_EMAIL_1: 'mona@alnoor.test', OUTSIDE_PHONE_1: '+974 4412 3456' });
    // through the gateway: each token the model copies comes back as its own item
    const client: MessagesCreate = { beta: { messages: { create: async () => ({ content: [{ type: 'text', text: JSON.stringify({ who: 'CUSTOMER_PERSON_1', mail: 'CUSTOMER_EMAIL_1', tel: 'OUTSIDE_PHONE_1' }) }], usage: { input_tokens: 1, output_tokens: 1 } }) } } };
    const g = createGateway({ mode: 'live', dir, client, env: {} as never, dictionary: fixedDictionary(DICT), localStep: stub({ words }).step });
    expect(await g.readJson(task({ text: 'From Mona Farid, files: 1. card.png (image)' }))).toEqual({ who: 'Mona Farid', mail: 'mona@alnoor.test', tel: '+974 4412 3456' });
  });
});

describe('the OCR replay folder (fixtures only)', () => {
  it('is refused with a company in context: the image is not sent', async () => {
    const was = process.env.SPOT_OCR_REPLAY_DIR;
    process.env.SPOT_OCR_REPLAY_DIR = 'fixtures/ocr-replay';
    try {
      const { r, f } = gw(stub().step);
      expect(await runWithUsage({ tenantId: '00000000-0000-0000-0000-000000000001' }, () => r.readJson(task()))).toBeNull();
      expect(f.calls).toHaveLength(0);
      expect(r.stats.refused.local_read_failed).toBe(1);
    } finally { if (was === undefined) delete process.env.SPOT_OCR_REPLAY_DIR; else process.env.SPOT_OCR_REPLAY_DIR = was; }
  });
});

describe('W3 review 2: no black box ever crosses a protected word (an amount, an id, a date)', () => {
  const at = (text: string, x0: number, line: number, y: number, pass = 0, h = 30): OcrWord => ({ text, x0, y0: y, x1: x0 + text.length * 10, y1: y + h, line, pass });
  const crossing = (boxes: readonly LabeledBox[], words: readonly OcrWord[], texts: readonly string[]) =>
    boxes.filter((b) => words.some((w) => texts.includes(w.text) && b.x0 < w.x1 && w.x0 < b.x1 && b.y0 < w.y1 && w.y0 < b.y1));
  const run = async (words: OcrWord[], text = 'Files: 1. po.png (image)') => {
    const { step, drawn } = stub({ words });
    const r = await shieldWithImages(text, [IMG], DICT, RULES, step) as Exclude<Awaited<ReturnType<typeof shieldWithImages>>, string>;
    return { r, boxes: drawn[0] ?? [] };
  };
  it('the same token on two tight lines with "USD 1,450" between their x ranges: two boxes, never one rectangle over the amount', async () => {
    const words = [at('Buyer', 0, 0, 0), at('Al', 90, 0, 0), at('Noor', 120, 0, 0), at('Trading', 170, 0, 0), at('USD', 260, 0, 0), at('1,450', 300, 0, 0),
      at('Bill', 300, 1, 32), at('Al', 380, 1, 32), at('Noor', 410, 1, 32), at('Trading', 460, 1, 32)];
    const { boxes } = await run(words);
    const tokens = boxes.filter((b) => b.label === 'CUSTOMER_1');
    expect(tokens).toHaveLength(2);
    expect(crossing(boxes, words, ['USD', '1,450'])).toEqual([]);
  });
  it('a name 4 px from an amount: the margin is cut at the amount', async () => {
    const words = [at('Attn', 0, 0, 0), at('Mona', 50, 0, 0), at('Farid', 94, 0, 0), at('USD', 148, 0, 0), at('1,450', 182, 0, 0)];
    const { boxes } = await run(words);
    expect(boxes.some((b) => b.label === 'CUSTOMER_PERSON_1')).toBe(true);
    expect(crossing(boxes, words, ['USD', '1,450'])).toEqual([]);
  });
  it('a noisy pass reading two columns as one line, with a figure in the gap: the gap is never covered', async () => {
    const words = [
      at('Linhai', 100, 0, 100), at('Ceramics', 170, 0, 100), at('Co.,', 260, 0, 100), at('Ltd', 300, 0, 100), at('2,400', 420, 0, 100), at('KGS', 480, 0, 100),
      at('Ltd', 300, 1, 100, 3), at('Al', 560, 1, 100, 3), at('Fanax', 590, 1, 100, 3), at('Trading', 650, 1, 100, 3), at('WLL', 730, 1, 100, 3),
    ];
    const { boxes } = await run(words);
    expect(crossing(boxes, words, ['2,400', 'KGS'])).toEqual([]);
  });
  it('a month or weekday next to a figure is protected (a date is never covered)', () => {
    const words = [at('valid', 0, 0, 0), at('31', 60, 0, 0), at('Dec', 90, 0, 0), at('2026', 130, 0, 0), at('ديسمبر', 200, 1, 40), at('١٠', 270, 1, 40), at('Dec', 400, 2, 80)];
    const p = protectedWords(words, new Set());
    const has = (w: OcrWord) => p.some((b) => b.x0 === w.x0 && b.y0 === w.y0);
    expect(has(words[2]!)).toBe(true);        // "Dec" between "31" and "2026"
    expect(has(words[4]!) && has(words[5]!)).toBe(true);   // an Arabic month beside Arabic-Indic digits, and the digits themselves
    expect(has(words[6]!)).toBe(false);       // "Dec" alone on a line is not a date
  });
  it('the owner\'s option 1: a figure printed hard against the name is never covered and the image is never refused: the box is cut around it, the item counted partly visible', async () => {
    const words = [at('Attn', 0, 0, 0), at('Mona', 50, 0, 0), at('Farid', 100, 0, 0), at('2026', 149, 0, 0)];
    const { r, boxes } = await run(words);
    expect(crossing(boxes, words, ['2026'])).toEqual([]);
    expect([...r.partlyVisible]).toEqual(['CUSTOMER_PERSON_1']);
    expect(boxes.filter((b) => b.label === 'CUSTOMER_PERSON_1')).toHaveLength(1);   // the placeholder is written once, in the largest piece
    const { r: g, f } = gw(stub({ words }).step);
    expect(await g.readJson(task())).toEqual({ note: 'x' });                         // the image is sent
    expect(f.calls).toHaveLength(1);
  });
  it('another OCR pass reading the hidden item again (the same 4+ digits, same row, inside the part under the span) is not a figure: the phone is blacked out, nothing is refused', async () => {
    const words = [at('Tel:', 0, 0, 0), at('+974', 50, 0, 0), at('4412', 100, 0, 0), at('3456', 150, 0, 0), at('4412', 101, 1, 1, 2), at('USD', 300, 0, 0), at('1,450', 340, 0, 0)];
    const { r, boxes } = await run(words);
    expect(r.blackedOut).toEqual({ OUTSIDE_PHONE: 1 });
    expect(crossing(boxes, words, ['USD', '1,450'])).toEqual([]);
  });
  it('W3 review 4: "9740" read by another pass INSIDE the core of the phone\'s "+974" is a re-reading: the phone is blacked out, nothing is refused', async () => {
    const words = [at('Tel:', 0, 0, 0), at('+974', 50, 0, 0, 0, 30), at('4412', 100, 0, 0), at('3456', 150, 0, 0), { text: '9740', x0: 52, y0: 2, x1: 88, y1: 28, line: 1, pass: 2 }];
    const { r } = await run(words);
    expect(r.blackedOut).toEqual({ OUTSIDE_PHONE: 1 });
  });
});

describe('W3 review 3: the re-reading rule is narrow; a figure is never uncovered by it', () => {
  const at = (text: string, x0: number, line: number, y: number, pass = 0, h = 30, w?: number): OcrWord => ({ text, x0, y0: y, x1: x0 + (w ?? text.length * 10), y1: y + h, line, pass });
  const covers = (boxes: readonly LabeledBox[], w: OcrWord) => boxes.some((b) => b.x0 < w.x1 && w.x0 < b.x1 && b.y0 < w.y1 && w.y0 < b.y1);
  const outcome = async (words: OcrWord[]) => {
    const { step, drawn } = stub({ words });
    try { await shieldWithImages('Files: 1. a.png (image)', [IMG], DICT, RULES, step); return { refused: false, boxes: drawn[0] ?? [] }; } catch { return { refused: true, boxes: [] as LabeledBox[] }; }
  };
  it('a tall box of a skewed email reaching the next line\'s "USD 1,450": refused or not covered, never covered', async () => {
    const email = at('mona@alnoor.test', 100, 0, 0, 0, 60);   // skewed: its word box is twice a line high
    const usd = at('USD', 120, 1, 40), amt = at('1,450', 160, 1, 40);
    const o = await outcome([at('Email', 0, 0, 0), email, usd, amt]);
    expect(o.refused || (!covers(o.boxes, usd) && !covers(o.boxes, amt))).toBe(true);
  });
  it('"40HC" and "2" one or two pixels under a phone stay protected', async () => {
    const words = [at('Tel:', 0, 0, 0), at('+974', 50, 0, 0), at('4412', 100, 0, 0), at('3456', 150, 0, 0), at('40HC', 100, 1, 31, 1), at('2', 150, 1, 32, 2)];
    const o = await outcome(words);
    expect(o.refused || (!covers(o.boxes, words[4]!) && !covers(o.boxes, words[5]!))).toBe(true);
    expect(protectedWords(words, new Set([1, 2, 3])).length).toBe(2);
  });
  it('a figure 2 px into a name\'s box: cut around, never covered, not refused (option 1)', async () => {
    const words = [at('Attn', 0, 0, 0), at('Mona', 50, 0, 0), at('Farid', 100, 0, 0), at('2026', 148, 0, 0)];
    const o = await outcome(words);
    expect(o.refused).toBe(false);
    expect(covers(o.boxes, words[3]!)).toBe(false);
  });
  it('a glued "Mona:1,450" with another pass\'s separate reading of "1,450": the figure is never covered', async () => {
    const glued = at('Mona:1,450', 50, 0, 0, 0, 30, 100);   // "Mona" is under the span; ":1,450" is not
    const again = at('1,450', 100, 1, 0, 2, 30, 50);
    const o = await outcome([at('Attn', 0, 0, 0), glued, again]);
    expect(o.refused || !covers(o.boxes, again)).toBe(true);
  });
  it('"005" read by another pass inside "Freight" (a name being hidden) is a re-reading: no refusal', async () => {
    const words = [at('Nahar', 0, 0, 0), at('Freight', 60, 0, 0), at('Co.', 140, 0, 0), { text: '005', x0: 70, y0: 3, x1: 120, y1: 27, line: 1, pass: 1 } as OcrWord];
    const o = await outcome(words);
    expect(o.refused).toBe(false);
    expect(o.boxes.some((b) => b.label === 'OUTSIDE_1')).toBe(true);
  });
  it('a real figure whose box is only 50% inside a name\'s core (printed overlapping it): cut around, never covered, not refused (option 1)', async () => {
    for (const pass of [0, 2]) {
      const fig = at('2026', 125, 1, 0, pass);
      const o = await outcome([at('Attn', 0, 0, 0), at('Mona', 50, 0, 0), at('Farid', 100, 0, 0), fig]);
      expect(o.refused).toBe(false);
      expect(covers(o.boxes, fig)).toBe(false);
    }
  });
});

