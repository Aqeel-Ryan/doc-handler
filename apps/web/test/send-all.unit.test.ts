import { describe, expect, it } from 'vitest';
import { sendAll } from '../lib/send-all';

describe('Send all (decision 45)', () => {
  it('presses each draft\'s own Send once, in order; a stopped one stays behind with its reason and the others go', async () => {
    const calls: string[] = [];
    const run = (id: string, ok: boolean, text = 'Sent') => async () => { calls.push(id); return { ok, text }; };
    const out = await sendAll([{ id: 'a', run: run('a', true) }, { id: 'b', run: run('b', false, 'A possible sanctions match must be reviewed before this can be sent.') }, { id: 'c', run: run('c', true) }]);
    expect(calls).toEqual(['a', 'b', 'c']);
    expect(out).toEqual({ sent: ['a', 'c'], behind: [{ id: 'b', reason: 'A possible sanctions match must be reviewed before this can be sent.' }] });
  });
  it('one that throws is left behind and does not stop the rest; an empty list sends nothing', async () => {
    const out = await sendAll([{ id: 'a', run: async () => { throw new Error('boom'); } }, { id: 'b', run: async () => ({ ok: true, text: 'Sent' }) }]);
    expect(out.sent).toEqual(['b']);
    expect(out.behind.map((x) => x.id)).toEqual(['a']);
    expect(await sendAll([])).toEqual({ sent: [], behind: [] });
  });
  it('runs one at a time (the next only after the last finished), never in parallel', async () => {
    let live = 0, most = 0;
    const slow = (id: string) => ({ id, run: async () => { live++; most = Math.max(most, live); await new Promise((r) => setTimeout(r, 5)); live--; return { ok: true, text: 'Sent' }; } });
    await sendAll([slow('a'), slow('b'), slow('c')]);
    expect(most).toBe(1);
  });
});
