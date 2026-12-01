import { lang } from '@/lib/api';
import { RoiCalc } from '@/components/features/tools/RoiCalc';
import { tt } from '@/lib/tools/text';

export default async function Page() {
  const l = (await lang()) as 'en' | 'ar';
  const t = tt(l);
  return (
    <>
      <div className="page-head"><h1>{t.roi_title}</h1><p dir="auto" data-testid="intro">{t.roi_intro}</p></div>
      <RoiCalc l={l} />
    </>
  );
}
