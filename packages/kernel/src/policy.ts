/**
 * Outbound policy gate (SPEC §9, C3). Phase 1 has no outbound channel, but the gate exists now so
 * that every Phase 2 sender is written against it, and its tests run on every commit.
 *
 * The outbound worker MUST call assertMayMessage again immediately before sending, with state
 * freshly re-read in the same transaction. Two checks, two places, by design.
 */
export interface OutboundSubject {
  finding: { mode: 'live' | 'retrospective'; state: string };
  shipment: { is_retrospective: boolean };
  recipientIsClient: boolean;
  /** Has a human approved this specific message? Required for client sends in the first 90 days (C3). */
  humanApproved: boolean;
  tenantAutonomyGranted: boolean;
}

export class OutboundBlocked extends Error {
  constructor(readonly reason: string) {
    super(`outbound blocked: ${reason}`);
  }
}

export function assertMayMessage(s: OutboundSubject): void {
  if (s.shipment.is_retrospective) throw new OutboundBlocked('shipment is retrospective');
  if (s.finding.mode !== 'live') throw new OutboundBlocked('finding is retrospective');
  if (s.finding.state !== 'open') throw new OutboundBlocked(`finding is ${s.finding.state}`);
  if (s.recipientIsClient && !s.humanApproved && !s.tenantAutonomyGranted) {
    throw new OutboundBlocked('client message requires human approval');
  }
}
