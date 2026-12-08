// The placeholder's fitting in its box (round 4.1; W3 review, blocking 2): however the token is fitted, the box never crosses an amount, an id or a date (any word with a digit) or another box;
// when there is no room the token is written smaller than the minimum, never abbreviated and never left out.
import { describe, expect, it } from 'vitest';
import type { AvoidBox } from '@spot/kernel';
import { canvasModule } from '@spot/filetext';
import { blackOutBoxes, fitLabel, FLOOR_TOKEN_PX, MIN_TOKEN_PX } from '../src/local-step.ts';

const measure = (t: string, px: number) => t.length * px * 0.6;   // a plain sans font, about 0.6 em a character
const cross = (a: { x0: number; y0: number; x1: number; y1: number }, b: { x0: number; y0: number; x1: number; y1: number }) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;
const size = { w: 1000, h: 400 };

describe('fitLabel', () => {
  it('a short name between two protected words: no protected box is crossed; the token is written smaller, whole', () => {
    const box = { x0: 200, y0: 100, x1: 280, y1: 120 };   // "Ali", 40 px wide
    const avoid: AvoidBox[] = [{ x0: 120, y0: 100, x1: 196, y1: 120, protect: true }, { x0: 284, y0: 100, x1: 370, y1: 120, protect: true }];   // "USD 1,450" | "2026-12-20"
    const f = fitLabel(box, 'CUSTOMER_PERSON_1', avoid, [], size, measure);
    for (const a of avoid) expect(cross(f.box, a)).toBe(false);
    expect(f.fit).toBe('small');
    expect(f.lines.join('')).toBe('CUSTOMER_PERSON_1');
    expect(f.px).toBeLessThan(MIN_TOKEN_PX);
    expect(f.px).toBeGreaterThanOrEqual(FLOOR_TOKEN_PX);
    expect(measure('CUSTOMER_PERSON_1', f.px)).toBeLessThanOrEqual(f.box.x1 - f.box.x0);
  });
  it('another placeholder\'s box is never crossed either', () => {
    const box = { x0: 200, y0: 100, x1: 240, y1: 120 };
    const others = [{ x0: 150, y0: 98, x1: 198, y1: 122 }, { x0: 242, y0: 98, x1: 300, y1: 122 }];
    const f = fitLabel(box, 'OUTSIDE_PERSON_1', [], others, size, measure);
    for (const o of others) expect(cross(f.box, o)).toBe(false);
  });
  it('with blank paper beside it the box widens and the token stays at or above the minimum; a neighbour with no digit may be covered, one with a digit never', () => {
    const box = { x0: 200, y0: 100, x1: 240, y1: 120 };
    expect(fitLabel(box, 'CUSTOMER_PERSON_1', [], [], size, measure)).toMatchObject({ fit: 'widened' });
    const word: AvoidBox = { x0: 244, y0: 100, x1: 400, y1: 120, protect: false };
    const digit: AvoidBox = { x0: 120, y0: 100, x1: 196, y1: 120, protect: true };
    const f = fitLabel(box, 'CUSTOMER_PERSON_1', [word, digit], [], size, measure);
    expect(f.fit).toBe('over_neighbour');
    expect(cross(f.box, digit)).toBe(false);
    expect(f.px).toBeGreaterThanOrEqual(MIN_TOKEN_PX);
  });
});

describe('the last check before drawing', () => {
  it('a box over a protected word is refused (fail closed); a safe one is drawn', async () => {
    const { createCanvas } = canvasModule();
    const c = createCanvas(400, 100); const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, 400, 100);
    const img = { mediaType: 'image/png' as const, data: new Uint8Array(await c.encode('png')) };
    const amount: AvoidBox = { x0: 200, y0: 40, x1: 260, y1: 60, protect: true };
    await expect(blackOutBoxes(img, [{ x0: 190, y0: 38, x1: 230, y1: 62, label: 'CUSTOMER_1' }], [amount])).rejects.toThrow(/protected word/);
    await expect(blackOutBoxes(img, [{ x0: 20, y0: 38, x1: 190, y1: 62, label: 'CUSTOMER_1' }], [amount])).resolves.toMatchObject({ mediaType: 'image/png' });
  });
  it('a date word marked protected (a month next to a figure) is never covered by a widened label', () => {
    const box = { x0: 200, y0: 100, x1: 240, y1: 120 };
    const dec: AvoidBox = { x0: 244, y0: 100, x1: 274, y1: 120, protect: true };
    const word: AvoidBox = { x0: 120, y0: 100, x1: 196, y1: 120, protect: false };
    const f = fitLabel(box, 'CUSTOMER_PERSON_1', [dec, word], [], size, measure);
    expect(cross(f.box, dec)).toBe(false);
  });
});

describe('too small to label', () => {
  it('when even 6 px will not fit between protected words, the item is blacked out with no token (no_label), still never crossing them', () => {
    const box = { x0: 200, y0: 100, x1: 212, y1: 110 };   // a 12 px name in 10 px print
    const avoid: AvoidBox[] = [{ x0: 150, y0: 100, x1: 198, y1: 110, protect: true }, { x0: 214, y0: 100, x1: 260, y1: 110, protect: true }];
    const f = fitLabel(box, 'CUSTOMER_PERSON_1', avoid, [], size, measure);
    expect(f).toMatchObject({ fit: 'no_label', lines: [] });
    for (const a of avoid) expect(cross(f.box, a)).toBe(false);
  });
});

