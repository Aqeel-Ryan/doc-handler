import { notFound } from 'next/navigation';
import { api, me as getMe } from '@/lib/api';
import { ProtectionDocument, type DocData } from '@/components/features/settings/ProtectionDocument';
import { PageHead } from '@/components/ui';
import { T } from '@/components/T';

/** The Owner's partner protection document (decision 16): upload it once, replace it when needed. Nobody else has this page. */
export default async function ProtectionPage() {
  const me = await getMe();
  if (me.user.role !== 'owner') notFound();
  const data = await api<DocData>('/settings/protection-document');
  return (
    <div className="page narrow" data-testid="settings-protection">
      <PageHead title={<T>Partner protection document</T>} lead={<T>The company’s document that a partner signs before a booking. Only the Owner holds it.</T>} />
      <ProtectionDocument data={data} />
    </div>
  );
}
