/**
 * MODULE 2 public API: vessel tracking, sold separately. Behind a company setting (off by default). The module keeps a shipment's
 * journey as legs, keeps the history of every departure and arrival change, and raises an alert when an arrival moves by more than
 * the company's threshold. Providers: Manual (a person types the dates) and Fake (tests). No live provider is wired yet.
 * Consistency rules that depend on tracking must check the setting and skip with a reason.
 */
export * from './provider.ts';
export * from './legs.ts';
export * from './aisstream.ts';

export interface VesselRef { kind: 'vessel'; imo?: string; name?: string }
export interface ContainerRef { kind: 'container'; number: string }
export interface LegacyMilestone { code: string; at: Date; location?: string; source: string }
export type TrackResult = { status: 'ok'; milestones: LegacyMilestone[] } | { status: 'not_entitled' | 'unavailable'; reason: string };

/** Kept for callers of the earlier interface: no live provider is configured. */
export async function track(_ref: VesselRef | ContainerRef): Promise<TrackResult> {
  return { status: 'unavailable', reason: 'No live tracking provider is configured. Dates are entered by hand (Manual provider).' };
}
export * from './milestones.ts';
export * from './transshipment.ts';
export * from './port.ts';
export * from './estimates.ts';
export * from './status-mail-ai.ts';
export * from './ais-check.ts';
export * from './sanity.ts';
export * from './ais-watch.ts';
