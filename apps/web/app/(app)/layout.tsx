import { Sidebar } from '@/components/layout/Sidebar';
import { apiMaybe, getTr, lang, me as getMe } from '@/lib/api';
import type { SmartPage } from '@/lib/inbox';
import { T, ZoneProvider } from '@/components/T';
import { AssistantDock, AssistantProvider } from '@/components/assistant/Assistant';
import type { AqeelStatus } from '@/lib/aqeel';
import { LockoutNotice } from '@/components/layout/LockoutNotice';
import { worksRfqs } from '@/lib/roles';
import { OnboardingNotice } from '@/components/layout/OnboardingNotice';
import { Banner } from '@/components/ui';

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const l = await lang();
  const me = await getMe();
  // The Inbox badge is the "Needs me" number (decision 62: the RFQs tagged "Needs you", with the unassigned ones a coordinator may claim and the work that came with no mail), from the same
  // source as the tags (GET /inbox/rfqs, its true counts). Only those who work RFQs have an inbox, a badge and Aqeel (the Owner, a manager and the Admin have none). API down: the shell still renders.
  const needsMe = worksRfqs(me.user) ? await apiMaybe<SmartPage>('/inbox/rfqs?folder=needs_me&limit=1') : null;
  // with no mailbox connected the inbox is empty, so it carries no number (owner, 13 Dec); the RFQs that need the person stay reachable on the RFQs page
  const boxes = worksRfqs(me.user) ? await apiMaybe<{ items: unknown[] }>('/inbox/mailboxes') : null;
  const badge = boxes && boxes.items.length === 0 ? 0 : (needsMe?.counts?.needs_me ?? needsMe?.total ?? 0);
  const alerts = (await apiMaybe<{ unread: number }>('/alerts/count'))?.unread ?? 0;
  const aqeel = worksRfqs(me.user) ? await apiMaybe<AqeelStatus>('/aqeel/status') : null;
  return (
    <ZoneProvider zone={me.settings.timezone ?? 'UTC'}>
    <AssistantProvider initial={aqeel}>
      <a className="skip-link" href="#main"><T>Skip to content</T></a>
      <div className="shell">
        <div className="side-col"><Sidebar me={me} badge={badge} alerts={alerts} lang={l} /></div>
        <main id="main" tabIndex={-1} data-design={worksRfqs(me.user) ? undefined : 'staff'}><LockoutNotice />{me.sample && <Banner tone="wait" icon="alert"><span data-testid="sample-banner"><T>Sample data: everything here is made up and nothing is sent.</T></span></Banner>}{me.access?.text && <Banner tone="need" icon="alert"><span data-testid="access-notice">{(await getTr())(me.access.text)}</span></Banner>}<OnboardingNotice role={me.user.role} />{children}</main>
      </div>
      <AssistantDock />
    </AssistantProvider>
    </ZoneProvider>
  );
}
