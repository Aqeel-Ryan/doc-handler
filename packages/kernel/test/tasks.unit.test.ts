import { describe, expect, it } from 'vitest';
import { countByTab, entitledTasks, sortTasks, type TaskItem } from '../src/index.ts';

const base: TaskItem = { id: 'finding:1', source: 'finding', module: 'ops_docs', tab: 'needs_you', reference: 'S1', client: null, title: 't', explanation: 'e', route: null, owner: { user_id: 'u1', name: 'Ann Lee', explicit: false }, since: '2026-11-01T00:00:00Z', deadline: null, href: '/x' };
const t = (o: Partial<TaskItem>): TaskItem => ({ ...base, ...o });
const now = new Date('2026-11-19T12:00:00Z');

describe('task view rules', () => {
  it('hides tasks of modules the company does not have, never tasks of Core', () => {
    const r = entitledTasks([t({ id: 'a', module: 'ops_docs' }), t({ id: 'b', module: 'sales' }), t({ id: 'c', module: 'core' })], ['ops_docs']);
    expect(r.map((x) => x.id)).toEqual(['a', 'c']);
  });
  it('orders tabs, then overdue, then nearest deadline, then oldest', () => {
    const r = sortTasks([
      t({ id: 'ready', tab: 'ready' }),
      t({ id: 'later', deadline: '2026-11-25T00:00:00Z' }),
      t({ id: 'overdue', deadline: '2026-11-10T00:00:00Z' }),
      t({ id: 'none-old', since: '2026-10-01T00:00:00Z' }),
      t({ id: 'soon', deadline: '2026-11-20T00:00:00Z' }),
      t({ id: 'waiting', tab: 'waiting' }),
    ], now);
    expect(r.map((x) => x.id)).toEqual(['overdue', 'soon', 'later', 'none-old', 'waiting', 'ready']);
  });
  it('counts per tab', () => expect(countByTab([t({}), t({ id: 'x', tab: 'waiting' }), t({ id: 'y', tab: 'waiting' })])).toEqual({ needs_you: 1, waiting: 2, ready: 0 }));
});

import { pickOwner } from '../src/index.ts';
describe('task owner', () => {
  const active = new Map([['a', 'Ann'], ['b', 'Bo'], ['o', 'Owner']]);
  it('takes the first candidate who is active; only the first slot counts as chosen by hand', () => {
    expect(pickOwner(['a', 'b', 'o'], active)).toEqual({ user_id: 'a', name: 'Ann', explicit: true });
    expect(pickOwner([null, 'b', 'o'], active)).toEqual({ user_id: 'b', name: 'Bo', explicit: false });
  });
  it('skips a person who is no longer active, and falls to the company Owner', () => {
    expect(pickOwner(['gone', null, 'gone2', undefined, 'o'], active)).toEqual({ user_id: 'o', name: 'Owner', explicit: false });
  });
  it('is null only when nobody is active', () => expect(pickOwner(['x'], new Map())).toBeNull());
});
