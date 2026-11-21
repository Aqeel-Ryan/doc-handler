import { api, lang, t as getT } from '@/lib/api';
import { Player } from '@/components/features/demo/Player';

export default async function DemoPage() {
  const [d, l, demo] = await Promise.all([getT(), lang(), api<{ demo: boolean; scenarios: Array<{ id: string; en: { title: string; shows: string }; ar: { title: string; shows: string }; steps: number }> }>('/demo')]);
  const t = Object.fromEntries(Object.entries(d).filter(([k]) => /^dm_/.test(k))) as Record<string, string>;
  return (
    <>
      <div className="page-head"><h1>{t.dm_title}</h1><p dir="auto">{demo.demo ? t.dm_intro : t.dm_not_demo}</p></div>
      {demo.demo && <Player scenarios={demo.scenarios} l={l as 'en' | 'ar'} t={t} />}
    </>
  );
}
