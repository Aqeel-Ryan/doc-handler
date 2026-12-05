import { me as getMe } from '@/lib/api';
import { PageHead } from '@/components/ui';
import { AccountView } from '@/components/features/account/AccountView';
import { Icon } from '@/components/ui';
import { T } from '@/components/T';

export default async function AccountPage() {
  const me = await getMe();
  return (
    <div className="page narrow">
      <PageHead title={<T>Account</T>} lead={<T>Your name, language, password and two-step sign-in.</T>} />
      {me.user.mfaSetupRequired && <div className="note-box" role="status" data-testid="mfa-required-note"><Icon name="info" size={18} /><span><T>As an Owner or an Admin you must set up two-step sign-in before you can use the rest of Spot.</T></span></div>}
      <AccountView me={me} />
    </div>
  );
}
