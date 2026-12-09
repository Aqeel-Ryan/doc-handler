import { describe, expect, it } from 'vitest';

// The two final blind sets of round 5.4 are pinned as evals (evals/sorter-final.eval.ts, evals/partner-final.eval.ts): both load, replay with no live call, and give the pinned numbers.
process.env.LLM_MODE = 'replay';
process.env.ANTHROPIC_API_KEY = '';
const { evals: sorter } = await import('../../evals/sorter-final.eval.ts');
const { evals: partner } = await import('../../evals/partner-final.eval.ts');
const byName = (n: string) => [...sorter, ...partner].find((e) => e.name === n)!;

describe('the final blind sets as evals', () => {
  it('are registered in the runner', async () => {
    const src = (await import('node:fs')).readFileSync(new URL('../../evals/run.ts', import.meta.url), 'utf8');
    expect(src).toContain("'sorter-final'"); expect(src).toContain("'partner-final'");
    expect([...sorter, ...partner].map((e) => e.name)).toEqual(['sorter-final', 'sorter-final-cargo', 'partner-quote-final']);
  });
  it('sorter-final: the rules sorter gives 32 of 40, floor 32', async () => { expect(await byName('sorter-final').run()).toMatchObject({ passed: 32, total: 40, limit: 32 }); }, 60_000);
  it('sorter-final-cargo: 29 of 36 right, 21 shown, none wrong (a wrong shown fact throws)', async () => {
    const r = await byName('sorter-final-cargo').run();
    expect(r).toMatchObject({ passed: 29, total: 36, limit: 29 }); expect(r.note).toMatch(/^21 shown \(0 wrong\)/);
  }, 60_000);
  it('partner-quote-final: 15 of 30 whole replies, floor 15, the two hard rules held', async () => { expect(await byName('partner-quote-final').run()).toMatchObject({ passed: 15, total: 30, limit: 15 }); }, 60_000);
});
