import { notFound } from 'next/navigation';
import { api, apiMaybe, me as getMe } from '@/lib/api';
import { OpenMatches, type OpenMatch } from '@/components/features/sanctions/OpenMatches';
import type { SanctionsListsData } from '@/components/features/sanctions/sanctions';
import { SanctionsReviewers, type ReviewerCandidate } from '@/components/features/sanctions/SanctionsReviewers';
import { SanctionsSettings } from '@/components/features/sanctions/SanctionsSettings';
import { PageHead } from '@/components/ui';
import { SettingsTabs } from '@/components/features/settings/SettingsTabs';
import { worksRfqs } from '@/lib/roles';
import { T } from '@/components/T';

/** The sanctions lists (the Admin loads the files; the Owner and the coordinators read their age), the Owner's naming of reviewers, and the open matches for the reviewers. */
export default async function SanctionsSettingsPage() {
  const me = await getMe();
  if (me.user.role === 'manager') notFound();
  const data = await api<SanctionsListsData>('/sanctions/lists');
  const open = worksRfqs(me.user) ? await apiMaybe<{ items: OpenMatch[] }>('/sanctions/open-hits') : null;   // only the reviewers get it
  const reviewers = me.user.role === 'owner' ? await apiMaybe<{ items: ReviewerCandidate[] }>('/sanctions/reviewers') : null;
  return (
    <div className={worksRfqs(me.user) ? 'page' : 'page narrow'}>
      {worksRfqs(me.user) && <SettingsTabs current="sanctions" />}
      <PageHead title={me.user.role === 'owner' ? <T>Sanctions reviewers</T> : <T>Sanctions lists</T>} lead={<T>Your own lists, loaded by hand, and how old they are. Only the Admin loads them; only the people the Owner names clear a match.</T>} />
      {reviewers && <SanctionsReviewers people={reviewers.items} />}
      {open && <OpenMatches items={open.items} />}
      <SanctionsSettings data={data} />
    </div>
  );
}
