import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const css = fs.readFileSync(path.resolve(__dirname, '../app/globals.css'), 'utf8');
const ship = fs.readFileSync(path.resolve(__dirname, '../components/assistant/Ship.tsx'), 'utf8');

describe('the assistant\'s ship', () => {
  it('moves only when the system has not asked for reduced motion: every ship animation is inside the no-preference media query', () => {
    const block = /@media \(prefers-reduced-motion: no-preference\) \{([\s\S]*?)\n\}\n@keyframes/.exec(css)?.[1] ?? '';
    expect(block).toMatch(/ship-bob/); expect(block).toMatch(/ship-sail/);
    const outside = css.replace(block, '');
    // no rule outside that block starts a ship animation (the keyframes themselves are only definitions)
    expect(outside.split('\n').filter((l) => /\.ship[^{]*\{[^}]*animation\s*:/.test(l) || /ship-(bob|sail)[^{]*\{[^}]*animation\s*:/.test(l))).toEqual([]);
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
