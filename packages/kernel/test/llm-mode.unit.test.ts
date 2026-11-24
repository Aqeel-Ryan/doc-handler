import { describe, expect, it } from 'vitest';
import { internalLlmMode, llmModeOf } from '../src/llm-mode.ts';

describe('LLM_MODE', () => {
  it('replay is the default, and the old name cassette means the same', () => {
    expect(llmModeOf({})).toBe('replay');
    expect(llmModeOf({ LLM_MODE: '' })).toBe('replay');
    expect(llmModeOf({ LLM_MODE: 'cassette' })).toBe('replay');
    expect(internalLlmMode({})).toBe('cassette');
  });
  it('live, record, fill and fallback are only ever chosen by name', () => {
    for (const m of ['live', 'record', 'fill', 'fallback']) expect(llmModeOf({ LLM_MODE: m })).toBe(m);
  });
  it('a typo is an error and never falls through to a paid mode', () => {
    expect(() => llmModeOf({ LLM_MODE: 'lvie' })).toThrow(/not one of/);
    expect(() => llmModeOf({ LLM_MODE: 'REPLAY' })).toThrow();
  });
});
