import { dayKey, fmtDay, fmtTime } from '@/lib/format';
import { T, TD } from '@/components/T';
import { getTr } from '@/lib/api';

export interface TimelineEvent { id: string; summary: string; code?: string; params?: Record<string, string>; auto: boolean; department: string | null; at: string }

const dayLabel = (key: string, at: string) => {
  const today = dayKey(new Date());
  const yesterday = dayKey(new Date(Date.now() - 86_400_000));
  return `${key === today ? 'Today' : key === yesterday ? 'Yesterday' : ''}${key === today || key === yesterday ? ' · ' : ''}${fmtDay(at)}`;
};

/**
 * What happened on a job, one dropdown per day (newest day first, all closed until opened), so a busy job is not a wall of text.
 * Plain <details>: it works without scripting and keeps its place for people who use a keyboard or a screen reader.
 */
export async function JobTimeline({ events }: { events: TimelineEvent[] }) {
  const tr = await getTr();
  const days = new Map<string, TimelineEvent[]>();
  for (const e of [...events].sort((a, b) => +new Date(b.at) - +new Date(a.at))) {
    const k = dayKey(e.at);
    days.set(k, [...(days.get(k) ?? []), e]);
  }
  if (!days.size) return <p className="secondary" style={{ margin: 0 }}><T>Nothing has happened on this job yet.</T></p>;
  return (
    <div className="job-days">
      {[...days.entries()].map(([k, list]) => (
        <details key={k}>
          <summary>
            <span className="job-day-name">{dayLabel(k, list[0]!.at)}</span>
            <span className="job-day-count">{list.length} <T>event</T>{list.length === 1 ? '' : 's'}</span>
          </summary>
          <ol className="job-timeline">
            {list.map((e) => (
              <li key={e.id} className={e.auto ? 'auto' : ''}>
                <div>{e.code ? <TD vars={e.params}>{e.code}</TD> : e.summary}</div>
                <div className="small muted">{e.auto ? tr('Automatic') : tr('By a person')}{e.department ? <> · <TD>{e.department}</TD></> : ''} · {fmtTime(e.at)}</div>
              </li>
            ))}
          </ol>
        </details>
      ))}
    </div>
  );
}
