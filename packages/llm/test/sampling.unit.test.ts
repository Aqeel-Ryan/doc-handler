import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { MAX_OPTIONAL_FIELDS, optionalFieldCount, samplingParams } from '../src/index.ts';

const src = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src');

describe('sampling parameters', () => {
  it('no temperature for a current model, temperature 0 only for a model the owner names', () => {
    expect(samplingParams('claude-haiku-5-5', {})).toEqual({});
    expect(samplingParams('claude-sonnet-5-5', { LLM_TEMPERATURE_ZERO_MODELS: '' })).toEqual({});
    expect(samplingParams('claude-old-9', { LLM_TEMPERATURE_ZERO_MODELS: 'claude-old, other' })).toEqual({ temperature: 0 });
    expect(samplingParams('claude-haiku-5-5', { LLM_TEMPERATURE_ZERO_MODELS: 'claude-old' })).toEqual({});
  });
  it('every model call takes its sampling from the helper and sets none itself', () => {
    for (const f of fs.readdirSync(src).filter((x) => x.endsWith('.ts'))) {
      const text = fs.readFileSync(path.join(src, f), 'utf8');
      const calls = (text.match(/messages\.create\(/g) ?? []).length;
      if (!calls) continue;
      expect((text.match(/\.\.\.samplingParams\(/g) ?? []).length, f).toBe(calls);
      expect(text, f).not.toMatch(/\btemperature\s*:|\btop_p\s*:|\btop_k\s*:/);
    }
  });
});

describe('the API limit on optional fields', () => {
  it('counts properties that are not required, at every depth', () => {
    expect(optionalFieldCount({ type: 'object', properties: { a: {}, b: {} }, required: ['a', 'b'] })).toBe(0);
    expect(optionalFieldCount({ type: 'object', properties: { a: {}, b: { type: 'array', items: { type: 'object', properties: { c: {}, d: {} }, required: ['c'] } } }, required: ['a'] })).toBe(2);
  });
  it('a schema with every field required stays within the limit; one with many optional fields does not', () => {
    const keys = Array.from({ length: 40 }, (_, i) => `f${i}`);
    const props = Object.fromEntries(keys.map((k) => [k, { type: ['string', 'null'] }]));
    expect(optionalFieldCount({ type: 'object', properties: props, required: keys })).toBeLessThanOrEqual(MAX_OPTIONAL_FIELDS);
    expect(optionalFieldCount({ type: 'object', properties: props })).toBeGreaterThan(MAX_OPTIONAL_FIELDS);
  });
});
