import { api, getTr, t as getT } from '@/lib/api';
import { Ship } from '@/components/assistant/Ship';
import { AlexPanel } from '@/components/features/alex/AlexPanel';

export default async function AlexPage() {
  const tr = await getTr();
  const [d, c, who] = await Promise.all([getT(), api<{ changes: any[]; requests: any[]; can_approve: boolean }>('/alex/changes'), api<{ name: string; is_default: boolean }>('/assistant/settings').catch(() => ({ name: 'MARSA Assistant', is_default: true }))]);
  const t = Object.fromEntries(Object.entries(d).filter(([k]) => /^ax_/.test(k))) as Record<string, string>;
  return (<><div className="chat-hero"><Ship size={56} className="ship-calm" /><div><h1 dir="auto">{who.is_default ? tr('MARSA Assistant') : who.name}</h1><p dir="auto">{t.ax_intro}</p></div></div><AlexPanel t={t} changes={c.changes} requests={c.requests} canApprove={c.can_approve} /></>);
}
