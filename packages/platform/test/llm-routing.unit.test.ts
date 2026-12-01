import { describe, expect, it } from 'vitest';
import { DEFAULT_ROUTES, TASKS, costOf, escalationModel, primaryModel, routeFor, RoutingConfigError } from '@marsa/platform';

const E = (o: Record<string, string> = {}) => o as NodeJS.ProcessEnv;

describe('routing table', () => {
  it('Haiku primary everywhere except HS suggestion, declaration draft (and the partner quote that was already Sonnet)', () => {
    for (const t of TASKS) {
      const sonnet = ['hs-suggestion', 'declaration-draft', 'partner-quote'].includes(t);
      expect(primaryModel(t, E()), t).toBe(sonnet ? 'claude-sonnet-5-5' : 'claude-haiku-5-5');
    }
  });
  it('Sonnet escalates exactly structure(scan), vision, supplier invoice (scan), hard threads and ambiguous line matches', () => {
    expect(TASKS.filter((t) => DEFAULT_ROUTES[t].escalation === 'claude-sonnet-5-5').sort()).toEqual(['invoice-line-match', 'mail-sort', 'structure-scan', 'supplier-invoice-scan', 'vision-read']);
  });
  it('no Opus anywhere by default, and an Opus override is refused unless an eval allows it', () => {
    for (const t of TASKS) expect(JSON.stringify(routeFor(t, E()))).not.toMatch(/opus/i);
    expect(() => routeFor('classify', E({ LLM_CLASSIFY_MODEL: 'claude-opus-5-5' }))).toThrow(RoutingConfigError);
    expect(() => routeFor('structure-scan', E({ LLM_SECOND_READ_MODEL: 'claude-opus-5-5' }))).toThrow(/no Opus/);
    expect(routeFor('classify', E({ LLM_CLASSIFY_MODEL: 'claude-opus-5-5', LLM_ALLOW_OPUS: '1' })).primary).toBe('claude-opus-5-5');
  });
  it('overrides: legacy variables and LLM_ROUTING; bad ones fail loudly', () => {
    expect(primaryModel('structure-digital', E({ LLM_EXTRACT_MODEL: 'm1' }))).toBe('m1');
    expect(routeFor('structure-scan', E({ LLM_ROUTING: '{"structure-scan":{"escalation":null}}' })).escalation).toBeNull();
    expect(() => routeFor('classify', E({ LLM_ROUTING: '{' }))).toThrow(RoutingConfigError);
    expect(() => routeFor('classify', E({ LLM_ROUTING: '{"nope":{}}' }))).toThrow(/unknown task/);
    expect(() => routeFor('classify', E({ LLM_ROUTING: '{"classify":{"triggers":["x"]}}' }))).toThrow(/unknown trigger/);
  });
  it('escalation happens only for a trigger the task lists', () => {
    expect(escalationModel('structure-scan', ['low_confidence'], E())?.model).toBe('claude-sonnet-5-5');
    expect(escalationModel('structure-scan', ['hard_thread'], E())).toBeNull();
    expect(escalationModel('structure-digital', ['low_confidence'], E())).toBeNull();
    expect(escalationModel('classify', ['low_confidence'], E())).toBeNull();
  });
});

describe('prices (USD per million tokens, Anthropic page 19-21 Nov 2026)', () => {
  it('Haiku: 0.10 / 0.50 up to 100k prompt tokens, 0.50 / 2.50 above', () => {
    expect(costOf('claude-haiku-5-5', 100_000, 10_000, E())).toEqual({ cost: 0.015, currency: 'USD' });
    expect(costOf('claude-haiku-5-5', 100_001, 10_000, E()).cost).toBe(0.075001); // 100,001 x 0.50 + 10,000 x 2.50, rounded to 6 places
  });
  it('Sonnet 2 / 10; the Batch API is half of both', () => {
    expect(costOf('claude-sonnet-5-5', 1_000_000, 1_000_000, E())).toEqual({ cost: 12, currency: 'USD' });
    expect(costOf('claude-sonnet-5-5', 1_000_000, 1_000_000, E(), { batch: true })).toEqual({ cost: 6, currency: 'USD' });
    expect(costOf('claude-haiku-5-5', 100_000, 10_000, E(), { batch: true }).cost).toBe(0.0075);
  });
  it('overridable per environment: LLM_PRICES replaces a model; LLM_BATCH_DISCOUNT changes the discount', () => {
    expect(costOf('claude-sonnet-5-5', 1_000_000, 0, E({ LLM_PRICES: '{"claude-sonnet-5-5":{"in":3,"out":15,"currency":"EUR"}}' }))).toEqual({ cost: 3, currency: 'EUR' });
    expect(costOf('claude-sonnet-5-5', 1_000_000, 0, E({ LLM_BATCH_DISCOUNT: '0.25' }), { batch: true }).cost).toBe(1.5);
  });
});

