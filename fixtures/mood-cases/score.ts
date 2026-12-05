import type { MoodRead } from '../../packages/signals/src/index.ts';
import type { MoodCase } from './types.ts';

export type Observed = { status: 'read'; labels: Array<{ kind: string; sentence: string; reminderCount?: number }>; dropped: Array<{ kind: string; reason: string }>; countUnverified: number } | { status: 'null' };
export const observe = (r: MoodRead | null): Observed => r ? { status: 'read', labels: r.labels, dropped: r.dropped, countUnverified: r.countUnverified } : { status: 'null' };

export interface Score { wrong: string[]; missed: string[]; groundingDrops: string[]; otherDrops: string[]; countOk: boolean | null; failed: boolean }
/** wrong = shown but not expected (not in must or may); missed = expected (must) but not shown. */
export function score(c: MoodCase, o: Observed): Score {
  if (o.status === 'null') return { wrong: [], missed: [...c.must], groundingDrops: [], otherDrops: [], countOk: null, failed: true };
  const shown = o.labels.map((l) => l.kind);
  const rem = o.labels.find((l) => l.kind === 'reminder');
  return {
    wrong: shown.filter((k) => !c.must.includes(k as never) && !c.may.includes(k as never)),
    missed: c.must.filter((k) => !shown.includes(k)),
    groundingDrops: o.dropped.filter((d) => d.reason === 'not_in_mail').map((d) => d.kind),
    otherDrops: o.dropped.filter((d) => d.reason !== 'not_in_mail').map((d) => `${d.kind}:${d.reason}`),
    countOk: c.count === undefined ? null : rem?.reminderCount === c.count,
    failed: false,
  };
}
