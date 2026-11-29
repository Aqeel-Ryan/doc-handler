import { describe, expect, it } from 'vitest';
import { parseAgeRule } from '../src/status-age.ts';

describe('a status-age rule line', () => {
  it('reads the six parts', () => {
    expect(parseAgeRule('Under Inspection | 24h | inspection_slot_recorded | declarants+owners | No slot yet | Book it.')).toEqual({ status: 'Under Inspection', hours: 24, endOfDay: false, unless: 'inspection_slot_recorded', to: ['declarants', 'owners'], title: 'No slot yet', action: 'Book it.' });
    expect(parseAgeRule('Waiting | eod | - | owners | Unpaid | Pay it.')).toMatchObject({ endOfDay: true, hours: null, unless: null, to: ['owners'] });
  });
  it('refuses what it cannot read: a missing part, an unknown time, an unknown condition, no people', () => {
    for (const bad of ['', 'S | 24h | - | owners | t', 'S | soon | - | owners | t | a', 'S | 24h | when_it_rains | owners | t | a', 'S | 24h | - | nobody | t | a', ' | 24h | - | owners | t | a']) expect(parseAgeRule(bad), bad).toBeNull();
  });
});
