/**
 * Audit anchors (D-61): once a day each company's audit-chain head (the newest link's number and hash) is written to a place the database administrator cannot rewrite: a bucket with a
 * retention lock (GCS Bucket Lock), behind this interface. `audit:verify` and the daily verification compare the chain with every anchor: a link an anchor saw must still be there with the
 * same hash. That closes the one hole the chain has on its own (someone rewriting chain, head and checkpoints together). Off until a store is configured (AUDIT_ANCHOR_BUCKET).
 * An anchor is written once and never overwritten: a second write for the same company and day is refused by the store, which is what a retention lock enforces anyway.
 */
export interface Anchor { tenantId: string; day: string; seq: number; hash: string; anchoredAt: string }

export interface AnchorStore {
  readonly id: string;
  ensureReady(): Promise<void>;
  /** Creates the object; 'exists' (and nothing changed) when there already is one under that key. */
  putIfAbsent(key: string, body: string): Promise<'written' | 'exists'>;
  get(key: string): Promise<string | null>;
  list(prefix: string): Promise<string[]>;
}

export const anchorKey = (tenantId: string, day: string) => `audit-anchors/${tenantId}/${day}.json`;
export const anchorPrefix = (tenantId: string) => `audit-anchors/${tenantId}/`;

/** Every readable anchor of one company, oldest first. An object that is not a valid anchor for that company is returned as `bad` (a store holding junk is itself a finding). */
export async function readAnchors(store: AnchorStore, tenantId: string): Promise<{ anchors: Anchor[]; bad: string[] }> {
  const anchors: Anchor[] = [], bad: string[] = [];
  for (const key of (await store.list(anchorPrefix(tenantId))).sort()) {
    const raw = await store.get(key);
    try {
      const a = JSON.parse(raw ?? '') as Anchor;
      if (a.tenantId !== tenantId || !/^\d{4}-\d{2}-\d{2}$/.test(a.day) || !Number.isInteger(a.seq) || a.seq < 1 || !/^[0-9a-f]{64}$/.test(a.hash) || key !== anchorKey(tenantId, a.day)) throw new Error('shape');
      anchors.push(a);
    } catch { bad.push(key); }
  }
  return { anchors, bad };
}

/** In memory, for tests. Behaves like a locked bucket: create-only. */
export class MemoryAnchorStore implements AnchorStore {
  constructor(readonly id = 'memory') {}
  readonly objects = new Map<string, string>();
  async ensureReady() { /* nothing to prepare */ }
  async putIfAbsent(key: string, body: string) { if (this.objects.has(key)) return 'exists' as const; this.objects.set(key, body); return 'written' as const; }
  async get(key: string) { return this.objects.get(key) ?? null; }
  async list(prefix: string) { return [...this.objects.keys()].filter((k) => k.startsWith(prefix)); }
}
