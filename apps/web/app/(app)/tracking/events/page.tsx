import { api, me as getMe, requireDepartmentFor, t as getT } from '@/lib/api';
import { PortEvents, type PortEventRow } from '@/components/features/tracking/PortEvents';

export default async function PortEventsPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  await requireDepartmentFor('tracking');
  const { tab } = await searchParams;
  const status = tab === 'unmatched' ? 'unmatched' : 'proposed';
  const [d, me, events, settings] = await Promise.all([getT(), getMe(), api<PortEventRow[]>(`/tracking/port-events?status=${status}`), api<{ adapter: string; settings: Record<string, string>; note: string }>('/tracking/port-settings')]);
  const labels = Object.fromEntries(Object.entries(d).filter(([k]) => /^(tr|tm)_/.test(k))) as Record<string, string>;
  return <PortEvents t={labels} tab={status} events={events} settings={settings} canSettings={!!me?.permissions.includes('team.manage')} canWork={!!me?.permissions.includes('finding.resolve')} />;
}
