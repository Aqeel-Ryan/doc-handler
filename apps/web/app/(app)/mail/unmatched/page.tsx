import { api, getTr } from '@/lib/api';
import { UnmatchedRow } from '@/components/features/account/Unmatched';
import { Card, EmptyState } from '@/components/ui';
import { BackLink } from '@/components/layout/BackLink';
import { T } from '@/components/T';

/** Your recent mail that matched no shipment, read live from your mailbox (MARSA keeps only a fingerprint of each). */
export default async function UnmatchedPage() {
  const tr = await getTr();
  const [mails, shipments] = await Promise.all([
    api<Array<{ provider_id: string; subject: string; from: string | null; date: string | null; attachments: number }>>('/mail/unmatched').catch(() => []),
    api<Array<{ id: string; reference: string }>>('/shipments'),
  ]);
  return (
    <>
      <BackLink href="/account#mailbox"><T>Account</T></BackLink>
      <div className="page-head"><h1><T>Unmatched mail</T></h1></div>
      <p className="secondary"><T>Mail from the last 14 days with no shipment reference. Link one by hand and its attachments are added.</T></p>
      <Card className="card-pad">
        {mails.length === 0 ? <EmptyState title={tr('Nothing unmatched.')} icon="mail" /> : (
          <ul className="people-list">{mails.map((m) => <UnmatchedRow key={m.provider_id} m={m} shipments={shipments} />)}</ul>
        )}
      </Card>
    </>
  );
}
