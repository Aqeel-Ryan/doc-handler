import Link from 'next/link';
import { api } from '@/lib/api';
import { UnmatchedRow } from '@/components/features/account/Unmatched';
import { Card, EmptyState } from '@/components/ui';
import { BackLink } from '@/components/layout/BackLink';

/** Your recent mail that matched no shipment, read live from your mailbox (MARSA keeps only a fingerprint of each). */
export default async function UnmatchedPage() {
  const [mails, shipments] = await Promise.all([
    api<Array<{ provider_id: string; subject: string; from: string | null; date: string | null; attachments: number }>>('/mail/unmatched').catch(() => []),
    api<Array<{ id: string; reference: string }>>('/shipments'),
  ]);
  return (
    <>
      <BackLink href="/account#mailbox">Account</BackLink>
      <div className="page-head"><h1>Unmatched mail</h1></div>
      <p className="secondary">Mail from the last 14 days with no shipment reference. Link one by hand and its attachments are added.</p>
      <p className="secondary small">Files forwarded to the WhatsApp chat without a shipment are under <Link href="/mail/unfiled">Unfiled WhatsApp files</Link>.</p>
      <Card className="card-pad">
        {mails.length === 0 ? <EmptyState title="Nothing unmatched." icon="mail" /> : (
          <ul className="people-list">{mails.map((m) => <UnmatchedRow key={m.provider_id} m={m} shipments={shipments} />)}</ul>
        )}
      </Card>
    </>
  );
}
