import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { bodyFacts } from '../components/assistant/ConfirmCard';
import { Markdown } from '../components/assistant/Markdown';
import { NOT_KEPT } from '../lib/aqeel';
import { AR } from '../lib/ar-strings';

const web = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p: string) => fs.readFileSync(path.join(web, p), 'utf8');
const html = (text: string) => renderToStaticMarkup(createElement(Markdown, { text }));

describe("Aqeel's answers are shown as plain text", () => {
  it('paragraphs, and lines starting "- " as a list', () => {
    expect(html('Waiting for:\n- a price from Alpha\n- the customer\n\nNothing else.')).toBe(
      '<div class="md"><p dir="auto">Waiting for:</p><ul><li dir="auto">a price from Alpha</li><li dir="auto">the customer</li></ul><p dir="auto">Nothing else.</p></div>');
    expect(html('one\ntwo')).toBe('<div class="md"><p dir="auto">one<br/>two</p></div>');
  });
  it('nothing in an answer becomes HTML or a link', () => {
    const out = html('<img src=x onerror=alert(1)> <script>x()</script> [click](https://evil.example) **b**\n- <a href="javascript:x">y</a>');
    expect(out).not.toMatch(/<(img|script|a|strong)\b/);
    expect(out).toContain('&lt;script&gt;');
    for (const f of fs.readdirSync(path.join(web, 'components/assistant'))) expect(read(`components/assistant/${f}`), f).not.toMatch(/dangerouslySetInnerHTML|innerHTML/);
  });
  it('every value a New-RFQ card would create is shown', () => {
    expect(bodyFacts({ source: 'paste', lane: { mode: 'FCL', originText: 'Shanghai', originLocode: null, equipment: { containerType: '40HC', count: 2 } }, cargo: { dangerousGoods: false, pieces: [{ count: 3, weightKg: 5 }] }, customer: { name: 'Gulf' } })).toEqual(
      [['mode', 'FCL'], ['originText', 'Shanghai'], ['containerType', '40HC'], ['count', '2'], ['dangerousGoods', 'false'], ['pieces', 'count: 3, weightKg: 5'], ['name', 'Gulf']]);
  });
});

describe('Arabic', () => {
  it('has the words for the placeholder the server stores instead of a mail summary', () => {
    expect(read('../../packages/aqeel/src/service/ask.ts')).toContain(`TAINTED_NOT_KEPT = '${NOT_KEPT}'`);
    expect(AR[NOT_KEPT]).toMatch(/[؀-ۿ]/);
  });
  it('every starter the API sends has both languages', () => {
    const starters = [...read('../../packages/aqeel/src/rules.ts').matchAll(/key: '\w+', en: '([^']+)', ar: '([^']+)'/g)];
    expect(starters.length).toBe(4);
    for (const s of starters) expect(s[2]).toMatch(/[؀-ۿ]/);
  });
});

describe('the transport animation', () => {
  const css = read('app/globals.css');
  it('moves only when the system has not asked for reduced motion', () => {
    const blocks = css.match(/@media \(prefers-reduced-motion: no-preference\) \{[\s\S]*?\n\}/g) ?? [];
    expect(blocks.join('\n')).toMatch(/ship-bob[\s\S]*assist-orbit[\s\S]*assist-drive/);
    const outside = blocks.reduce((t, x) => t.replace(x, ''), css);
    expect(outside.split('\n').filter((l) => /\.(?:ship|assist-(?:orb|vehicle))[^{]*\{[^}]*animation\s*:/.test(l))).toEqual([]);
  });
  it('staggers three vehicles over the shared 15-second animation', () => {
    expect(css).toContain('assist-drive 15s linear var(--vehicle-delay, 0s) infinite');
    expect(css).toMatch(/\.assist-vehicle-truck \{ --vehicle-delay: -10s; \}/);
    expect(css).toMatch(/\.assist-vehicle-plane \{ --vehicle-delay: -5s; \}/);
  });
});
