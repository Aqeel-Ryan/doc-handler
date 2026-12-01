import { describe, expect, it } from 'vitest';
import { evaluatePlausibility, lengthOf, palletsIn } from '../src/reconcile/plausibility.ts';
import type { SnapshotField } from '../src/reconcile/engine.ts';

const doc = (docType: string, id = `d-${docType}`) => ({ id, docType: docType as never, versionId: `v-${id}` });
const field = (documentId: string, path: string, raw: string): SnapshotField => ({ id: `${documentId}-${path}`, documentId, docType: 'booking_confirmation', path, raw, norm: null, confidence: 0.98, page: 1, bbox: null, verifications: {}, verificationDetail: {} });
const findings = (o: ReturnType<typeof evaluatePlausibility>) => o.filter((x) => x.status === 'finding') as Array<{ candidate: { severity: string; title: string; detail: string; ruleId: string } }>;

describe('packages per container', () => {
  it('reads the length of a container and the pallets in a count, and nothing it is not sure of', () => {
    expect(['45G1', '40HC', "2 x 40' HC", '20GP', '40 ft', 'LCL', null].map(lengthOf)).toEqual(['45', '40', '40', '20', '40', null, null]);
    expect([palletsIn('640 Pallets', null), palletsIn('640', 'PLTS'), palletsIn('640 CARTONS', null), palletsIn('1,200', 'pallets')]).toEqual([640, 640, null, 1200]);
  });
  it('640 pallets across 2 × 45G1 is raised, as a warning (never blocking)', () => {
    const d = doc('booking_confirmation');
    const f = findings(evaluatePlausibility({ documents: [d], fields: [field(d.id, 'cargo.package_count', '640 Pallets'), field(d.id, 'cargo.package_type', 'Pallets')] }, { containerCount: 2, containerType: '45G1' }));
    expect(f).toHaveLength(1);
    expect(f[0]!.candidate).toMatchObject({ ruleId: 'P2.pallets_per_container', severity: 'warning' });
    expect(f[0]!.candidate.title).toContain('640 pallets cannot fit in 2 × 45');
  });
  it('a load that fits is satisfied, and the limit is company config over the defaults', () => {
    const d = doc('packing_list');
    const fields = [field(d.id, 'cargo.package_count', '44 Pallets')];
    expect(findings(evaluatePlausibility({ documents: [d], fields }, { containerCount: 2, containerType: '40HC' }))).toHaveLength(0);
    expect(findings(evaluatePlausibility({ documents: [d], fields }, { containerCount: 2, containerType: '40HC', limits: { '40': 20 } }))).toHaveLength(1);
  });
  it('says nothing when it cannot tell: cartons, no container count, or no container length', () => {
    const d = doc('booking_confirmation');
    const cartons = [field(d.id, 'cargo.package_count', '640 Cartons')];
    expect(evaluatePlausibility({ documents: [d], fields: cartons }, { containerCount: 2, containerType: '45G1' }).filter((x) => x.status === 'finding')).toHaveLength(0);
    const pallets = [field(d.id, 'cargo.package_count', '640 Pallets')];
    expect(evaluatePlausibility({ documents: [d], fields: pallets }, { containerCount: null, containerType: '45G1' })).toEqual([]);
    expect(evaluatePlausibility({ documents: [d], fields: pallets }, { containerCount: 2, containerType: null })).toEqual([]);
  });
});
