import { api, me as getMe } from '@/lib/api';
import type { Mailbox } from '@/lib/types';
import { notFound } from 'next/navigation';
import { worksRfqs } from '@/lib/roles';
import Link from 'next/link';
import { Banner, PageHead } from '@/components/ui';
import { MailboxesView } from '@/components/features/mailboxes/MailboxesView';
import { T } from '@/components/T';

export default async function MailboxesPage({ searchParams }: { searchParams: Promise<{ connect?: string; manage?: string; reason?: string }> }) {
  const q = await searchParams;
  const me = await getMe();
  if (me.user.role !== 'admin' && !worksRfqs(me.user)) notFound();
  const list = await api<{ items: Mailbox[]; commonExists: boolean }>('/mailboxes');
  const boxes = list.items;
  return (
    <div className="page">
      <PageHead title={<T>Mailboxes</T>} lead={me.user.role === 'admin' ? <T>The mailboxes of the company: address and status only, never their mail. The Admin connects the common mailbox.</T> : <T>Spot reads the mailboxes you connect, so a request in one of them becomes an RFQ. It sends only when a person presses send.</T>} />
      {q.connect === 'ok' && q.manage === '1' && (
        <Banner tone="ok" icon="check" action={me.user.role !== 'admin' ? <Link className="button small" href="/inbox"><T>Open the inbox</T></Link> : undefined}>
          <span data-testid="connect-result" data-result="manage"><T>MARSA may now manage your mailbox: mark mail read or unread, flag, archive, save drafts and send mail you write, each when you ask.</T></span></Banner>
      )}
      {q.connect === 'ok' && q.manage !== '1' && (
        <Banner tone="wait" icon="info"><span data-testid="connect-result" data-result="read"><T>Your mailbox is connected. MARSA was not given permission to manage it, so it stays read-only. You can allow that below, and if your company has to approve it first, ask the person who runs your email.</T></span></Banner>
      )}
      {q.connect === 'failed' && (
        <Banner tone="need" icon="alert"><span data-testid="connect-result" data-result="failed">{q.reason === 'bad_state' ? <T>That sign-in link expired. Start again from the mailbox below.</T> : <T>The sign-in did not finish, so nothing changed. Start again from the mailbox below.</T>}</span></Banner>
      )}
      <MailboxesView boxes={boxes} meId={me.user.id} isAdmin={me.user.role === 'admin'} commonAddress={me.settings.commonMailbox} />
    </div>
  );
}
