/**
 * MODULE 2 public API. Phase 1 ships the interface only; no provider is wired.
 * Consistency rules that depend on tracking must check entitlement and skip with a reason.
 */
export interface VesselRef { kind: 'vessel'; imo?: string; name?: string }
export interface ContainerRef { kind: 'container'; number: string }
export interface Milestone { code: string; at: Date; location?: string; source: string }
export type TrackResult = { status: 'ok'; milestones: Milestone[] } | { status: 'not_entitled' | 'unavailable'; reason: string };

export async function track(_ref: VesselRef | ContainerRef): Promise<TrackResult> {
  return { status: 'unavailable', reason: 'No tracking provider configured (Module 2 ships in Phase 3).' };
}
