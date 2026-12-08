// Round 4.0: the reading checks on image-read figures (rule 7 (b), the second reading, far from earlier confirmed quotes on this lane). Pure parts and the second reading with a fake reader.
// Section 8 test 8 of docs/plans/LEARNING.md is here (pure) and in checks.db.test.ts (through the service and the sourcing view).
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { JsonReader, JsonTask } from '@spot/kernel';
import {
  farFrom, median, quoteArithmetic, quoteReadingsDiffer, enquiryReadingsDiffer, readPartnerQuoteFromImagesDetailed, readEnquiryFromImagesDetailed, prepareImages, secondReadingOfQuote, secondReadingOfEnquiry,
  TWO_READINGS_KEY, VISION_QUOTE_INSTRUCTIONS, VISION_QUOTE_SECOND_INSTRUCTIONS, VISION_ENQUIRY_SECOND_INSTRUCTIONS, VISION_READ_TASK, VISION_SECOND_TASK,
} from '../src/index.ts';
import { att, ctx, enquiryAnswer, jpeg, sheet } from './kit.ts';

const line = (o: Record<string, unknown>) => ({ section: 'freight', label: 'Ocean freight', currency: 'USD', amount: 1450, qty: null, stated_total: null, ...o });

describe('rule 7 (b): arithmetic inside the same document (section 8 test 8)', () => {
  it('rate x quantity = the stated total: the rate is confirmed by arithmetic, with the sum shown', () => {
    const a = quoteArithmetic({ currency: 'USD', unit_amount: 1450, charges: [line({ qty: 2, stated_total: 2900, all_in: true })] });
    expect(a.rate).toMatchObject({ sum: '1,450 x 2 = 2,900', holds: true, proves: 'rate' });
    expect(a.broken).toEqual([]);
  });
  it('the parts add up to the all-in total: the rate is confirmed, the sum shown; the freight parts alone or all the parts may add up', () => {
    const parts = [line({ all_in: true, amount: 1450, label: 'All in' }), line({ part: true, amount: 1200, label: 'O/F' }), line({ part: true, amount: 250, label: 'BAF' })];
    expect(quoteArithmetic({ currency: 'USD', unit_amount: 1450, charges: parts }).rate?.sum).toBe('1,200 + 250 = 1,450');
    const withThc = [...parts.slice(0, 2), line({ part: true, amount: 100, label: 'BAF' }), line({ part: true, section: 'origin', amount: 150, label: 'THC' })];
    expect(quoteArithmetic({ currency: 'USD', unit_amount: 1450, charges: withThc }).rate?.sum).toBe('1,200 + 100 + 150 = 1,450');
  });
  it('a broken identity is shown as "does not add up" and leaves the rate with "Still need you" (it forces review)', () => {
    const a = quoteArithmetic({ currency: 'USD', unit_amount: 1450, charges: [line({ qty: 2, stated_total: 3000, all_in: true })] });
    expect(a.rate).toBeNull();
    expect(a.broken).toEqual([expect.objectContaining({ sum: '1,450 x 2 = 2,900', stated: '3,000', holds: false })]);
    const p = quoteArithmetic({ currency: 'USD', unit_amount: 1450, charges: [line({ all_in: true }), line({ part: true, amount: 1200 }), line({ part: true, amount: 200 })] });
    expect(p.rate).toBeNull();
    expect(p.broken[0]).toMatchObject({ sum: '1,200 + 200 = 1,400', stated: '1,450' });
  });
  it('to the cent after rounding each line to 2 places', () => {
    expect(quoteArithmetic({ currency: 'USD', unit_amount: 12.505, charges: [line({ amount: 12.505, qty: 3, stated_total: 37.53, all_in: true })] }).rate).not.toBeNull();   // 12.51 x 3 = 37.53
    expect(quoteArithmetic({ currency: 'USD', unit_amount: 12.5, charges: [line({ amount: 12.5, qty: 3, stated_total: 37.6, all_in: true })] }).rate).toBeNull();
  });
  it('a line that is not the rate is proved as a line only; a person\'s hand line never counts; another currency never proves the rate', () => {
    const a = quoteArithmetic({ currency: 'USD', unit_amount: 1450, charges: [line({ section: 'origin', label: 'THC', amount: 150, qty: 2, stated_total: 300 })] });
    expect(a.rate).toBeNull();
    expect(a.holds).toEqual([expect.objectContaining({ label: 'THC', sum: '150 x 2 = 300', proves: 'line' })]);
    expect(quoteArithmetic({ currency: 'USD', unit_amount: 1450, charges: [line({ qty: 2, stated_total: 2900, all_in: true, hand: true })] }).rate).toBeNull();
    expect(quoteArithmetic({ currency: 'USD', unit_amount: 1450, charges: [line({ qty: 2, stated_total: 2900, all_in: true, currency: 'EUR' })] }).rate).toBeNull();
  });
  it('a quote with no identity proves nothing and breaks nothing', () => {
    expect(quoteArithmetic({ currency: 'USD', unit_amount: 1450, charges: [] })).toEqual({ rate: null, holds: [], broken: [] });
  });
});

