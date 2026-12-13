import { apiMaybe, me as getMe } from '@/lib/api';
import { ButtonLink, PageHead } from '@/components/ui';
import { worksRfqs } from '@/lib/roles';
import { AccountView } from '@/components/features/account/AccountView';
import { StaffLineView, type StaffLineState } from '@/components/features/account/StaffLineView';
import { Icon } from '@/components/ui';
import { T } from '@/components/T';

export default async function AccountPage() {
  const me = await getMe();
  const lcl = worksRfqs(me.user) ? await apiMaybe<{ answered: boolean }>('/me/lcl-digest') : null;   // the page is linked only once the person was asked (decision 51)
  // round 4.4 (decision 67): the person's own WhatsApp staff line; the API answers 404 to a person who may not have one (a plain Owner, the Admin, a Manager while Managers are off)
  const staff = me.user.role === 'admin' || (me.user.role === 'owner' && !worksRfqs(me.user)) ? null : await apiMaybe<StaffLineState>('/me/whatsapp');
  // decision 77: a coordinator's own default margin (only people who work RFQs have it)
  const dm = worksRfqs(me.user) ? await apiMaybe<{ marginPct: number | null }>('/me/default-margin') : null;
  return (
    <div className="page narrow">
      <PageHead title={<T>Account</T>} lead={<T>Your name, language, password and two-step sign-in.</T>} />
      {me.user.mfaSetupRequired && <div className="note-box" role="status" data-testid="mfa-required-note"><Icon name="info" size={18} /><span><T>As an Owner or an Admin you must set up two-step sign-in before you can use the rest of Spot.</T></span></div>}
      <AccountView me={me} defaultMargin={dm ? dm.marginPct : undefined} />
      {staff && <StaffLineView s={staff} />}
      {worksRfqs(me.user) && <p><ButtonLink href="/account/footer" icon="mail"><T>My footer</T></ButtonLink></p>}
      {worksRfqs(me.user) && lcl?.answered && <p><ButtonLink href="/account/lcl-digest" icon="fileText"><T>My weekly LCL list</T></ButtonLink></p>}
      {worksRfqs(me.user) && me.settings?.aqeelEnabled === false && <p><ButtonLink href="/account/choices" icon="settings"><T>My choices</T></ButtonLink></p>}
    </div>
  );
}
