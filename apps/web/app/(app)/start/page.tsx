import Link from 'next/link';
import { api, me as getMe, t as getT } from '@/lib/api';
import { Card } from '@/components/ui';
import { AddressBox } from '@/components/features/start/AddressBox';
import { T } from '@/components/T';

interface State { address: string | null; mailbox_connected: boolean; first_email_at: string | null; first_document: { id: string; status: string; shipment_id: string; filename: string | null } | null; review_open: boolean; steps: Array<{ key: string; done: boolean }>; complete: boolean; forwarding_ready: boolean }

export default async function StartPage() {
  const [d, s, me] = await Promise.all([getT(), api<State>('/onboarding'), getMe()]);
  const t = Object.fromEntries(Object.entries(d).filter(([k]) => /^ob_/.test(k))) as Record<string, string>;
  const done = (k: string) => s.steps.find((x) => x.key === k)?.done;
  const canMake = me?.user?.role === 'owner' || me?.user?.role === 'manager';
  const tick = (k: string) => <span data-testid={`step-${k}`} data-done={!!done(k)} aria-label={done(k) ? t.ob_done : ''}>{done(k) ? '✓ ' : '○ '}</span>;
  return (
    <>
      <div className="page-head"><h1>{t.ob_title}</h1><p dir="auto">{t.ob_intro}</p></div>
      <div className="stack" style={{ maxInlineSize: 720 }}>
        <Card className="card-pad"><h2 className="card-title">{tick('choose')}{t.ob_step_choose}</h2>
          <p style={{ margin: '0 0 6px' }}><Link className="button" href="/account#mailbox" data-testid="connect-link">{t.ob_connect}</Link> <span className="small muted">{t.ob_connect_note}</span></p>
          <h3 style={{ margin: '12px 0 4px' }}>{t.ob_forward}</h3>
          <AddressBox address={s.address} ready={s.forwarding_ready} canMake={canMake} t={t} />
        </Card>
        <Card className="card-pad"><h2 className="card-title">{tick('first_email')}{t.ob_step_first}</h2>
          {s.first_email_at ? <p style={{ margin: 0 }} data-testid="first-email">{t.ob_first_at}: {s.first_email_at.slice(0, 16).replace('T', ' ')} <T>UTC</T></p> : <p className="small muted" style={{ margin: 0 }} data-testid="waiting" dir="auto">{t.ob_waiting}</p>}
        </Card>
        <Card className="card-pad"><h2 className="card-title">{tick('review')}{t.ob_step_review}</h2>
          {s.first_document ? (done('review') ? <p style={{ margin: 0 }}>{t.ob_review_done}</p> : <Link className="button primary" data-testid="review-first" href={`/review/${s.first_document.id}`}>{t.ob_review_doc}{s.first_document.filename ? `: ${s.first_document.filename}` : ''}</Link>) : <p className="small muted" style={{ margin: 0 }}>—</p>}
        </Card>
        {s.complete && <p role="status" data-testid="complete" dir="auto">{t.ob_complete}</p>}
      </div>
    </>
  );
}
