import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

// W7 / decision 52: the Arabic browser check is ONE short list (e2e/arabic-check.json); the pipeline names the missing-string test as the Arabic gate.
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
const list = JSON.parse(fs.readFileSync(path.join(root, 'e2e/arabic-check.json'), 'utf8')) as { specs: { file: string; covers: string }[] };

describe('the Arabic browser check', () => {
  it('lists about eight specs, each of which exists, once', () => {
    expect(list.specs.length).toBeGreaterThanOrEqual(6);
    expect(list.specs.length).toBeLessThanOrEqual(10);
    expect(new Set(list.specs.map((s) => s.file)).size).toBe(list.specs.length);
    for (const s of list.specs) { expect(fs.existsSync(path.join(root, 'e2e/specs', s.file)), s.file).toBe(true); expect(s.covers.length).toBeGreaterThan(3); }
  });
  it('covers shell, inbox, board, RFQ page, the review screens, owner reports, accessibility and responsive', () => {
    const files = list.specs.map((s) => s.file);
    for (const f of ['shell', 'inbox', 'board', 'rfq-page', 'review-screens', 'owner', 'accessibility', 'responsive']) expect(files).toContain(`${f}.spec.ts`);
  });
  it('the Playwright config narrows only the ar project, and E2E_AR=all lifts it; the pipeline names the missing-string test as the Arabic gate', () => {
    const cfg = fs.readFileSync(path.join(root, 'e2e/playwright.config.ts'), 'utf8');
    expect(cfg).toMatch(/E2E_AR/);
    expect(cfg).toMatch(/name: 'ar'.*testMatch/);
    expect(cfg).not.toMatch(/name: 'en'.*testMatch/);
    const pipe = fs.readFileSync(path.join(root, 'tools/dev/pipeline.ts'), 'utf8');
    expect(pipe).toMatch(/arabic gate \(missing-string test\).*i18n-parity\.unit\.test\.ts/);
    expect(fs.existsSync(path.join(root, 'apps/web/test/i18n-parity.unit.test.ts'))).toBe(true);
  });
});
