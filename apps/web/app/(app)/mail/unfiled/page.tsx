import { api, me as getMe } from '@/lib/api';
import { UnfiledRow } from '@/components/features/account/UnfiledFiles';
import type { UnfiledFile } from '@/components/features/account/unfiled-view';
import { Card, EmptyState } from '@/components/ui';
import { BackLink } from '@/components/layout/BackLink';

export const metadata = { title: 'Unfiled WhatsApp files' };

/**
 * Files you forwarded to the WhatsApp chat and left for the web ("File it later on the web"). Only your own forwards.
 * The chat links here: keep the path /mail/unfiled.
 */
export default async function UnfiledPage() {
  const [me, list, shipments] = await Promise.all([
    getMe(),
    api<{ files: UnfiledFile[] }>('/whatsapp/unfiled').catch(() => ({ files: [] })),
    api<Array<{ id: string; reference: string }>>('/shipments'),
  ]);
  const tz = me?.user?.timezone ?? 'Asia/Qatar';
  return (
    <>
      <BackLink href="/account">Account</BackLink>
      <div className="page-head"><h1>Unfiled WhatsApp files</h1></div>
      <p className="secondary">Files you forwarded to the chat without a shipment. Choose the shipment for each one to file it there.</p>
      <Card className="card-pad">
        {list.files.length === 0 ? <EmptyState title="Nothing waiting to be filed." icon="check" /> : (
          <ul className="people-list">{list.files.map((f) => <UnfiledRow key={f.id} f={f} shipments={shipments} tz={tz} />)}</ul>
        )}
      </Card>
    </>
  );
}
