import { api, me as getMe } from '@/lib/api';
import { readsMail } from '@/lib/roles';
import type { AlertList } from '@/lib/types';
import { PageHead } from '@/components/ui';
import { AlertsView } from '@/components/features/alerts/AlertsView';
import { T } from '@/components/T';

export default async function AlertsPage() {
  const [list, me] = await Promise.all([api<AlertList>('/alerts?unread=1'), getMe()]);
  return (
    <div className="page">
      <PageHead title={<T>Alerts</T>} lead={<T>What needs you: new RFQs, mail on your RFQs, partner answers and more. You see only your own alerts.</T>} />
      <AlertsView initial={list} inbox={readsMail(me.user)} />
    </div>
  );
}
