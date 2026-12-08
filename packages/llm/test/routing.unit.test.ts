import { describe, expect, it } from 'vitest';
import { allRoutes, costOf, modelFor, RoutingConfigError, TASKS } from '../src/index.ts';

const E = (o: Record<string, string> = {}) => o as NodeJS.ProcessEnv;

describe('routing', () => {
  it('Haiku for reading and classifying, Sonnet for partner quotes and vision', () => {
    for (const t of TASKS) expect(modelFor(t, E()), t).toBe(['partner-quote', 'vision-read', 'vision-read-second'].includes(t) ? 'claude-sonnet-5-5' : 'claude-haiku-5-5');
    expect(allRoutes(E())).toHaveLength(TASKS.length);
  });
  it('environment overrides, per task family', () => {
    expect(modelFor('enquiry', E({ LLM_EXTRACT_MODEL: 'm1' }))).toBe('m1');
    expect(modelFor('plain-request', E({ LLM_EXTRACT_MODEL: 'm1' }))).toBe('m1');
    expect(modelFor('mail-classify', E({ LLM_CLASSIFY_MODEL: 'm2' }))).toBe('m2');
    expect(modelFor('partner-quote', E({ LLM_QUOTE_MODEL: 'm3' }))).toBe('m3');
    expect(modelFor('vision-read', E({ LLM_VISION_MODEL: 'm4' }))).toBe('m4');
    expect(modelFor('mail-classify', E({ LLM_EXTRACT_MODEL: 'm1' }))).toBe('claude-haiku-5-5');
  });
  it('Opus is refused unless LLM_ALLOW_OPUS=1', () => {
    expect(() => modelFor('mail-classify', E({ LLM_CLASSIFY_MODEL: 'claude-opus-5-5' }))).toThrow(RoutingConfigError);
    expect(modelFor('mail-classify', E({ LLM_CLASSIFY_MODEL: 'claude-opus-5-5', LLM_ALLOW_OPUS: '1' }))).toBe('claude-opus-5-5');
  });
});

describe('prices (USD per million tokens)', () => {
  it('Haiku: 0.10 / 0.50 up to 100k prompt tokens, 0.50 / 2.50 above', () => {
    expect(costOf('claude-haiku-5-5', { input: 100_000, output: 10_000 }, E())).toEqual({ cost: 0.015, currency: 'USD' });
    expect(costOf('claude-haiku-5-5', { input: 100_001, output: 10_000 }, E()).cost).toBe(0.075001);
  });
  it('Sonnet 2 / 10', () => {
    expect(costOf('claude-sonnet-5-5', { input: 1_000_000, output: 1_000_000 }, E())).toEqual({ cost: 12, currency: 'USD' });
  });
  it('LLM_PRICES replaces a model; an unknown model or a broken override gives null, never an invented cost', () => {
    expect(costOf('claude-sonnet-5-5', { input: 1_000_000, output: 0 }, E({ LLM_PRICES: '{"claude-sonnet-5-5":{"in":3,"out":15,"currency":"EUR"}}' }))).toEqual({ cost: 3, currency: 'EUR' });
    expect(costOf('some-unpriced-model', { input: 1e6, output: 1e6 }, E())).toEqual({ cost: null, currency: null });
    expect(costOf('claude-haiku-5-5', { input: 1, output: 1 }, E({ LLM_PRICES: 'not json' }))).toEqual({ cost: null, currency: null });
  });
});
