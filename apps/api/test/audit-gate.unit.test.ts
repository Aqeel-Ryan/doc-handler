import { describe, expect, it } from 'vitest';
// @ts-expect-error a plain .mjs tool without types
import { gate } from '../../../tools/dev/audit-gate.mjs';

const adv = (id: string, severity: string, name = 'x') => ({ github_advisory_id: id, severity, module_name: name, title: 't', patched_versions: '>=2' });
describe('the dependency gate', () => {
  it('fails on a high or critical advisory nobody accepted; ignores low and moderate', () => {
    const r = gate([adv('A', 'critical'), adv('B', 'high'), adv('C', 'moderate'), adv('D', 'low')], [{ id: 'B', package: 'x' }]);
    expect(r.unaccepted).toHaveLength(1);
    expect(r.unaccepted[0]).toMatch(/critical x: t .*A$/);
  });
  it('an accepted debt that no longer appears is stale (the list only shrinks)', () => {
    expect(gate([], [{ id: 'B', package: 'x' }]).stale).toEqual(['x B']);
    expect(gate([adv('B', 'high')], [{ id: 'B', package: 'x' }])).toEqual({ unaccepted: [], stale: [] });
  });
});
