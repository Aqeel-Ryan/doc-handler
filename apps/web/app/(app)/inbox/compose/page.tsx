import { notFound } from 'next/navigation';
import { guard } from '@/lib/guard';
import { composeTitleOf } from '@/lib/mail-window';
import { ComposeWindow } from '@/components/features/inbox/ComposeWindow';

/**
 * A draft in its own window (decision 59: "Open in a new window" on the inbox's editor). The address carries only the mailbox's id and the provider's id of the draft; the draft itself is read by
 * the browser from the person's own Drafts folder (nothing of it is rendered here on the server). Only those who have an inbox may open it, as for the inbox.
 */
export default async function ComposeWindowPage({ searchParams }: { searchParams: Promise<{ mb?: string; draft?: string; as?: string; common?: string }> }) {
  await guard('works');
  const { mb, draft, as, common } = await searchParams;
  if (!mb || !draft) notFound();
  return (
    <div className="page inbox-page inbox-popout">
      <ComposeWindow mailboxId={mb} draftId={draft} title={composeTitleOf(as)} fromCommon={common === '1'} />
    </div>
  );
}
