// Round 5.1b: a text PDF through prepareImages: the table pages as rebuilt text, a page whose table cannot be rebuilt with confidence as an image (through the black-out path in the gateway), never a document.
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { pageTextBlock, prepareImages, taskImages } from '../src/index.ts';

const ROOT = path.resolve(import.meta.dirname, '../../..');
const att = (id: string) => ({ id, filename: `${id}.pdf`, mime: 'application/pdf', bytes: new Uint8Array(fs.readFileSync(path.join(ROOT, 'fixtures/rate-sheets', `${id}.pdf`))) });

describe('a text PDF, page by page', () => {
  it('"leave" (the default): an all-text PDF is not sent from here, as before; its kinds are recorded', async () => {
    const p = await prepareImages([att('rs01')]);
    expect(p.files).toHaveLength(0);
    expect(p.results[0]).toMatchObject({ status: 'text', pageKinds: { rebuilt: 1, plain: 0, image: 0 } });
  });
  it('"send" (the partner-quote reader): the rebuilt table text goes in the call\'s text, no image, no document', async () => {
    const p = await prepareImages([att('rs01')], { textPdfs: 'send' });
    expect(p.files).toHaveLength(1);
    expect(p.files[0]!.images).toEqual([]);
    expect(p.results[0]).toMatchObject({ status: 'read', pageKinds: { rebuilt: 1, plain: 0, image: 0 } });
    expect(pageTextBlock(p.files)).toContain('The same table, each figure with its column:\nColumns: Ocean freight (USD): 20GP, 40GP, 40HC.');
    expect(pageTextBlock(p.files)).toContain('Shanghai | Jebel Ali | 20GP: 1,150 | 40GP: 1,850 | 40HC: 1,900');
    expect(taskImages(p.files)).toEqual([]);
    expect(p.reads).toBe(0);   // no image read is spent on a text page
  });
  it('a table page that cannot be rebuilt with confidence is rendered to an image, and so is every other page of that PDF (one form per PDF); each counts as an image read', async () => {
    const p = await prepareImages([att('rs04')], { textPdfs: 'send' });
    expect(p.files[0]!.images).toHaveLength(2);
    expect(p.files[0]!.images![0]!.mediaType).toBe('image/jpeg');
    expect(p.files[0]!.pageText).toBeUndefined();   // never text and images of one PDF in one call
    expect(p.results[0]).toMatchObject({ status: 'read', pageKinds: { rebuilt: 0, plain: 0, image: 2 } });
    expect(p.reads).toBe(2);
    const rotated = await prepareImages([att('rs05')], { textPdfs: 'send' });
    expect(rotated.files[0]!.images).toHaveLength(1);
    expect(rotated.files[0]!.pageText ?? []).toEqual([]);
    expect(rotated.files[0]!.document).toBeUndefined();
  });
});