/** A reader that gives the first reading's answer to task vision-read and the second's to vision-read-second. */
function twoReader(first: unknown, second: unknown): JsonReader & { tasks: JsonTask[] } {
  const r = { id: 'fake', failures: 0, tasks: [] as JsonTask[], async readJson(t: JsonTask) { r.tasks.push(t); return t.name === VISION_SECOND_TASK ? second : first; } };
  return r;
}
const files = () => [att('rates.jpg', jpeg())];

describe('the second reading of a partner\'s image price', () => {
  it('is a second call: task vision-read-second, the vision prompt with the second-reading paragraph, the same images', async () => {
    const r = twoReader(sheet(), sheet());
    const prepared = await prepareImages(files());
    await secondReadingOfQuote(prepared, r, ctx(), await readPartnerQuoteFromImagesDetailed(prepared, r, ctx()));
    expect(r.tasks.map((t) => t.name)).toEqual([VISION_READ_TASK, VISION_SECOND_TASK]);
    expect(r.tasks[1]!.instructions).toBe(VISION_QUOTE_SECOND_INSTRUCTIONS);
    expect(r.tasks[1]!.instructions.startsWith(VISION_QUOTE_INSTRUCTIONS)).toBe(true);
    expect(r.tasks[1]!.images).toEqual(r.tasks[0]!.images);
    expect(VISION_ENQUIRY_SECOND_INSTRUCTIONS).toMatch(/second, independent reader/);
  });
  it('two readings agreeing: no flag (evidence two_readings "agree")', async () => {
    const r = twoReader(sheet(), sheet());
    const prepared = await prepareImages(files());
    const d = await secondReadingOfQuote(prepared, r, ctx(), await readPartnerQuoteFromImagesDetailed(prepared, r, ctx()));
    if (d.result.kind !== 'quote') throw new Error(d.result.kind);
    expect(d.result.evidence[TWO_READINGS_KEY]).toBe('agree');
  });
  it('two readings differing: the field is flagged, and the quote keeps the FIRST reading (never a picked value)', async () => {
    const other = sheet({ unit_amount: 1580, price_evidence: 'Shanghai to Hamad 40HC USD 1580 per container', transit_days: 26, transit_evidence: 'Transit 26 days' });
    const r = twoReader(sheet(), other);
    const prepared = await prepareImages(files());
    const first = await readPartnerQuoteFromImagesDetailed(prepared, r, ctx());
    const d = await secondReadingOfQuote(prepared, r, ctx(), first);
    if (d.result.kind !== 'quote' || first.result.kind !== 'quote') throw new Error('not a quote');
    expect(d.result.evidence[TWO_READINGS_KEY]).toBe('unit_amount,transit_days');
    expect(d.result).toMatchObject({ unit_amount: 1850, transit_days: 28, confidence: 'unsure', readFromImage: true });
    expect({ ...d.result, evidence: first.result.evidence }).toEqual(first.result);   // only the mark was added
    expect(JSON.stringify(d.result)).not.toMatch(/1580|"26"/);   // the second reading's figures are kept nowhere
  });
  it('no second reading, no mark: a failed or unusable second answer, or a second reading that gives no single price', async () => {
    for (const second of [null, { garbage: true }, sheet({ legible: false, legibility_note: 'blurred' })]) {
      const r = twoReader(sheet(), second);
      const prepared = await prepareImages(files());
      const d = await secondReadingOfQuote(prepared, r, ctx(), await readPartnerQuoteFromImagesDetailed(prepared, r, ctx()));
      if (d.result.kind !== 'quote') throw new Error(d.result.kind);
      expect(d.result.evidence[TWO_READINGS_KEY]).toBeUndefined();
    }
  });
  it('a rate already confirmed by arithmetic is not read a second time (LEARNING.md 3.7: saves most of the cost)', async () => {
    const proved = sheet({ charges: [{ section: 'freight', label: 'Ocean freight', currency: 'USD', amount: 1850, basis: 'per_container', basis_said: '40HC', qty: 2, stated_total: 3700, all_in: true, part: false, evidence: 'Ocean freight USD 1850 x 2 = USD 3700' }] });
    const r = twoReader(proved, sheet({ unit_amount: 1 }));
    const prepared = await prepareImages(files());
    const first = await readPartnerQuoteFromImagesDetailed(prepared, r, ctx());
    if (first.result.kind !== 'quote') throw new Error(first.result.kind);
    expect(quoteArithmetic(first.result).rate?.sum).toBe('1,850 x 2 = 3,700');
    await secondReadingOfQuote(prepared, r, ctx(), first);
    expect(r.tasks.map((t) => t.name)).toEqual([VISION_READ_TASK]);
  });
  it('the compare returns field names only, null when there is nothing to compare', () => {
    const q = { kind: 'quote', unit_amount: 1850, transit_days: 28, valid_until: '2026-12-31' } as never;
    expect(quoteReadingsDiffer(q, null)).toBeNull();
    expect(quoteReadingsDiffer(q, { result: { kind: 'unreadable', reason: 'x' }, notes: [], files: [], reads: 1, failed: false })).toBeNull();
    expect(quoteReadingsDiffer(q, { result: { ...(q as object), kind: 'quote' } as never, notes: [], files: [], reads: 1, failed: true })).toBeNull();
    expect(quoteReadingsDiffer(q, { result: { kind: 'quote', unit_amount: 1850, transit_days: null, valid_until: '2026-12-31' } as never, notes: [], files: [], reads: 1, failed: false })).toEqual(['transit_days']);
  });
});

