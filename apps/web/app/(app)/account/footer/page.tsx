import { notFound } from 'next/navigation';
import { api, me as getMe } from '@/lib/api';
import { PageHead } from '@/components/ui';
import { FooterView } from '@/components/features/account/FooterView';
import { T } from '@/components/T';
import { worksRfqs } from '@/lib/roles';
import type { FooterData } from '@/lib/footer';

/** "My footer" (decision 36): only a coordinator, or an Owner the Admin marked also a coordinator, has one; for everyone else this page does not exist. */
export default async function FooterPage() {
  const me = await getMe();
  if (!worksRfqs(me.user)) notFound();
  const footer = await api<FooterData>('/me/footer');
  return (
    <div className="page">
      <PageHead title={<T>Templates</T>} lead={<T>Your details, your company’s details and a logo, added under every mail you write.</T>} tip={<T>Your footer is added to every mail you write in MARSA. Only you can change it.</T>} tipTestId="footer-note" />
      <FooterView initial={footer} />
    </div>
  );
}
