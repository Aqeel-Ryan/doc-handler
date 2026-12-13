import { notFound } from 'next/navigation';
import { apiMaybe, me as getMe } from '@/lib/api';
import { worksRfqs } from '@/lib/roles';
import type { LearnEntries, LearnSettings } from '@/lib/learning';
import { PageHead } from '@/components/ui';
import { SettingsTabs } from '@/components/features/settings/SettingsTabs';
import { LearningList } from '@/components/features/learning/LearningList';
import { T } from '@/components/T';

/** What Spot has learned from people's reviews: the Owner and the coordinators read it (the Admin and the Manager have no such page); the Owner also pauses learning and switches a kind on. */
export default async function LearningPage() {
  const me = await getMe();
  const owner = me.user.role === 'owner';
  if (!owner && !worksRfqs(me.user)) notFound();
  const [list, settings] = await Promise.all([apiMaybe<LearnEntries>('/learning/entries'), owner ? apiMaybe<LearnSettings>('/learning/settings') : Promise.resolve(null)]);
  return (
    <div className="page" data-testid="learning-page">
      {worksRfqs(me.user) && <SettingsTabs current="learning" />}
      <PageHead title={<T>What Spot has learned</T>} lead={<T>Each entry is one exact phrase, kept for this company only, learned only from what people confirmed. Revoke an entry to stop it for good.</T>} />
      <LearningList entries={list?.entries ?? []} paused={list?.paused ?? false} settings={settings} />
    </div>
  );
}
