import { api, me as getMe } from '@/lib/api';
import type { Mailbox } from '@/lib/types';
import { notFound } from 'next/navigation';
import { worksRfqs } from '@/lib/roles';
import { PageHead } from '@/components/ui';
import { MailboxesView } from '@/components/features/mailboxes/MailboxesView';
import { T } from '@/components/T';

export default async function MailboxesPage() {
  const me = await getMe();
  if (me.user.role !== 'admin' && !worksRfqs(me.user)) notFound();
  const list = await api<{ items: Mailbox[]; commonExists: boolean }>('/mailboxes');
  const boxes = list.items;
  return (
    <div className="page">
      <PageHead title={<T>Mailboxes</T>} lead={me.user.role === 'admin' ? <T>The mailboxes of the company: address and status only, never their mail. The Admin connects the common mailbox.</T> : <T>Spot reads the mailboxes you connect, so a request in one of them becomes an RFQ. It sends only when a person presses send.</T>} />
      <MailboxesView boxes={boxes} meId={me.user.id} isAdmin={me.user.role === 'admin'} commonAddress={me.settings.commonMailbox} />
    </div>
  );
}
