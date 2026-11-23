import { Flash } from '@/components/layout/Flash';
import { ZoneSync } from '@/components/layout/ZoneSync';
import { Sidebar } from '@/components/layout/Sidebar';
import { AqeelButton } from '@/components/layout/AqeelButton';
import { api, lang, me as getMe, t as getT } from '@/lib/api';
import { T } from '@/components/T';

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const l = await lang();
  const me = await getMe();
  const d = await getT();
  let counts = { today: 0, review: 0, alerts: 0, jobs: 0 };
  try {
    const c = await api<{ today: number; review: number }>('/home/counts');
    const a = await api<{ unread: number }>('/alerts/count').catch(() => ({ unread: 0 }));
    const j = await api<Record<string, number>>('/jobs/counts').catch(() => ({}) as Record<string, number>);
    counts = { ...c, alerts: a.unread, jobs: Object.values(j).reduce((x, y) => x + y, 0) };
  } catch {
    /* API down: render the shell anyway */
  }
  return (
    <>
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
      <AqeelButton />
    </>
  );
}
