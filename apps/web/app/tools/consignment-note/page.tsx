import { lang } from '@/lib/api';
import { ConsignmentForm } from '@/components/features/tools/ConsignmentForm';
import { tt } from '@/lib/tools/text';

export default async function Page() {
  const l = (await lang()) as 'en' | 'ar';
  const t = tt(l);
  return (
    <>
      <div className="page-head"><h1>{t.cn_title}</h1><p dir="auto" data-testid="intro">{t.cn_intro}</p></div>
      <ConsignmentForm l={l} />
    </>
  );
}
