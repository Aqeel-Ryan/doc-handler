import { guard } from '@/lib/guard';
import { InboxView } from '@/components/features/inbox/InboxView';
import { T } from '@/components/T';

/**
 * The inbox (decision 25: the coordinator's home). Only those who work RFQs have one (a coordinator, an Owner the Admin marked also a coordinator): a manager, a plain Owner and the Admin
 * get the plain not-found page, and the API answers 404 to them as well. The mail is fetched by the browser from the signed-in person's own mailbox when the page opens; nothing of it is
 * rendered here on the server.
 */
export default async function InboxPage({ searchParams }: { searchParams: Promise<{ filter?: string }> }) {
  await guard('works');
  const { filter } = await searchParams;
  return (
    <div className="page inbox-page">
      <h1 className="inbox-h1"><T>Inbox</T></h1>
      <InboxView initialPossible={filter === 'possible'} />
    </div>
  );
}
