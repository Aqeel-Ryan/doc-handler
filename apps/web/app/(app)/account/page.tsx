import { me as getMe } from '@/lib/api';
import { PageHead } from '@/components/ui';
import { AccountView } from '@/components/features/account/AccountView';
import { T } from '@/components/T';

export default async function AccountPage() {
  const me = await getMe();
  return (
    <div className="page narrow">
      <PageHead title={<T>Account</T>} lead={<T>Your name, language, password and two-step sign-in.</T>} />
      <AccountView me={me} />
    </div>
  );
}
