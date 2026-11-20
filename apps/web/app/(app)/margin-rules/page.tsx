import { api, me as getMe, t as getT } from '@/lib/api';
import { MarginRules } from '@/components/features/rates/MarginRules';

export default async function MarginRulesPage() {
  const [d, me, rules, clients, partners] = await Promise.all([getT(), getMe(), api<Array<any>>('/margin-rules'), api<Array<{ id: string; name: string }>>('/clients').catch(() => []), api<Array<{ id: string; name: string }>>('/partners').catch(() => [])]);
  const t = Object.fromEntries(Object.entries(d).filter(([k]) => /^mr_/.test(k))) as Record<string, string>;
  return (
    <>
      <div className="page-head"><h1>{t.mr_title}</h1><p dir="auto">{t.mr_intro}</p></div>
      <MarginRules t={t} rules={rules} clients={clients} partners={partners} canManage={!!me?.permissions.includes('margin.manage')} />
    </>
  );
}
