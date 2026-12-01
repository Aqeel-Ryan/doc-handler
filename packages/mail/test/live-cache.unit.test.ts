import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearLiveCache, LiveCache, liveCache, liveListTtlMs, liveMessageTtlMs, type Loaded } from '../src/index.ts';

/**
 * What the live Inbox may hold in memory, and for how long (D-68): short, bounded, per mailbox, never a failure, gone when its time is up.
 */
const ok = <V>(value: V, bytes = 10, keep = true): Loaded<V> => ({ value, bytes, keep });
const env = process.env.INBOX_LIVE_CACHE_SECONDS;
afterEach(() => { vi.useRealTimers(); if (env === undefined) delete process.env.INBOX_LIVE_CACHE_SECONDS; else process.env.INBOX_LIVE_CACHE_SECONDS = env; });

describe('keeping and finding', () => {
  it('the second request for the same thing does not load again', async () => {
    const c = new LiveCache();
    const loader = vi.fn(async () => ok('A'));
    expect(await c.load('t:m:list', 1000, loader)).toBe('A');
    expect(await c.load('t:m:list', 1000, loader)).toBe('A');
    expect(loader).toHaveBeenCalledTimes(1);
    expect(c.hits).toBe(1);
  });

  it('two requests at the same moment share one load', async () => {
    const c = new LiveCache();
    let release!: () => void;
    const loader = vi.fn(() => new Promise<Loaded<string>>((r) => { release = () => r(ok('A')); }));
    const a = c.load('k', 1000, loader), b = c.load('k', 1000, loader);
    release();
    expect(await Promise.all([a, b])).toEqual(['A', 'A']);
    expect(loader).toHaveBeenCalledTimes(1);
  });

  it('"fresh" reads again and replaces what was kept', async () => {
    const c = new LiveCache();
    let n = 0;
    const loader = async () => ok(`v${++n}`);
    expect(await c.load('k', 1000, loader)).toBe('v1');
    expect(await c.load('k', 1000, loader, { fresh: true })).toBe('v2');
    expect(await c.load('k', 1000, loader)).toBe('v2');
  });

  it('a time of 0 means off: every request loads and nothing is kept', async () => {
    const c = new LiveCache();
    const loader = vi.fn(async () => ok('A'));
    await c.load('k', 0, loader); await c.load('k', 0, loader);
    expect(loader).toHaveBeenCalledTimes(2);
    expect(c.size).toBe(0);
  });
});

describe('what is never kept', () => {
  it('an answer the loader says is not worth keeping (a failure)', async () => {
    const c = new LiveCache();
    const loader = vi.fn(async () => ok('not connected', 10, false));
    await c.load('k', 1000, loader); await c.load('k', 1000, loader);
    expect(loader).toHaveBeenCalledTimes(2);
    expect(c.size).toBe(0);
  });

  it('a loader that throws leaves nothing behind, and the next request tries again', async () => {
    const c = new LiveCache();
    let n = 0;
    const loader = async () => { if (++n === 1) throw new Error('Graph timed out'); return ok('A'); };
    await expect(c.load('k', 1000, loader)).rejects.toThrow('timed out');
    expect(c.size).toBe(0);
    expect(await c.load('k', 1000, loader)).toBe('A');
  });

  it('one entry over the per-entry limit (a huge mail) is not kept, and is still answered', async () => {
    const c = new LiveCache({ maxEntries: 50, maxBytes: 100, maxEntryBytes: 40 });
    const loader = vi.fn(async () => ok('big', 41));
    expect(await c.load('k', 1000, loader)).toBe('big');
    await c.load('k', 1000, loader);
    expect(loader).toHaveBeenCalledTimes(2);
    expect(c.size).toBe(0);
  });
});

