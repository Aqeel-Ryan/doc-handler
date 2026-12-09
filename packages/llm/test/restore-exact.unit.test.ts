// Round 5.1 (pl09): a placeholder the gateway issued, written exactly, is restored WHATEVER FOLLOWS IT; the loose spellings keep their digit lookahead. And an alias (Fix B: a losing token
// restored as the winner's) stays within the same kind of thing.
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ALL_RULES, buildDictionary, restoreDeep, restoreString } from '../src/index.ts';
import { shieldWithImages } from '../src/local-read.ts';
import type { JsonTaskImage, LocalImageStep, OcrWord } from '@spot/kernel';

const M = new Map([['CUSTOMER_1', 'Eastgate Building Materials'], ['CUSTOMER_PERSON_1', 'Tariq Mansour'], ['CUSTOMER_EMAIL_1', 'tariq@eastgate.test']]);

describe('restoring an issued token whatever follows it', () => {
  it('"CUSTOMER_1 2nd Industrial City" restores (the address printed beside the box)', () => {
    expect(restoreString('CUSTOMER_1 2nd Industrial City, Dammam', M)).toBe('Eastgate Building Materials 2nd Industrial City, Dammam');
    expect(restoreString('CUSTOMER_1 2', M)).toBe('Eastgate Building Materials 2');
    expect(restoreString('CUSTOMER_1-2 and CUSTOMER_1 3rd, CUSTOMER_PERSON_1 12 Main St', M)).toBe('Eastgate Building Materials-2 and Eastgate Building Materials 3rd, Tariq Mansour 12 Main St');
    expect(restoreDeep({ evidence: 'CUSTOMER_1 2nd Industrial City', name: 'CUSTOMER_1' }, M)).toEqual({ ok: true, value: { evidence: 'Eastgate Building Materials 2nd Industrial City', name: 'Eastgate Building Materials' } });
  });
  it('an exact token this call did not issue is still a leak, followed by a figure or not', () => {
    expect(restoreString('CUSTOMER_99 2nd Street', M)).toBeNull();
    expect(restoreDeep({ a: 'OUTSIDE_3 4th floor' }, M)).toEqual({ ok: false, reason: 'leak' });
  });
  it('the loose spellings keep their lookahead: "Customer 1 2" is not read as a token, "Customer 1" still is', () => {
    expect(restoreString('Customer 1 2', M)).toBe('Customer 1 2');
    expect(restoreString('customer-1 3', M)).toBe('customer-1 3');
    expect(restoreString('Customer 1 / customer-1 / CUSTOMER1', M)).toBe('Eastgate Building Materials / Eastgate Building Materials / Eastgate Building Materials');
    expect(restoreString('لدىCUSTOMER_1', M)).toBe('لدىEastgate Building Materials');
  });
});

const ROOT = path.resolve(import.meta.dirname, '../../..');
describe('an alias never crosses kinds', () => {
  const was = process.env.SPOT_OCR_REPLAY_DIR;
  beforeAll(() => { process.env.SPOT_OCR_REPLAY_DIR = path.join(ROOT, 'fixtures/ocr-replay'); });
  afterAll(() => { if (was === undefined) delete process.env.SPOT_OCR_REPLAY_DIR; else process.env.SPOT_OCR_REPLAY_DIR = was; });

  it('a losing email box is not given a person\'s name: it keeps its own value', async () => {
    // two readings of one place: the record's name "Tariq Mansour" (rank first) over the word that is also the start of an address read by a weaker pass
    const words: OcrWord[] = [
      { text: 'Attn', x0: 0, y0: 20, x1: 40, y1: 50, line: 0, pass: 0 },
      { text: 'tariq.mansour@eastgate.test', x0: 50, y0: 20, x1: 330, y1: 50, line: 0, pass: 0 },
      { text: 'Tariq', x0: 50, y0: 20, x1: 100, y1: 50, line: 1, pass: 1 }, { text: 'Mansour', x0: 105, y0: 20, x1: 180, y1: 50, line: 1, pass: 1 },
    ];
    const step: LocalImageStep = { engine: 'stub', ocr: async () => words, blackOut: async (i: JsonTaskImage) => ({ mediaType: i.mediaType, data: new Uint8Array(i.data) }) };
    const dict = buildDictionary({ persons: [{ id: 'u1', name: 'Tariq Mansour', kind: 'CUSTOMER' }], emails: [{ address: 'tariq.mansour@eastgate.test', kind: 'CUSTOMER' }] });
    const img: JsonTaskImage = { mediaType: 'image/png', data: new Uint8Array([1]) };
    const r = await shieldWithImages('x', [img], dict, ALL_RULES, step);
    if (typeof r === 'string') throw new Error(r);
    for (const [tok, val] of r.mapping) {
      const email = tok.replace(/_\d+$/, '').endsWith('_EMAIL');
      expect(email, `${tok} -> ${val}`).toBe(/@/.test(val));
    }
  });

  it('on every one of the 32 fixture cases no token restores to a value of another kind (email, person or company, phone)', async () => {
    const load = (rel: string): Promise<Record<string, unknown>> => import(path.join(ROOT, rel) as string) as Promise<Record<string, unknown>>;
    const { prepareImages, taskImages, LOCAL_STEP } = await import('../../vision/src/index.ts');
    const sets: Array<[string, Array<{ id: string; files: string[]; mimeTypes: string[] }>, unknown]> = [
      ['image-cases', (await load('fixtures/image-cases/index.ts')).IMAGE_CASES as never, (await load('fixtures/shield/dictionary.ts')).FIXTURE_DICTIONARY],
      ['image-cases-planted', (await load('fixtures/image-cases-planted/index.ts')).PLANTED_CASES as never, (await load('fixtures/image-cases-planted/dictionary.ts')).PLANTED_DICTIONARY],
    ];
    let tokens = 0;
    for (const [dir, cases, dict] of sets) for (const c of cases) {
      const files = c.files.map((f, i) => ({ filename: path.basename(f), mime: c.mimeTypes[i] ?? '', bytes: new Uint8Array(fs.readFileSync(path.join(ROOT, 'fixtures', dir, f))) }));
      const r = await shieldWithImages('x', taskImages((await prepareImages(files)).files), dict as never, ALL_RULES, LOCAL_STEP);
      if (typeof r === 'string') throw new Error(`${c.id}: ${r}`);
      for (const [tok, val] of r.mapping) {
        tokens++;
        const cls = tok.replace(/_\d+$/, '');
        const isAddr = /@/.test(val);
        if (cls.endsWith('_EMAIL')) expect(isAddr, `${c.id}: ${tok} -> ${val}`).toBe(true);
        else if (!/_(PHONE|DOMAIN)$/.test(cls)) expect(isAddr, `${c.id}: ${tok} -> ${val}`).toBe(false);
        if (cls.endsWith('_PHONE')) expect(isAddr, `${c.id}: ${tok} -> ${val}`).toBe(false);
      }
    }
    expect(tokens).toBeGreaterThan(100);
  }, 600_000);
});