describe('the second reading of a customer\'s request image', () => {
  it('agreeing: no field is marked; differing: only the differing figure is marked, its value stays the first reading\'s', async () => {
    const prepared = await prepareImages(files());
    const same = twoReader(enquiryAnswer(), enquiryAnswer());
    const a = await secondReadingOfEnquiry(prepared, same, { today: new Date('2026-11-12') }, await readEnquiryFromImagesDetailed(prepared, same, { today: new Date('2026-11-12') }));
    if (a.result.kind !== 'read') throw new Error(a.result.kind);
    expect(a.result.read.fields.filter((f) => f.readings)).toEqual([]);
    expect(same.tasks.map((t) => t.name)).toEqual([VISION_READ_TASK, VISION_SECOND_TASK]);
    const otherLine = 'Please quote 2 x 40HC tiles from Shanghai to Jebel Ali FOB, ready 2026-12-20, 21000 kg';
    const diff = twoReader(enquiryAnswer(), enquiryAnswer({ weight_kg: 21000, weight_kg_evidence: otherLine, goods: 'marble', goods_evidence: 'marble' }));
    const b = await secondReadingOfEnquiry(prepared, diff, { today: new Date('2026-11-12') }, await readEnquiryFromImagesDetailed(prepared, diff, { today: new Date('2026-11-12') }));
    if (b.result.kind !== 'read') throw new Error(b.result.kind);
    expect(b.result.read.fields.filter((f) => f.readings === 'differ').map((f) => f.name)).toEqual(['weight_kg']);   // goods are words: never compared
    expect(b.result.read.facts.weightKg).toBe(24000);
    expect(b.result.read.fields.find((f) => f.name === 'weight_kg')!.value).toBe(24000);
  });
  it('a figure proved by arithmetic inside its own sentence is not read again; with no figure left, no second call', async () => {
    const sum = '2 x 12,000 kg = 24,000 kg, 2 x 40HC tiles from Shanghai to Jebel Ali';
    const only = { ...enquiryAnswer({ weight_kg_evidence: sum }), container_count: 0, container_count_evidence: '', container_count_file: 0, ready_date: '', ready_date_evidence: '', ready_date_file: 0 };
    const r = twoReader(only, enquiryAnswer({ weight_kg: 1 }));
    const prepared = await prepareImages(files());
    await secondReadingOfEnquiry(prepared, r, { today: new Date('2026-11-12') }, await readEnquiryFromImagesDetailed(prepared, r, { today: new Date('2026-11-12') }));
    expect(r.tasks.map((t) => t.name)).toEqual([VISION_READ_TASK]);
  });
  it('the compare is null when the second reading gave nothing usable', () => {
    expect(enquiryReadingsDiffer([{ name: 'weight_kg', value: 1, evidence: 'x', attachmentId: null, filename: null }], null)).toBeNull();
    expect(enquiryReadingsDiffer([{ name: 'weight_kg', value: 1, evidence: 'x', attachmentId: null, filename: null }], { result: { kind: 'unreadable', reason: 'x', files: [], notes: [] }, reads: 1, failed: false })).toBeNull();
  });
});

describe('far from earlier confirmed quotes on this lane', () => {
  it('fewer than 3 earlier confirmed quotes: never flagged, however far', () => {
    expect(farFrom(5000, [])).toBe(false);
    expect(farFrom(5000, [1000, 1000])).toBe(false);
  });
  it('3 or more: flagged only beyond 40% from their median', () => {
    expect(median([1000, 1100, 5000])).toBe(1100);
    expect(median([1000, 1100, 1200, 1300])).toBe(1150);
    expect(farFrom(1500, [1000, 1100, 1200])).toBe(false);   // +36%
    expect(farFrom(1600, [1000, 1100, 1200])).toBe(true);    // +45%
    expect(farFrom(600, [1000, 1100, 1200])).toBe(true);     // -45%
    expect(farFrom(700, [1000, 1100, 1200])).toBe(false);    // -36%
  });
  it('the flag is a yes or no: the check gives no number, no advice', () => {
    expect(typeof farFrom(1600, [1000, 1100, 1200])).toBe('boolean');
  });
});

describe('the checks never touch the price', () => {
  it('the comparison, the margin and the quotation do not read the checks (a source scan of packages/quoting)', () => {
    const root = path.resolve(import.meta.dirname, '../../quoting/src');
    const all: string[] = [];
    (function walk(d: string) { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (/\.ts$/.test(e.name)) all.push(fs.readFileSync(p, 'utf8')); } })(root);
    const src = all.join('\n');
    expect(src).not.toMatch(/image_checks|two_readings|withImageChecks|imageChecksOf|earlierConfirmedRates|@spot\/vision/);
  });
});
