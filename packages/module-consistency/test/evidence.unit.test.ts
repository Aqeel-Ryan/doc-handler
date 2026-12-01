import { describe, expect, it } from 'vitest';
import type { LayoutDoc } from '@marsa/kernel';
import { snippetFor, SNIPPET_MAX } from '../src/extract/evidence.ts';

const bbox = { x0: 0, y0: 0, x1: 1, y1: 1 };
const layout = (texts: string[], page = 1): LayoutDoc['pages'][number] => ({ page, width: 100, height: 100, blocks: texts.map((t, i) => ({ id: `p${page}.b${i}`, page, text: t, bbox, dir: 'ltr' as const, line: i })) });
const doc = (...pages: LayoutDoc['pages']): LayoutDoc => ({ source: 'ocr', provider: 't', pageCount: pages.length, pages, needsOcr: false });

describe('snippetFor', () => {
  it('is the cited line with the line before (the label) and after, marking the neighbours', () => {
    const l = doc(layout(['PACKING LIST', 'Gross weight', '18,240.00 KGS', 'Net weight', '17,560.00 KGS']));
    expect(snippetFor(l, ['p1.b2'])).toBe('(Gross weight) ⏎ 18,240.00 KGS ⏎ (Net weight)');
  });
  it('joins several cited lines and stays on one page', () => {
    const l = doc(layout(['A', 'B', 'C', 'D', 'E']), layout(['X', 'Y'], 2));
    expect(snippetFor(l, ['p1.b1', 'p1.b2', 'p2.b0'])).toBe('(A) ⏎ B ⏎ C ⏎ (D)');
  });
  it('works at the top and bottom of a page, and in reading order whatever the block order', () => {
    const l = doc(layout(['first', 'second', 'third']));
    expect(snippetFor(l, ['p1.b0'])).toBe('first ⏎ (second)');
    expect(snippetFor(l, ['p1.b2'])).toBe('(second) ⏎ third');
    const shuffled = doc({ ...layout(['one', 'two', 'three']), blocks: [...layout(['one', 'two', 'three']).blocks].reverse() });
    expect(snippetFor(shuffled, ['p1.b1'])).toBe('(one) ⏎ two ⏎ (three)');
  });
  it('is null when nothing is cited or the block is unknown, and is shortened when long', () => {
    expect(snippetFor(doc(layout(['a'])), [])).toBeNull();
    expect(snippetFor(doc(layout(['a'])), ['nope'])).toBeNull();
    const long = snippetFor(doc(layout(['x'.repeat(2000)])), ['p1.b0'])!;
    expect(long.length).toBeLessThanOrEqual(SNIPPET_MAX);
    expect(long.endsWith('…')).toBe(true);
  });
  it('keeps Arabic text and collapses whitespace', () => {
    expect(snippetFor(doc(layout(['الوزن   الإجمالي', '١٢٠٠  كجم'])), ['p1.b1'])).toBe('(الوزن الإجمالي) ⏎ ١٢٠٠ كجم');
  });
});
