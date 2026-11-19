import { dayKey, fmtDay, fmtTime } from '@/lib/format';

export interface TimelineEvent { id: string; summary: string; auto: boolean; department: string | null; at: string }

const dayLabel = (key: string, at: string) => {
  const today = dayKey(new Date());
  const yesterday = dayKey(new Date(Date.now() - 86_400_000));
  return `${key === today ? 'Today' : key === yesterday ? 'Yesterday' : ''}${key === today || key === yesterday ? ' · ' : ''}${fmtDay(at)}`;
};

/**
 * What happened on a job, one dropdown per day (newest day first, all closed until opened), so a busy job is not a wall of text.
 * Plain <details>: it works without scripting and keeps its place for people who use a keyboard or a screen reader.
 */
export function JobTimeline({ events }: { events: TimelineEvent[] }) {
  const days = new Map<string, TimelineEvent[]>();
  for (const e of [...events].sort((a, b) => +new Date(b.at) - +new Date(a.at))) {
    const k = dayKey(e.at);
    days.set(k, [...(days.get(k) ?? []), e]);
  }
  if (!days.size) return <p className="secondary" style={{ margin: 0 }}>Nothing has happened on this job yet.</p>;
  return (
    <div className="job-days">
      {[...days.entries()].map(([k, list]) => (
        <details key={k}>
          <summary>
            <span className="job-day-name">{dayLabel(k, list[0]!.at)}</span>
            <span className="job-day-count">{list.length} event{list.length === 1 ? '' : 's'}</span>
          </summary>
          <ol className="job-timeline">
            {list.map((e) => (
              <li key={e.id} className={e.auto ? 'auto' : ''}>
                <div>{e.summary}</div>
                <div className="small muted">{e.auto ? 'Automatic' : 'By a person'}{e.department ? ` · ${e.department}` : ''} · {fmtTime(e.at)}</div>
              </li>
            ))}
          </ol>
        </details>
      ))}
    </div>
  );
}
