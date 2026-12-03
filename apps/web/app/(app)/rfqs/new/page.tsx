import { me as getMe } from '@/lib/api';
import { PageHead } from '@/components/ui';
import { NewRfqForm } from '@/components/features/rfqs/NewRfqForm';
import { T } from '@/components/T';

export default async function NewRfqPage() {
  const me = await getMe();
  return (
    <div className="page narrow">
      <PageHead title={<T>New RFQ</T>} lead={<T>A request that came by phone, WhatsApp or a visit. Mail to the mailboxes becomes an RFQ by itself.</T>} />
      <NewRfqForm home={me.company.country} />
    </div>
  );
}
