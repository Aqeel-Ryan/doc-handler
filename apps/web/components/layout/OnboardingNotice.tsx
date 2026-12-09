import Link from 'next/link';
import { apiMaybe } from '@/lib/api';
import { Banner } from '@/components/ui';
import { T } from '@/components/T';

/** A line for the Admin and the Owner until they have answered or skipped their set-up questions (round 6.3): the state is read from the audit log, so there is no setting for it. Everyone else: nothing. */
export async function OnboardingNotice({ role }: { role: string }) {
  if (role !== 'admin' && role !== 'owner') return null;
  const o = await apiMaybe<{ state: 'done' | 'skipped' | null }>('/settings/onboarding');
  if (!o || o.state !== null) return null;
  return <Banner tone="need" action={<Link href="/setup" className="button primary" data-testid="onboarding-start"><T>Start the questions</T></Link>}><span><T>Set up your company with a few short questions.</T></span></Banner>;
}
