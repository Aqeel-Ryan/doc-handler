import { notFound } from 'next/navigation';
import { guard } from '@/lib/guard';
import { ReadWindow } from '@/components/features/inbox/ReadWindow';

/**
 * One mail in its own window (decision 59: Shift+Enter in the list, or "Open in a new window" on a message). The address carries only the mailbox's id and the provider's id of the mail; the mail is
 * fetched by the browser (nothing of it is rendered here on the server). Opening it here is opening the mail (decision 31, see ReadWindow).
 */
export default async function ReadWindowPage({ searchParams }: { searchParams: Promise<{ mb?: string; id?: string }> }) {
  await guard('works');
  const { mb, id } = await searchParams;
  if (!mb || !id) notFound();
  return (
    <div className="page inbox-page inbox-popout">
      <ReadWindow mailboxId={mb} messageId={id} />
    </div>
  );
}
