'use client';
import { useTr } from '@/components/T';
export type SegState = 'done' | 'current' | 'skipped' | 'todo';
/** More items than this: one continuous bar instead of a segment each. */
export const MAX_SEGMENTS = 12;

const WORD: Record<SegState, string> = { done: 'done', current: 'current', skipped: 'skipped', todo: 'not started' };

/** One state per review item: the ones already seen (done, or skipped for now), this one, the rest not started. */
export function segmentStates(seen: string[], skip: string[], index: number, total: number): SegState[] {
  const before: SegState[] = seen.slice(0, Math.max(0, index - 1)).map<SegState>((id) => (skip.includes(id) ? 'skipped' : 'done'));
  while (before.length < index - 1) before.push('done');
  const rest: SegState[] = Array.from({ length: Math.max(0, total - index) }, () => 'todo');
  return [...before, 'current' as SegState, ...rest].slice(0, Math.max(total, 1));
}

type LinkLike = (props: { href: string; className?: string; 'aria-label'?: string; title?: string; 'data-state'?: string; children?: React.ReactNode }) => React.ReactElement | null;
const Plain: LinkLike = ({ children, ...p }) => <a {...p}>{children}</a>;

/** The "Item N of M" progress: a segment per item, or one continuous bar above MAX_SEGMENTS.
 *  `hrefs[i]` makes segment i a link back to that item (only items already visited have one). */
export function SegmentedBar({ states, index, hrefs, Link = Plain }: { states: SegState[]; index: number; hrefs?: Array<string | null>; Link?: LinkLike }) {
  const tr = useTr();
  const total = states.length;
  const done = states.filter((s) => s === 'done').length;
  const skipped = states.filter((s) => s === 'skipped').length;
  const label = `Item ${index} of ${total}`;
  const text = `${label}: ${done} done${skipped ? `, ${skipped} skipped` : ''}`;
  const continuous = total > MAX_SEGMENTS;
  const meter = { role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': total, 'aria-valuenow': done, 'aria-valuetext': text, 'aria-label': 'Items reviewed' } as const;
  return (
    <div className="seg-wrap">
      <b className="seg-label">{label}</b>
      {continuous ? (
        <div className="seg-bar continuous" {...meter}><i style={{ inlineSize: `${(done / total) * 100}%` }} /></div>
      ) : (
        <>
          {/* The segments hold links, so the progress values sit on a hidden element beside them. */}
          <div className="visually-hidden" {...meter}>{text}</div>
          <div className="seg-bar" role="group" aria-label={tr('Items in this review')}>
            {states.map((s, i) => {
              const href = hrefs?.[i];
              const name = `Item ${i + 1}: ${WORD[s]}`;
              return href
                ? <Link key={i} href={href} className={`seg ${s} go`} data-state={s} aria-label={tr('{name}. Go back to it', { name })} title={tr('Item {v0}: go back', { v0: i + 1 })} />
                : <i key={i} className={`seg ${s}`} data-state={s} role="img" aria-label={name} />;
            })}
          </div>
        </>
      )}
    </div>
  );
}

/** The thin bar under "Values to confirm · 0 of 2" in the values panel. */
export function ValuesBar({ done, total, label }: { done: number; total: number; label: string }) {
  return (
    <div className="values-bar" role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={done} aria-label={label} aria-valuetext={`${done} of ${total}`}>
      <i style={{ inlineSize: `${total ? (done / total) * 100 : 0}%` }} />
    </div>
  );
}
