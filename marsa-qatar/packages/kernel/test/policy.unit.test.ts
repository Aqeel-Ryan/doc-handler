import { describe, expect, it } from 'vitest';
import { assertMayMessage, OutboundBlocked, type OutboundSubject } from '../src/index.ts';

// SPEC §9: written first. A historical finding must never be able to message a real client.
const ok: OutboundSubject = {
  finding: { mode: 'live', state: 'open' }, shipment: { is_retrospective: false },
  recipientIsClient: true, humanApproved: true, tenantAutonomyGranted: false,
};

describe('outbound policy gate', () => {
  it('allows an approved live message', () => expect(() => assertMayMessage(ok)).not.toThrow());
  it('blocks a retrospective shipment even if approved and autonomous', () => {
    expect(() => assertMayMessage({ ...ok, shipment: { is_retrospective: true }, tenantAutonomyGranted: true })).toThrow(OutboundBlocked);
  });
  it('blocks a retrospective finding even on a live shipment', () => {
    expect(() => assertMayMessage({ ...ok, finding: { mode: 'retrospective', state: 'open' }, tenantAutonomyGranted: true })).toThrow(/retrospective/);
  });
  it('blocks closed findings', () => {
    for (const state of ['resolved', 'accepted', 'waived', 'false_positive']) {
      expect(() => assertMayMessage({ ...ok, finding: { mode: 'live', state } })).toThrow(OutboundBlocked);
    }
  });
  it('requires human approval for client messages without granted autonomy (C3)', () => {
    expect(() => assertMayMessage({ ...ok, humanApproved: false })).toThrow(/approval/);
  });
});
