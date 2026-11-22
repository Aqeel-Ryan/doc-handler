import { api, t as getT } from '@/lib/api';
import { AirSettings, type AirSettingsValues } from '@/components/features/rates/AirSettings';

export default async function AirSettingsPage() {
  const [d, v] = await Promise.all([getT(), api<AirSettingsValues>('/rates/settings')]);
  const t = Object.fromEntries(Object.entries(d).filter(([k]) => /^as_/.test(k))) as Record<string, string>;
  return (<><div className="page-head"><h1>{t.as_title}</h1><p dir="auto">{t.as_intro}</p></div><AirSettings t={t} v={v} /></>);
}
