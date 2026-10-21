import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const web = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const css = fs.readFileSync(path.join(web, 'app/globals.css'), 'utf8');

function walk(dir: string, out: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (['node_modules', '.next', 'test'].includes(e.name)) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/\.(tsx?|css)$/.test(e.name)) out.push(p);
  }
  return out;
}

describe('design tokens', () => {
  it.each([
    ['--ground', '#F5F6F4'], ['--surface', '#FFFFFF'], ['--ink', '#16242C'], ['--ink-secondary', '#46555E'], ['--hairline', '#DDE2E0'],
    ['--border-strong', '#AEB8B5'], ['--border-input', '#C9D0CE'], ['--accent', '#0B6B73'], ['--need-bg', '#FFF1E3'], ['--need-text', '#7A3600'],
    ['--need-icon', '#8A3F00'], ['--wait-bg', '#E8F0FB'], ['--wait-text', '#1A4579'], ['--ok-bg', '#E2F3EC'], ['--ok-text', '#0B5C45'],
    ['--chip-bg', '#EEF1F0'], ['--focus', '#1F5FA8'], ['--r-card', '16px'], ['--r-button', '12px'], ['--r-chip', '8px'], ['--control', '44px'],
  ])('%s is %s', (name, value) => {
    expect(css).toMatch(new RegExp(`${name}:\\s*${value};`, 'i'));
  });

  it('nav-active background is the accent at 12% on white', () => {
    expect(css).toMatch(/--accent-12:\s*color-mix\(in srgb, var\(--accent\) 12%, #FFFFFF\)/);
  });

  it('focus ring is 3px in the focus colour', () => {
    expect(css).toMatch(/:focus-visible \{ outline: 3px solid var\(--focus\)/);
  });

  it('Figtree is self-hosted (no font CDN) with a system-ui fallback', () => {
    expect(css).toMatch(/--font: "Figtree", system-ui/);
    const layout = fs.readFileSync(path.join(web, 'app/layout.tsx'), 'utf8');
    for (const w of [400, 500, 600, 700]) expect(layout).toContain(`@fontsource/figtree/${w}.css`);
  });

  it('no runtime CDN or external URL in the web app sources', () => {
    const offenders = walk(web).filter((f) => /https?:\/\/(?!localhost|127\.0\.0\.1)[a-z]/i.test(fs.readFileSync(f, 'utf8')
      .replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '')));
    expect(offenders.map((f) => path.relative(web, f))).toEqual([]);
  });

  it('uses logical properties, not physical left/right margins and paddings', () => {
    expect(css).not.toMatch(/(margin|padding)-(left|right)\s*:/);
    expect(css).not.toMatch(/[^-](left|right)\s*:\s*\d/);
  });
});
