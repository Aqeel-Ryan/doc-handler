import { afterEach, describe, expect, it } from 'vitest';
import { costOf, recordUsage, setUsageSink, type UsageEntry } from '../src/index.ts';

// Round 3.3, P12 (PROMPT-AUDIT C1): prompt caching on the system block, and the two cache token counts the API reports, priced and logged (counts only, never text).
const E = (): NodeJS.ProcessEnv => ({});
afterEach(() => setUsageSink(null));

describe('prompt-cache tokens', () => {
  it('are priced: written at 1.25 times and read at 0.1 times the input price; none given is the old price', () => {
    expect(costOf('claude-sonnet-5-5', { input: 1000, output: 100 }, E())).toEqual({ cost: 0.003, currency: 'USD' });
    // 1,000 plain + 2,000 written + 0 read in, 100 out: (1000*2 + 2000*2*1.25 + 100*10) / 1e6
    expect(costOf('claude-sonnet-5-5', { input: 1000, output: 100, cacheWrite: 2000 }, E()).cost).toBe(0.008);
    // 1,000 plain + 2,000 read: (1000*2 + 2000*2*0.1 + 100*10) / 1e6
    expect(costOf('claude-sonnet-5-5', { input: 1000, output: 100, cacheRead: 2000 }, E()).cost).toBe(0.0034);
  });
  it('the long Haiku tier counts the whole prompt, cached or not', () => {
    expect(costOf('claude-haiku-5-5', { input: 50_000, output: 0, cacheRead: 60_000 }, E()).cost).toBe(Math.round((50_000 * 0.5 + 60_000 * 0.5 * 0.1) / 1e6 * 1e6) / 1e6);
  });
  it('reach the usage sink as counts', async () => {
    const got: UsageEntry[] = [];
    setUsageSink((e) => { got.push(e); });
    await recordUsage({ task: 'enquiry', model: 'claude-haiku-5-5', status: 'ok', input: 100, output: 10, cacheWrite: 1500, cacheRead: 0, tenantId: null }, E());
    await recordUsage({ task: 'enquiry', model: 'claude-haiku-5-5', status: 'replayed', input: 100, output: 10, tenantId: null }, E());
    expect(got[0]).toMatchObject({ cacheCreationTokens: 1500, cacheReadTokens: 0, inputTokens: 100 });
    expect(got[1]).toMatchObject({ cacheCreationTokens: null, cacheReadTokens: null, cost: 0 });
  });
});
