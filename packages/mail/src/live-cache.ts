/**
 * What the live Inbox may keep, and for how long (docs/reference/DECISIONS.md, D-68).
 *
 * The Inbox reads a mailbox live from the provider and stores nothing. So that one visit does not download the same mail three times, or re-list
 * the mailbox on every click, the API process may hold two things IN ITS OWN MEMORY AND NOWHERE ELSE: a mailbox's list for a few seconds, and a parsed
 * message (with its attachments) for a little longer. Rules, all enforced here:
 *   - memory only: nothing in this file writes to Postgres, Redis, disk or a log, and it never logs a key or a value;
 *   - every entry has its own timer and is gone when its time is up, whether or not anyone asks for it again (so "a minute" means a minute);
 *   - at most `maxEntries` entries and `maxBytes` in all, least recently used out first; one entry over `maxEntryBytes` is not kept at all;
 *   - a failure is never kept; two requests for the same thing at the same moment share one load;
 *   - the caller has already checked that this person may read this mailbox. A key is `tenant:mailbox:...`, so a mailbox's entries can be dropped at once.
 * INBOX_LIVE_CACHE_SECONDS is the list's time (default 20; 0 turns the whole thing off); a message is kept three times as long.
 * A kept value is handed to every reader as it is: nobody may change it.
 */
export interface LiveCacheLimits { maxEntries: number; maxBytes: number; maxEntryBytes: number }
export const LIVE_CACHE_LIMITS: LiveCacheLimits = { maxEntries: 50, maxBytes: 25_000_000, maxEntryBytes: 15_000_000 };

/** What a loader answers with: the value, roughly how many bytes it holds, and whether it is worth keeping (a failure answer is not). */
export interface Loaded<V> { value: V; bytes: number; keep: boolean }

interface Entry { value: unknown; bytes: number; timer: ReturnType<typeof setTimeout> }

export class LiveCache {
  private readonly entries = new Map<string, Entry>();
  private readonly pending = new Map<string, Promise<unknown>>();
  private total = 0;
  hits = 0;
  misses = 0;

  constructor(private readonly limits: LiveCacheLimits = LIVE_CACHE_LIMITS) {}

  get size(): number { return this.entries.size; }
  get bytes(): number { return this.total; }
  /** For tests: which mailboxes' entries are held (never the values). */
  keys(): string[] { return [...this.entries.keys()]; }

  get<V>(key: string): V | undefined {
    const e = this.entries.get(key);
    if (!e) return undefined;
    this.entries.delete(key); this.entries.set(key, e);   // most recently used goes last
    return e.value as V;
  }

  set(key: string, value: unknown, bytes: number, ttlMs: number): boolean {
    this.delete(key);
    if (ttlMs <= 0 || bytes > this.limits.maxEntryBytes || bytes > this.limits.maxBytes) return false;
    const timer = setTimeout(() => this.delete(key), ttlMs);
    timer.unref();   // a pending expiry never keeps the process (or a test run) alive
    this.entries.set(key, { value, bytes, timer });
    this.total += bytes;
    while (this.entries.size > this.limits.maxEntries || this.total > this.limits.maxBytes) {
      const oldest = this.entries.keys().next().value as string | undefined;
      if (oldest === undefined || oldest === key && this.entries.size === 1) break;
      this.delete(oldest);
    }
    return this.entries.has(key);
  }

  delete(key: string): void {
    const e = this.entries.get(key);
    if (!e) return;
    clearTimeout(e.timer);
    this.entries.delete(key);
    this.total -= e.bytes;
  }

  /** Everything under a prefix, and any load still running for it (so a load that started before a disconnect cannot store its answer after it). */
  deletePrefix(prefix: string): void {
    for (const k of [...this.entries.keys()]) if (k.startsWith(prefix)) this.delete(k);
    for (const k of [...this.pending.keys()]) if (k.startsWith(prefix)) this.pending.delete(k);
  }

  clear(): void {
    this.deletePrefix('');
    this.hits = 0; this.misses = 0;
  }

  /**
   * The kept value for `key`, else `loader()`'s answer (kept for `ttlMs` when the loader says so). `fresh` skips the kept value and replaces it.
   * A `ttlMs` of 0 or less means the cache is off: the loader is simply called. A loader that throws leaves nothing behind.
   */
  async load<V>(key: string, ttlMs: number, loader: () => Promise<Loaded<V>>, o: { fresh?: boolean } = {}): Promise<V> {
    if (ttlMs <= 0) return (await loader()).value;
    if (!o.fresh) {
      const kept = this.entries.has(key) ? this.get<V>(key) : undefined;
      if (kept !== undefined) { this.hits++; return kept; }
      const running = this.pending.get(key);
      if (running) { this.hits++; return running as Promise<V>; }
    }
    this.misses++;
    const run: Promise<V> = loader().then((r) => {
      if (r.keep && this.pending.get(key) === run) this.set(key, r.value, r.bytes, ttlMs);
      return r.value;
    }).finally(() => { if (this.pending.get(key) === run) this.pending.delete(key); });
    this.pending.set(key, run);
    return run;
  }
}

/** The one cache of this process. */
export const liveCache = new LiveCache();

const seconds = (): number => {
  const v = process.env.INBOX_LIVE_CACHE_SECONDS;
  const n = v === undefined || v.trim() === '' ? 20 : Number(v);
  return Number.isFinite(n) ? Math.max(0, n) : 20;
};
export const liveListTtlMs = (): number => seconds() * 1000;
export const liveMessageTtlMs = (): number => seconds() * 3000;

/** Drops everything held for one mailbox (it was disconnected, or its sign-in lapsed). */
export function clearLiveCache(tenantId: string, mailboxId: string): void {
  liveCache.deletePrefix(`${tenantId}:${mailboxId}:`);
}
