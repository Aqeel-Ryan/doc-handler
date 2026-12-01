import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { samplingParams } from '../src/llm/sampling.ts';

const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src/llm');
describe('sampling parameters (D-60)', () => {
  it('no temperature for a current model (the API refuses it: verified 22 Nov 2026), temperature 0 only for a model the owner names', () => {
    expect(samplingParams('claude-haiku-5-5', {})).toEqual({});
    expect(samplingParams('claude-sonnet-5-5', { LLM_TEMPERATURE_ZERO_MODELS: '' })).toEqual({});
    expect(samplingParams('claude-old-9', { LLM_TEMPERATURE_ZERO_MODELS: 'claude-old, other' })).toEqual({ temperature: 0 });
    expect(samplingParams('claude-haiku-5-5', { LLM_TEMPERATURE_ZERO_MODELS: 'claude-old' })).toEqual({});
  });
  it('every model call in the platform package takes its sampling parameters from the helper, and none sets its own', () => {
    for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.ts'))) {
      const src = fs.readFileSync(path.join(dir, f), 'utf8');
      const calls = (src.match(/messages\.create\(|batches\.create\(/g) ?? []).length;
      if (!calls) continue;
      expect((src.match(/\.\.\.samplingParams\(/g) ?? []).length, `${f}: every call needs ...samplingParams(model)`).toBe(calls);
      expect(src, `${f} sets its own sampling`).not.toMatch(/\btemperature\s*:|\btop_p\s*:|\btop_k\s*:/);
    }
  });
});
