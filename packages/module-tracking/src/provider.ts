/**
 * Tracking providers. A provider answers "where is this leg now?" with times; MARSA never trusts one silently: every change a
 * provider makes goes through the same history and alert path as a person's edit.
 * Shipped: Manual (a person types the dates; asks nothing of anyone) and Fake (tests). There is NO live provider yet; see
 * docs/records/TRACKING-OPTIONS.md for the ones worth wiring and what each needs.
 */
export interface LegQuery { vessel: string | null; imo: string | null; voyage: string | null; loadPort: string | null; dischargePort: string | null }
export interface LegUpdate { latestDeparture?: Date | null; latestArrival?: Date | null; at: Date }

export interface TrackingProvider {
  readonly id: string;
  /** false: nothing outside MARSA is called. */
  readonly live: boolean;
  fetch(q: LegQuery): Promise<LegUpdate | null>;
}

/** Nothing to fetch: dates come from people. */
export class ManualProvider implements TrackingProvider {
  readonly id = 'manual';
  readonly live = false;
  async fetch(): Promise<LegUpdate | null> { return null; }
}

/** For tests: answers what it was told to, keyed by "imo|voyage" or "vessel|voyage". Never calls anything. */
export class FakeProvider implements TrackingProvider {
  readonly id = 'fake';
  readonly live = false;
  private readonly answers = new Map<string, LegUpdate>();
  calls: LegQuery[] = [];
  static key(q: Pick<LegQuery, 'imo' | 'vessel' | 'voyage'>) { return `${(q.imo ?? q.vessel ?? '').toUpperCase()}|${(q.voyage ?? '').toUpperCase()}`; }
  set(q: Pick<LegQuery, 'imo' | 'vessel' | 'voyage'>, u: LegUpdate) { this.answers.set(FakeProvider.key(q), u); }
  async fetch(q: LegQuery): Promise<LegUpdate | null> { this.calls.push(q); return this.answers.get(FakeProvider.key(q)) ?? null; }
}
