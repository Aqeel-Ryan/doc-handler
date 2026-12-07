import { notFound } from 'next/navigation';
import { api, me as getMe } from '@/lib/api';
import { PageHead } from '@/components/ui';
import { LclDigestView } from '@/components/features/account/LclDigestView';
import { T } from '@/components/T';
import { worksRfqs } from '@/lib/roles';
import type { LclDigestData } from '@/lib/lcl-digest';

/** The weekly LCL list (decision 50): the person's own switch, address and lists. Always reachable by the person who writes mail. The switch is changed here only while Aqeel is off; while it is on, Aqeel changes it (decisions 39 and 51). */
export default async function LclDigestPage() {
  const me = await getMe();
  if (!worksRfqs(me.user)) notFound();
  const data = await api<LclDigestData>('/me/lcl-digest');
  return (
    <div className="page narrow">
      <PageHead title={<T>My weekly LCL list</T>} lead={<T>A weekly list of your own LCL RFQs that you quoted or won, with volume, weight, ready date and stage and no prices. MARSA prepares the text; you read it and send it yourself.</T>} />
      <LclDigestView initial={data} choice={data.choice} aqeelOn={me.settings?.aqeelEnabled !== false} />
    </div>
  );
}
