import { notFound } from 'next/navigation';
import { api, me as getMe } from '@/lib/api';
import { FollowupSettings, type FollowupData } from '@/components/features/settings/FollowupSettings';
import { T } from '@/components/T';

/** The Owner's follow-up rules: when to chase, the weekend, public holidays, and which documents a job starts with. */
export default async function FollowupSettingsPage() {
  const me = await getMe();
  if (me?.user?.role !== 'owner') notFound();
  const d = await api<FollowupData>('/settings/followups');
  return (
    <>
      <div className="page-head"><h1><T>Document follow-ups</T></h1></div>
      <FollowupSettings d={d} />
    </>
  );
}
