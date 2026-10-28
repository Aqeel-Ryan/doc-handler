import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { MAX_SEGMENTS, SegmentedBar, ValuesBar, segmentStates } from '../components/features/shipment/ReviewProgress';

describe('segmentStates', () => {
  it('marks seen items done or skipped, the current one, and the rest not started', () => {
    expect(segmentStates(['a', 'b'], ['b'], 3, 5)).toEqual(['done', 'skipped', 'current', 'todo', 'todo']);
  });
  it('first item of two', () => {
    expect(segmentStates([], [], 1, 2)).toEqual(['current', 'todo']);
  });
});

describe('SegmentedBar', () => {
  const html = (n: number, index: number, skip: number[] = []) => {
    const seen = Array.from({ length: index - 1 }, (_, i) => `d${i}`);
    return renderToStaticMarkup(createElement(SegmentedBar, { states: segmentStates(seen, skip.map((i) => `d${i}`), index, n), index }));
  };
  it('draws one segment per item with its state', () => {
    const out = html(4, 3, [0]);
    expect(out.match(/data-state="skipped"/g)).toHaveLength(1);
    expect(out.match(/data-state="done"/g)).toHaveLength(1);
    expect(out.match(/data-state="current"/g)).toHaveLength(1);
    expect(out.match(/data-state="todo"/g)).toHaveLength(1);
  });
  it('is a progressbar with a label, values, and announces skipped items in text', () => {
    const out = html(4, 3, [0]);
    expect(out).toContain('role="progressbar"');
    expect(out).toContain('aria-valuemin="0"');
    expect(out).toContain('aria-valuemax="4"');
    expect(out).toContain('aria-valuenow="1"');
    expect(out).toContain('Item 3 of 4');
    expect(out).toContain('aria-label="Item 1: skipped"');
    expect(out).toContain('aria-label="Item 2: done"');
    expect(out).toContain('aria-label="Item 3: current"');
    expect(out).toContain('aria-label="Item 4: not started"');
  });
  it('makes visited items links back to them, not the current or later ones', () => {
    const states = segmentStates(['a', 'b'], ['b'], 3, 4);
    const out = renderToStaticMarkup(createElement(SegmentedBar, { states, index: 3, hrefs: ['/review/a', '/review/b'] }));
    expect(out.match(/<a /g)).toHaveLength(2);
    expect(out).toContain('href="/review/a"');
    expect(out).toContain('href="/review/b"');
    expect(out).toContain('Item 2: skipped. Go back to it');
    expect(out).toContain('aria-label="Item 3: current"');
    expect(out).toContain('aria-label="Item 4: not started"');
    expect(out.match(/data-state=/g)).toHaveLength(4);
  });
  it(`switches to one continuous bar above ${MAX_SEGMENTS} items`, () => {
    const seg = html(MAX_SEGMENTS, 1);
    expect(seg).not.toContain('continuous');
    expect(seg.match(/data-state=/g)).toHaveLength(MAX_SEGMENTS);
    const one = html(MAX_SEGMENTS + 1, 4);
    expect(one).toContain('continuous');
    expect(one).not.toContain('data-state=');
    expect(one).toContain('Item 4 of 13');
    expect(one).toContain('aria-valuemax="13"');
    expect(one).toContain('aria-valuenow="3"');
    expect(one).toMatch(/inline-size:23\.07/);
  });
});

describe('ValuesBar', () => {
  it('shows done of total', () => {
    const out = renderToStaticMarkup(createElement(ValuesBar, { done: 1, total: 2, label: 'Values' }));
    expect(out).toContain('aria-valuenow="1"');
    expect(out).toContain('aria-valuemax="2"');
    expect(out).toContain('inline-size:50%');
  });
  it('is empty for no values', () => {
    expect(renderToStaticMarkup(createElement(ValuesBar, { done: 0, total: 0, label: 'Values' }))).toContain('inline-size:0%');
  });
});
