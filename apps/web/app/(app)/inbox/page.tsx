import { redirect } from 'next/navigation';
import { guard } from '@/lib/guard';
import { InboxView } from '@/components/features/inbox/InboxView';
import { T } from '@/components/T';
import { parseDeepLink, parseSmartFolder } from '@/lib/inbox';

/**
 * The inbox (decision 25: the coordinator's home). Only those who work RFQs have one (a coordinator, an Owner the Admin marked also a coordinator): a manager, a plain Owner and the Admin
 * get the plain not-found page, and the API answers 404 to them as well. The mail is fetched by the browser from the signed-in person's own mailbox when the page opens; nothing of it is
 * rendered here on the server.
 *
 * Round 3.2: `?folder=<smart folder>` opens that smart folder; `?rfq=<id>&step=<step>` (an alert, a notice, Aqeel) selects that RFQ and opens the pane on that step: the same screen, nothing marked read. Only an RFQ id and a step name are read here.
 */
export default async function InboxPage({ searchParams }: { searchParams: Promise<{ filter?: string; rfq?: string | string[]; step?: string | string[]; folder?: string | string[] }> }) {
  const { user } = await guard('works');
  const { filter, rfq, step, folder } = await searchParams;
  const deepLink = parseDeepLink({ rfq, step });
  const folderName = Array.isArray(folder) ? folder[0] : folder;
  if (!deepLink && folderName === 'passed_on') redirect('/rfqs?category=passed');
  if (!deepLink && folderName === 'won') redirect('/rfqs?category=success');
  return (
    <div className="page inbox-page">
      <h1 className="inbox-h1"><T>Inbox</T></h1>
      <InboxView registeredEmail={user.email} initialPossible={filter === 'possible'} deepLink={deepLink} smartFolder={parseSmartFolder(folder)} />
    </div>
  );
}
