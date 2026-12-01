import { lang } from '@/lib/api';
import { DemurrageCalc } from '@/components/features/tools/DemurrageCalc';
import { tt } from '@/lib/tools/text';

export default async function Page() {
  const l = (await lang()) as 'en' | 'ar';
  const t = tt(l);
  return (
    <>
      <div className="page-head"><h1>{t.dnd_title}</h1><p dir="auto" data-testid="intro">{t.dnd_intro}</p></div>
      <DemurrageCalc l={l} />
    </>
  );
}
