import Link from 'next/link';
import { api, getTr } from '@/lib/api';
import type { MailStatus } from '@/lib/types';
import { ConnectImap } from '@/components/features/account/ConnectImap';
import { Card } from '@/components/ui';
import { T } from '@/components/T';

/** Connect a mailbox with an app password (Zoho, or another IMAP/SMTP host). */
export default async function ConnectMailbox() {
  const tr = await getTr();
  const s = await api<MailStatus>('/mail/status');
  const other = s.mailbox && s.mailbox.provider !== 'imap';
  return (
    <>
      <div className="page-head"><h1>{s.mailbox?.provider === 'imap' ? tr('Mailbox settings') : tr('Connect a mailbox')}</h1></div>
      {!s.imap_available ? (
        <Card className="card-pad"><p style={{ margin: 0 }}><T>Mailbox connections are not set up for MARSA yet (MAIL_TOKEN_KEY is missing). You can still drop saved emails (.eml or .msg) on a shipment.</T></p></Card>
      ) : other ? (
        <Card className="card-pad"><p style={{ margin: 0 }}><T>You already have a</T> {s.mailbox?.provider === 'microsoft' ? tr('Microsoft') : tr('Google')} <T>mailbox connected. Disconnect it on</T> <Link href="/account#mailbox"><T>your account</T></Link> <T>first.</T></p></Card>
      ) : (
        <ConnectImap s={s} />
      )}
    </>
  );
}
