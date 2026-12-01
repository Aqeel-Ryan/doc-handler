import Link from 'next/link';
import { operatorApi } from '@/lib/api';
import { Card, EmptyState } from '@/components/ui';
import { AutoRefresh } from '@/components/features/operator/AutoRefresh';

interface Row { tenantId: string; name: string | null; status: string; activeNow: number; lastSeenAt: string | null; jobsCreated24h: number; jobsOpen: number; requests24h: number; held24h: number; mailboxes: number; mailboxesWithProblems: number }
interface Report { at: string; windowMinutes: number; totals: { companies: number; activeNow: number; jobsCreated24h: number; requests24h: number; held24h: number; mailboxesWithProblems: number }; companies: Row[] }

const ago = (iso: string | null, now: string) => {
  if (!iso) return 'never';
  const s = Math.max(0, Math.round((new Date(now).getTime() - new Date(iso).getTime()) / 1000));
  return s < 90 ? `${s}s ago` : s < 5400 ? `${Math.round(s / 60)} min ago` : s < 129_600 ? `${Math.round(s / 3600)} h ago` : `${Math.round(s / 86_400)} d ago`;
};

/** What is happening now, per company. Counts and times only: no job, mail or person is named. Refreshes itself every 15 seconds. */
export default async function ActivityPage() {
  const r = await operatorApi<Report>('/activity');
  const t = r.totals;
  return (
    <>
      <AutoRefresh seconds={15} />
      <div className="page-head"><h1>Live activity</h1><p>Signed in = a live session that did something in the last {r.windowMinutes} minutes. Jobs and requests are for the last 24 hours. Refreshes every 15 seconds.</p></div>
      <div className="stack">
        <Card className="card-pad" data-testid="activity-totals">
          <b>{t.activeNow}</b> signed in now · <b>{t.jobsCreated24h}</b> jobs started · <b>{t.requests24h}</b> requests read · <b>{t.held24h}</b> held · <b>{t.mailboxesWithProblems}</b> mailboxes with trouble · {t.companies} companies
        </Card>
        {r.companies.length === 0 ? <Card><EmptyState title="No companies yet." icon="box" /></Card> : (
          <Card>
            <div className="table-wrap"><table>
              <thead><tr><th>Company</th><th>Signed in</th><th>Last seen</th><th>Jobs started</th><th>Open jobs</th><th>Requests</th><th>Held</th><th>Mailboxes</th></tr></thead>
              <tbody>{r.companies.map((c) => (
                <tr key={c.tenantId}>
                  <td><Link href={`/operator/companies/${c.tenantId}`}><b>{c.name}</b></Link>{c.status !== 'active' && <span className="small muted"> · {c.status}</span>}</td>
                  <td>{c.activeNow}</td>
                  <td className="small nowrap">{ago(c.lastSeenAt, r.at)}</td>
                  <td>{c.jobsCreated24h}</td>
                  <td>{c.jobsOpen}</td>
                  <td>{c.requests24h}</td>
                  <td>{c.held24h > 0 ? <b>{c.held24h}</b> : 0}</td>
                  <td>{c.mailboxes}{c.mailboxesWithProblems > 0 && <b role="alert"> · {c.mailboxesWithProblems} with trouble</b>}</td>
                </tr>
              ))}</tbody>
            </table></div>
          </Card>
        )}
      </div>
    </>
  );
}
