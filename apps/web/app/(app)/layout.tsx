import { Sidebar } from '@/components/layout/Sidebar';
import { api, apiMaybe, lang, me as getMe } from '@/lib/api';
import type { RfqList } from '@/lib/types';
import { T, ZoneProvider } from '@/components/T';
import { AssistantDock, AssistantProvider } from '@/components/assistant/Assistant';
import type { AqeelStatus } from '@/lib/aqeel';
import { LockoutNotice } from '@/components/layout/LockoutNotice';
import { seesRfqs, worksRfqs } from '@/lib/roles';

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const l = await lang();
  const me = await getMe();
  // The RFQs badge shows only what needs a person: the to-do count (it already holds the unassigned RFQs) plus the mail that needs a person. API down: the shell still renders.
  // Only the people who see RFQs have a board and a badge, and only those who work them have Aqeel (the Owner, a manager and the Admin have neither).
  const list = seesRfqs(me.user) && me.user.role !== 'manager' ? await api<RfqList>('/rfqs?scope=mine&tab=todo').catch(() => null) : null;
  const badge = list ? list.counts.todo + list.banners.needPerson : 0;
  const alerts = (await apiMaybe<{ unread: number }>('/alerts/count'))?.unread ?? 0;
  const aqeel = worksRfqs(me.user) ? await apiMaybe<AqeelStatus>('/aqeel/status') : null;
  return (
    <ZoneProvider zone={me.settings.timezone ?? 'UTC'}>
    <AssistantProvider initial={aqeel}>
      <a className="skip-link" href="#main"><T>Skip to content</T></a>
      <div className="shell">
        <div className="side-col"><Sidebar me={me} badge={badge} alerts={alerts} lang={l} /></div>
        <main id="main" tabIndex={-1}><LockoutNotice />{children}</main>
      </div>
      <AssistantDock />
    </AssistantProvider>
    </ZoneProvider>
  );
}
