import { notFound } from 'next/navigation';
import { CockpitView } from '@/components/features/cockpit/CockpitView';
import type { CockpitData } from '@/components/features/cockpit/types';
import { api, me as getMe } from '@/lib/api';

export const metadata = { title: 'Cockpit' };

/** Agent prototype: the dark cockpit. Not found unless the company has the prototype switched on. */
export default async function CockpitPage() {
  const me = await getMe();
  const data = await api<CockpitData>('/cockpit');
  if (!data.enabled) notFound();
  return <CockpitView initial={data} tz={me?.user?.timezone ?? 'Asia/Qatar'} />;
}
