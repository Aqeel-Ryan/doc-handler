import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const css = fs.readFileSync(path.resolve(__dirname, '../app/globals.css'), 'utf8');
const ship = fs.readFileSync(path.resolve(__dirname, '../components/assistant/Ship.tsx'), 'utf8');

describe('the assistant\'s ship', () => {
  it('moves only when the system has not asked for reduced motion: every ship animation is inside the no-preference media query', () => {
    const blocks = css.match(/@media \(prefers-reduced-motion: no-preference\) \{[\s\S]*?\n\}/g) ?? [];
    const inside = blocks.join('\n');
    expect(inside).toMatch(/ship-bob/); expect(inside).toMatch(/ship-sail/); expect(inside).toMatch(/jship-sail/);
    const outside = blocks.reduce((t, x) => t.replace(x, ''), css);
    // no rule outside those blocks starts a ship animation (the keyframes themselves are only definitions)
    expect(outside.split('\n').filter((l) => /(\.ship|\.jship)[^{]*\{[^}]*animation\s*:/.test(l))).toEqual([]);
  });
  it('sails the other way in right-to-left', () => {
    expect(css).toMatch(/\[dir='rtl'\] \.assist-sea\[data-busy\] \.ship-sail \{ animation-name: ship-sail-rtl; \}/);
    expect(css).toMatch(/@keyframes ship-sail-rtl/);
  });
  it('is small, original SVG with no external file or library', () => {
    expect(ship.length).toBeLessThan(10_000);
    expect(ship).not.toMatch(/https?:\/\/|import .*(lottie|framer|gsap)/i);
    expect(ship).toMatch(/<svg/);
  });
});

describe('the markdown reader', () => {
  it('is a pure reader: nothing is injected as HTML', () => {
    const md = fs.readFileSync(path.resolve(__dirname, '../components/assistant/Markdown.tsx'), 'utf8');
    expect(md).not.toMatch(/dangerouslySetInnerHTML/);
  });
});
