import Link from 'next/link';
import { api, getTr } from '@/lib/api';
import { fmtInZone } from '@/lib/format';
import { StartReading } from '@/components/features/account/StartReading';
import { Card, EmptyState } from '@/components/ui';
import { T } from '@/components/T';

interface Preview { examined: number; matched: number; days: number; shipments: Array<{ id: string; reference: string; mails: number }>; examples: Array<{ subject: string; from: string | null; date: string | null; reference: string | null; rule: string }> }

/** Dry run: what MARSA would link, from the last 14 days. Nothing is stored until Start. */
export default async function MailPreview() {
  const tr = await getTr();
  let p: Preview | null = null;
  let problem: string | null = null;
  try { p = await api<Preview>('/mail/preview'); } catch (e) {
    const m = (e as Error).message;
    problem = m.includes('Google asked') ? 'Reconnect needed: Google asked you to sign in again.'
      : m.includes('Microsoft asked') ? 'Reconnect needed: Microsoft asked you to sign in again.'
      : m.includes('Reconnect') ? 'Reconnect needed: the mail server did not accept the sign-in. Check it on your Account page.'
      : 'The mailbox did not respond. Try again in a moment.';
  }
  return (
    <>
      <div className="page-head"><h1><T>Before MARSA starts reading</T></h1></div>
      <div className="stack" style={{ maxInlineSize: 760 }}>
        <Card className="card-pad">
          <p className="secondary" style={{ marginBlockStart: 0 }}><T>This is a dry run of your last 14 days of mail. Nothing has been stored.</T></p>
          {problem && <p className="notice" role="alert">{problem} <Link href="/account"><T>Back to your account</T></Link></p>}
          {p && (
            <>
              <p><b>{p.matched}</b> <T>of</T> {p.examined} <T>mails would link to</T> <b>{p.shipments.length}</b> <T>shipment</T>{p.shipments.length === 1 ? '' : 's'}.</p>
              {p.shipments.length > 0 && <ul>{p.shipments.slice(0, 10).map((s) => <li key={s.id}>{s.reference}: {s.mails} <T>mail</T>{s.mails === 1 ? '' : 's'}</li>)}</ul>}
              {p.examples.length > 0 ? (
                <>
                  <h2 className="card-title" style={{ marginBlock: '16px 8px' }}><T>Examples</T></h2>
                  <ul className="people-list">{p.examples.map((x, i) => (
                    <li key={i}><span><b>{x.subject || tr('(no subject)')}</b><br /><span className="small muted">{x.from} · {x.date ? fmtInZone(x.date) : ''} · {x.rule === 'reply' ? tr('reply to a linked mail') : tr('mentions {reference}', { reference: x.reference })}</span></span></li>
                  ))}</ul>
                </>
              ) : <EmptyState title={tr('No recent mail mentions your shipments.')} icon="mail" />}
            </>
          )}
        </Card>
        <Card className="card-pad">
          <p className="notice info" style={{ marginBlockStart: 0 }}><T>Mails that link to a shipment are visible to everyone who can see that shipment. MARSA keeps the sender, recipients, date, subject and attachments, never the text of the mail. You are added to every shipment one of your mails links to.</T></p>
          <StartReading />
        </Card>
      </div>
    </>
  );
}
