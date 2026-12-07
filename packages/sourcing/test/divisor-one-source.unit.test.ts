import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_VOLUMETRIC_DIVISOR } from '@spot/kernel';

// One source for the volumetric divisor (kernel chargeable.ts): no second `6000` fallback in the sourcing code.
const src = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../src');
const files = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(d, e.name)) : e.name.endsWith('.ts') ? [path.join(d, e.name)] : []));
describe('the volumetric divisor has one source', () => {
  it('is 6000 in the kernel, and no sourcing file repeats the number as a fallback', () => {
    expect(DEFAULT_VOLUMETRIC_DIVISOR).toBe(6000);
    const code = (f: string) => fs.readFileSync(f, 'utf8').split('\n').filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).map((l) => l.replace(/\/\*.*?\*\//g, '').replace(/\s\/\/.*$/, '')).join('\n');
    expect(files(src).filter((f) => /\b6000\b/.test(code(f))).map((f) => path.relative(src, f))).toEqual([]);
  });
});