describe('how long, and how much', () => {
  beforeEach(() => { vi.useFakeTimers(); });

  it('an entry is gone when its time is up, even if nobody asks for it again', async () => {
    const c = new LiveCache();
    await c.load('k', 1000, async () => ok('A', 500));
    expect(c.size).toBe(1);
    expect(c.bytes).toBe(500);
    await vi.advanceTimersByTimeAsync(999);
    expect(c.size).toBe(1);
    await vi.advanceTimersByTimeAsync(2);
    expect(c.size).toBe(0);
    expect(c.bytes).toBe(0);
  });

  it('after its time a request loads again', async () => {
    const c = new LiveCache();
    const loader = vi.fn(async () => ok('A'));
    await c.load('k', 1000, loader);
    await vi.advanceTimersByTimeAsync(1500);
    await c.load('k', 1000, loader);
    expect(loader).toHaveBeenCalledTimes(2);
  });

  it('at most the entry limit: the least recently used goes first', async () => {
    const c = new LiveCache({ maxEntries: 3, maxBytes: 1000, maxEntryBytes: 1000 });
    for (const k of ['a', 'b', 'c']) await c.load(k, 60_000, async () => ok(k));
    await c.load('a', 60_000, async () => ok('x'));   // a is used again: now b is the oldest
    await c.load('d', 60_000, async () => ok('d'));
    expect(c.keys().sort()).toEqual(['a', 'c', 'd']);
  });

  it('at most the byte limit in all', async () => {
    const c = new LiveCache({ maxEntries: 50, maxBytes: 100, maxEntryBytes: 100 });
    await c.load('a', 60_000, async () => ok('a', 60));
    await c.load('b', 60_000, async () => ok('b', 60));
    expect(c.keys()).toEqual(['b']);
    expect(c.bytes).toBe(60);
  });

  it('replacing an entry does not count it twice', async () => {
    const c = new LiveCache();
    c.set('k', 1, 400, 1000); c.set('k', 2, 300, 1000);
    expect(c.size).toBe(1);
    expect(c.bytes).toBe(300);
  });
});

describe('one mailbox at a time', () => {
  it('dropping a mailbox drops its list and its mails, and only those', async () => {
    const c = new LiveCache();
    for (const k of ['T1:M1:list:0:40:', 'T1:M1:msg:abc', 'T1:M2:list:0:40:', 'T2:M1:list:0:40:']) await c.load(k, 60_000, async () => ok(k));
    c.deletePrefix('T1:M1:');
    expect(c.keys().sort()).toEqual(['T1:M2:list:0:40:', 'T2:M1:list:0:40:']);
  });

  it('a load that started before the mailbox was dropped cannot store its answer after it', async () => {
    const c = new LiveCache();
    let release!: () => void;
    const p = c.load('T:M:list', 60_000, () => new Promise<Loaded<string>>((r) => { release = () => r(ok('old')); }));
    c.deletePrefix('T:M:');   // disconnected while the read was running
    release();
    expect(await p).toBe('old');   // the person who asked still gets their answer…
    expect(c.size).toBe(0);        // …but nothing is kept
  });

  it('clearLiveCache names the tenant and the mailbox, so another company\'s mailbox with the same id is untouched', () => {
    liveCache.clear();
    liveCache.set('T1:M:list:0:40:', 1, 10, 60_000);
    liveCache.set('T2:M:list:0:40:', 2, 10, 60_000);
    clearLiveCache('T1', 'M');
    expect(liveCache.keys()).toEqual(['T2:M:list:0:40:']);
    liveCache.clear();
  });
});

describe('the setting', () => {
  it('defaults to 20 seconds for a list and 60 for a message', () => {
    delete process.env.INBOX_LIVE_CACHE_SECONDS;
    expect(liveListTtlMs()).toBe(20_000);
    expect(liveMessageTtlMs()).toBe(60_000);
  });
  it('is read when used, 0 turns it off, nonsense falls back to the default', () => {
    process.env.INBOX_LIVE_CACHE_SECONDS = '0';
    expect(liveListTtlMs()).toBe(0);
    expect(liveMessageTtlMs()).toBe(0);
    process.env.INBOX_LIVE_CACHE_SECONDS = '5';
    expect(liveListTtlMs()).toBe(5000);
    process.env.INBOX_LIVE_CACHE_SECONDS = 'soon';
    expect(liveListTtlMs()).toBe(20_000);
  });
});
