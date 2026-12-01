import { lang } from '@/lib/api';
import { IncotermsTable } from '@/components/features/tools/IncotermsTable';
import { tt } from '@/lib/tools/text';

export default async function Page() {
  const l = (await lang()) as 'en' | 'ar';
  const t = tt(l);
  return (
    <>
      <div className="page-head"><h1>{t.inc_title}</h1><p dir="auto" data-testid="intro">{t.inc_disclaimer}</p></div>
      <IncotermsTable l={l} />
    </>
  );
}
