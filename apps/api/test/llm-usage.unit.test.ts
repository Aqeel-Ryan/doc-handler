import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { costOf, runWithUsage, setUsageSink, tracked, usageFetch, UsageSinkMissing, type UsageEntry } from '@marsa/platform';

/** No model call can happen without a usage record: a call with no sink is refused, every answer is recorded, and nothing outside the LLM port reaches the SDK. */
const ok = (model = 'claude-haiku-5-5', u = { input_tokens: 120, output_tokens: 30 }) => (async () => new Response(JSON.stringify({ model, usage: u }), { status: 200, headers: { 'content-type': 'application/json' } })) as unknown as typeof fetch;
afterEach(() => setUsageSink(null));

describe('the wrapped fetch', () => {
  it('refuses a model call when no sink is installed, and never reaches the network', async () => {
    let called = false;
    const f = usageFetch((async () => { called = true; return new Response('{}'); }) as unknown as typeof fetch);
    await expect(f('https://api.anthropic.com/v1/messages', { method: 'POST', body: '{}' })).rejects.toBeInstanceOf(UsageSinkMissing);
    expect(called).toBe(false);
  });
  it('records model, task, tokens and tenant before the caller sees the answer', async () => {
    const got: UsageEntry[] = []; setUsageSink((e) => { got.push(e); });
    const f = usageFetch(ok(), {} as never);
    const r = await runWithUsage({ tenantId: 'tenant-1' }, () => tracked('classify', () => f('https://api.anthropic.com/v1/messages', { method: 'POST', body: JSON.stringify({ model: 'claude-haiku-5-5' }) })));
    expect(r.status).toBe(200);
    expect(got).toEqual([expect.objectContaining({ tenantId: 'tenant-1', task: 'classify', model: 'claude-haiku-5-5', inputTokens: 120, outputTokens: 30, cost: 0.000027, currency: 'USD', status: 200 })]);
  });
  it('a call outside any context is still recorded (no tenant, task "unnamed"); the model the answer names wins over the one asked for', async () => {
    const got: UsageEntry[] = []; setUsageSink((e) => { got.push(e); });
    await usageFetch(ok('claude-sonnet-5-5'), {} as never)('https://x.example/v1/messages', { method: 'POST', body: JSON.stringify({ model: 'claude-haiku-5-5' }) });
    expect(got[0]).toMatchObject({ tenantId: null, task: 'unnamed', model: 'claude-sonnet-5-5' });
  });
  it('a sink that fails fails the call; other URLs are not model calls and pass through', async () => {
    setUsageSink(() => { throw new Error('disk full'); });
    await expect(usageFetch(ok(), {} as never)('https://api.anthropic.com/v1/messages', { method: 'POST', body: '{}' })).rejects.toThrow('disk full');
    setUsageSink(null);
    expect((await usageFetch(ok(), {} as never)('https://example.com/health')).status).toBe(200);
  });
  it('cost comes only from prices you supply; without one it is null, never invented', () => {
    expect(costOf('some-unpriced-model', 1_000_000, 1_000_000, {} as never)).toEqual({ cost: null, currency: null });
    expect(costOf('claude-haiku-5-5', 2_000_000, 500_000, { LLM_PRICES: '{"claude-haiku-5-5":{"in":1,"out":5,"currency":"USD"}}' } as never)).toEqual({ cost: 4.5, currency: 'USD' });
    expect(costOf('other', 10, 10, { LLM_PRICES: '{"claude-haiku-5-5":{"in":1,"out":5}}' } as never)).toEqual({ cost: null, currency: null });
    expect(costOf('x', 1, 1, { LLM_PRICES: 'not json' } as never)).toEqual({ cost: null, currency: null });
  });
});

describe('nothing outside the LLM port reaches the SDK', () => {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
  const walk = (d: string, out: string[] = []) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { if (['node_modules', '.next', 'dist', 'test'].includes(e.name)) continue; const p = path.join(d, e.name); if (e.isDirectory()) walk(p, out); else if (/\.(ts|tsx|mts)$/.test(e.name)) out.push(p); } return out; };
  const files = ['packages', 'apps', 'tools', 'e2e'].flatMap((d) => walk(path.join(root, d)));
  const rel = (f: string) => path.relative(root, f);
  it('only packages/platform/src/llm imports an Anthropic SDK', () => {
    expect(files.filter((f) => /from\s+['"]@anthropic-ai\//.test(fs.readFileSync(f, 'utf8'))).map(rel).filter((f) => !f.startsWith('packages/platform/src/llm/'))).toEqual([]);
  });
  it('the SDK client is built in one place, and only through the usage-recording fetch', () => {
    const makers = files.filter((f) => /new Anthropic(Vertex)?\(/.test(fs.readFileSync(f, 'utf8'))).map(rel);
    expect(makers).toEqual(['packages/platform/src/llm/vertex.ts']);
    expect(fs.readFileSync(path.join(root, 'packages/platform/src/llm/vertex.ts'), 'utf8').match(/usageFetch\(/g)!.length).toBeGreaterThanOrEqual(2);
  });
  it('model calls (messages.create) exist only in the provider classes inside the port; no direct fetch to a model API anywhere else', () => {
    expect(files.filter((f) => /\.messages\.create\(/.test(fs.readFileSync(f, 'utf8'))).map(rel).sort()).toEqual(['packages/platform/src/llm/claude-json.ts', 'packages/platform/src/llm/claude-vision.ts', 'packages/platform/src/llm/claude.ts']);
    expect(files.filter((f) => /api\.anthropic\.com|aiplatform\.googleapis\.com/.test(fs.readFileSync(f, 'utf8'))).map(rel).filter((f) => !f.startsWith('packages/platform/src/llm/') && !f.endsWith('llm-usage.unit.test.ts') && !f.startsWith('docs/'))).toEqual([]);
  });
  it('the API and the worker install the sink at start-up', () => {
    for (const f of ['apps/api/src/main.ts', 'apps/worker/src/main.ts']) expect(fs.readFileSync(path.join(root, f), 'utf8')).toMatch(/installUsageSink\(deps\.db\)/);
  });
});
