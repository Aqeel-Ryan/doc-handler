import { Flash } from '@/components/layout/Flash';
import { ZoneSync } from '@/components/layout/ZoneSync';
import { Sidebar } from '@/components/layout/Sidebar';
import { AssistantButton } from '@/components/layout/AssistantButton';
import { AssistantProvider } from '@/components/assistant/Assistant';
import { api, lang, me as getMe, t as getT } from '@/lib/api';
import { T } from '@/components/T';

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const l = await lang();
  const me = await getMe();
  const d = await getT();
  const assistantName = await api<{ name: string; is_default: boolean }>('/assistant/settings').then((r) => (r.is_default ? '' : r.name)).catch(() => '');
  let counts: { today: number; review: number; alerts: number; jobs: number; tasks: number; bookingRequests: boolean } = { today: 0, review: 0, alerts: 0, jobs: 0, tasks: 0, bookingRequests: false };
  try {
    const c = await api<{ today: number; review: number }>('/home/counts');
    // The Tasks badge counts only what needs action (not what waits on others, not an event that was only told, not what was read).
    const tk = await api<{ actionable: number }>('/tasks/counts').catch(() => ({ actionable: 0 }));
    const j = await api<Record<string, number>>('/jobs/counts').catch(() => ({}) as Record<string, number>);
    // "Booking requests" is in the sidebar only when it has something to do: a carrier system other than the built-in one is on, or a client's request is open.
    let bookingRequests = false;
    if (me?.modules.includes('ops_docs')) {
      const [bk, tms] = await Promise.all([api<{ to_review: number; waiting_client: number; ready: number }>('/bookings/counts').catch(() => null), api<{ adapter: string }>('/bookings/tms-settings').catch(() => null)]);
      bookingRequests = (!!tms && tms.adapter !== 'native') || (!!bk && bk.to_review + bk.waiting_client + bk.ready > 0);
    }
    counts = { ...c, alerts: 0, tasks: tk.actionable, jobs: Object.values(j).reduce((x, y) => x + y, 0), bookingRequests };
  } catch {
    /* API down: render the shell anyway */
  }
  return (
    <>
    <AssistantProvider name={assistantName}>
      <a className="skip-link" href="#main"><T>Skip to content</T></a>
      <div className="shell">
        <div className="side-col"><Sidebar me={me} counts={counts} lang={l} /></div>
        <main id="main">
          <Flash />
          {me?.demo && <div role="note" data-testid="demo-banner" style={{ background: '#fff4d6', border: '1px solid #e0b84c', padding: '8px 12px', marginBlockEnd: 12, borderRadius: 6 }} dir="auto">{(d as Record<string, string>).dm_banner}</div>}
          {me?.user && <ZoneSync saved={me.user.timezone} />}
          {children}
        </main>
      </div>
      <AssistantButton />
    </AssistantProvider>
    </>
  );
}
