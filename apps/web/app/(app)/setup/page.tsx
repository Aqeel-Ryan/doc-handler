import { redirect } from 'next/navigation';
import { apiMaybe, me as getMe } from '@/lib/api';
import { homeFor } from '@/lib/roles';
import { PageHead } from '@/components/ui';
import { Onboarding } from '@/components/features/settings/Onboarding';
import { T } from '@/components/T';
import type { OnboardingWho } from '@/lib/onboarding';

/** The first-sign-in questions (round 6.3, decision 71): the Admin's technical set-up, the Owner's policy. Nobody else has them. Voiced by Aqeel when the company has Aqeel on, a plain page when it is off. */
export default async function SetupPage() {
  const me = await getMe();
  const o = await apiMaybe<{ role: OnboardingWho; state: 'done' | 'skipped' | null; aqeel: boolean }>('/settings/onboarding');
  if (!o) redirect(homeFor(me.user));
  return (
    <div className="page narrow">
      <PageHead title={<T>Set up your company</T>} lead={o.role === 'both' ? <T>The technical set-up, then your company’s policy.</T> : o.role === 'admin' ? <T>The technical set-up: who shares a mailbox, whether managers are used, and the protection document.</T> : <T>Your company’s policy: working days, quotation currency, markup, payment terms and how long to wait for partners.</T>} />
      <Onboarding role={o.role} aqeel={o.aqeel} home={homeFor(me.user)} />
    </div>
  );
}
