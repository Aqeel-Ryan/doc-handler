import Link from 'next/link';
import { api } from '@/lib/api';
import type { MailStatus } from '@/lib/types';
import { ConnectImap } from '@/components/features/account/ConnectImap';
import { Card } from '@/components/ui';

/** Connect a mailbox with an app password (Zoho, or another IMAP/SMTP host). */
export default async function ConnectMailbox() {
  const s = await api<MailStatus>('/mail/status');
  const other = s.mailbox && s.mailbox.provider !== 'imap';
  return (
    <>
      <div className="page-head"><h1>{s.mailbox?.provider === 'imap' ? 'Mailbox settings' : 'Connect a mailbox'}</h1></div>
      {!s.imap_available ? (
        <Card className="card-pad"><p style={{ margin: 0 }}>Mailbox connections are not set up for MARSA yet (MAIL_TOKEN_KEY is missing). You can still drop saved emails (.eml or .msg) on a shipment.</p></Card>
      ) : other ? (
        <Card className="card-pad"><p style={{ margin: 0 }}>You already have a {s.mailbox?.provider === 'microsoft' ? 'Microsoft' : 'Google'} mailbox connected. Disconnect it on <Link href="/account#mailbox">your account</Link> first.</p></Card>
      ) : (
        <ConnectImap s={s} />
      )}
    </>
  );
}
