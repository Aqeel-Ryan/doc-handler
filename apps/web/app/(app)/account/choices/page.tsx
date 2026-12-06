import { notFound } from 'next/navigation';
import { api, me as getMe } from '@/lib/api';
import { PageHead } from '@/components/ui';
import { ChoicesView } from '@/components/features/account/ChoicesView';
import { T } from '@/components/T';
import { worksRfqs } from '@/lib/roles';
import type { MyChoice } from '@/lib/choices';

/** "My choices" (decision 39): the answers a person gave to the ask-once questions, changeable here. It exists only while Aqeel is switched off for the company; otherwise an answer is changed by asking Aqeel. */
export default async function ChoicesPage() {
  const me = await getMe();
  if (!worksRfqs(me.user) || me.settings?.aqeelEnabled !== false) notFound();
  const { choices } = await api<{ choices: MyChoice[] }>('/me/choices');
  return (
    <div className="page narrow">
      <PageHead title={<T>My choices</T>} lead={<T>What you answered when MARSA asked you once. Change an answer here and it applies from the next mail or quotation.</T>} />
      <ChoicesView initial={choices} />
    </div>
  );
}
