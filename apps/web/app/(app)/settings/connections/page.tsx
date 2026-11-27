import { notFound } from 'next/navigation';
import { api, me as getMe } from '@/lib/api';
import { ConnectionsAdmin, type ConnectionsData } from '@/components/features/settings/ConnectionsAdmin';
import { T } from '@/components/T';

/** Settings > Connections (Owner): the company's TMS / ERP connections, the conflicts between sources, what waits to be sent there, and who wins when sources disagree. */
export default async function ConnectionsPage() {
  const me = await getMe();
  if (me?.user?.role !== 'owner') notFound();
  const [connections, conflicts, outbound, rules] = await Promise.all([
    api<ConnectionsData['connections']>('/hub/connections'), api<ConnectionsData['conflicts']>('/hub/conflicts'), api<ConnectionsData['outbound']>('/hub/outbound'), api<ConnectionsData['rules']>('/hub/source-rules'),
  ]);
  return (
    <>
      <div className="page-head"><h1><T>Connections</T></h1></div>
      <ConnectionsAdmin data={{ connections, conflicts, outbound, rules }} />
    </>
  );
}
