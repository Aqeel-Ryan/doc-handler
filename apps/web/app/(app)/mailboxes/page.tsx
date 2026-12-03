import { api, me as getMe } from '@/lib/api';
import type { Mailbox } from '@/lib/types';
import { PageHead } from '@/components/ui';
import { MailboxesView } from '@/components/features/mailboxes/MailboxesView';
import { T } from '@/components/T';

export default async function MailboxesPage() {
  const [me, list] = await Promise.all([getMe(), api<{ items: Mailbox[]; commonExists: boolean }>('/mailboxes')]);
  const boxes = list.items;
  return (
    <div className="page">
      <PageHead title={<T>Mailboxes</T>} lead={<T>Spot reads the mailboxes you connect, so a request in one of them becomes an RFQ. It sends only when a person presses send.</T>} />
      <MailboxesView boxes={boxes} meId={me.user.id} isOwner={me.user.role === 'owner'} commonAddress={me.settings.commonMailbox} />
    </div>
  );
}
