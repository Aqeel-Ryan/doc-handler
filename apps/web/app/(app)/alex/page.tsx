import { api, t as getT } from '@/lib/api';
import { AlexPanel } from '@/components/features/alex/AlexPanel';

export default async function AlexPage() {
  const [d, c] = await Promise.all([getT(), api<{ changes: any[]; requests: any[]; can_approve: boolean }>('/alex/changes')]);
  const t = Object.fromEntries(Object.entries(d).filter(([k]) => /^ax_/.test(k))) as Record<string, string>;
  return (<><div className="page-head"><h1>{t.ax_title}</h1><p dir="auto">{t.ax_intro}</p></div><AlexPanel t={t} changes={c.changes} requests={c.requests} canApprove={c.can_approve} /></>);
}
