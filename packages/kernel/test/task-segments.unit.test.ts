import { describe, expect, it } from 'vitest';
import { countBySegment, defaultSegment, needsAction, segmentOf, sortTasks, type TaskItem } from '../src/tasks.ts';

const now = new Date('2026-11-25T10:00:00Z');
const row = (o: Partial<TaskItem>): TaskItem => ({ id: 'x:' + Math.random(), source: 'job', module: 'jobs' as TaskItem['module'], tab: 'needs_you', reference: 'R', client: null, title: 't', explanation: '', route: null, owner: { user_id: 'u', name: 'U', explicit: false }, since: now.toISOString(), deadline: null, href: '/', ...o } as TaskItem);

describe('Tasks segments', () => {
  it('sorts each source into its segment, and an explicit segment wins', () => {
    expect(segmentOf({ source: 'finding' })).toBe('review');
    expect(segmentOf({ source: 'review' })).toBe('review');
    expect(segmentOf({ source: 'draft' })).toBe('send');
    expect(segmentOf({ source: 'failure' })).toBe('errors');
    expect(segmentOf({ source: 'alert' })).toBe('other');
    expect(segmentOf({ source: 'finding', segment: 'other' })).toBe('other');
  });
  it('counts only what needs action in the badge figure; waiting and told-only rows are listed but not counted', () => {
    expect(needsAction({ tab: 'waiting' })).toBe(false);
    expect(needsAction({ tab: 'needs_you' })).toBe(true);
    expect(needsAction({ tab: 'needs_you', actionable: false })).toBe(false);
    const c = countBySegment([row({ source: 'alert', actionable: false }), row({ source: 'alert', actionable: true }), row({ source: 'job', tab: 'waiting' })], now);
    expect(c.other).toMatchObject({ total: 3, actionable: 1 });
  });
  it('opens on the most urgent segment; ties go errors, then send, then review, then the rest', () => {
    expect(defaultSegment(countBySegment([], now))).toBe('other');
    expect(defaultSegment(countBySegment([row({ source: 'finding' }), row({ source: 'draft' })], now))).toBe('send');
    expect(defaultSegment(countBySegment([row({ source: 'finding' }), row({ source: 'failure' })], now))).toBe('errors');
    expect(defaultSegment(countBySegment([row({ source: 'finding', deadline: '2026-11-24T00:00:00Z' }), row({ source: 'job' })], now))).toBe('review');
  });
  it('told events and read alerts come after what needs action; alerts are listed newest first', () => {
    const told = row({ id: 'a:told', source: 'alert', actionable: false, since: '2026-11-25T09:00:00Z' });
    const old = row({ id: 'a:old', source: 'alert', actionable: true, since: '2026-11-20T09:00:00Z' });
    const fresh = row({ id: 'a:new', source: 'alert', actionable: true, since: '2026-11-25T09:30:00Z' });
    expect(sortTasks([told, old, fresh], now).map((x) => x.id)).toEqual(['a:new', 'a:old', 'a:told']);
    const routine = row({ id: 'j:1', source: 'job', since: '2026-11-01T00:00:00Z' });
    expect(sortTasks([routine, old], now).map((x) => x.id)).toEqual(['a:old', 'j:1']);   // an alert that needs action comes before routine work
  });
});
