import Link from 'next/link';
import { redirect } from 'next/navigation';
import { api, me as getMe } from '@/lib/api';
import { DOC_LABEL, ROLE_LABEL, fmtDay } from '@/lib/format';
import { docName, itemWords } from '@/lib/words';
import { startHref } from '@/lib/walk';
import type { HomeData } from '@/lib/types';
import { Greeting } from '@/components/layout/Greeting';
import { ButtonLink, Card, Chip, Details, EmptyState, Icon, IconDisc, SearchInput, SectionHeader, StatusPill, WaitingRow } from '@/components/ui';

const DOCS_SHOWN = 5;
const FALLBACK_TZ = 'Asia/Qatar';

/** Today: what needs you, what is waiting on others, and what is clear today. Role-aware. */
export default async function TodayPage() {
  const [h, me] = await Promise.all([api<HomeData>('/home'), getMe()]);
  const can = (p: string) => !!me?.permissions.includes(p);
  // First visit: people who can create shipments get the guided first shipment (skippable, reopenable).
  if (me?.user && !me.user.onboarding_done_at && can('shipment.create')) redirect('/guided');
  const now = new Date();
  const tz = h.timezone || me?.user?.timezone || FALLBACK_TZ;
  const first = me?.user?.display_name.split(' ')[0];
  const docsShown = h.documents.slice(0, DOCS_SHOWN);
  const needYou = h.problems.length + h.documents.length + h.arrivals.length;

  return (
    <>
      <div className="today-head">
        <div className="greeting">
          <Greeting name={first} serverZone={tz} serverNow={now.toISOString()} />
          <p className="secondary" style={{ margin: '6px 0 0' }}>Here is what needs you today.</p>
        </div>
        <SearchInput />
      </div>

      <div className="summary-pills" aria-label="Summary">
        <StatusPill tone="need" large>{h.counts.needYou} need you</StatusPill>
        <StatusPill tone="wait" large>{h.counts.waiting} waiting on others</StatusPill>
        <StatusPill tone="ok" large>{h.counts.clearToday} clear today</StatusPill>
      </div>

      <SectionHeader title="Needs you" id="needs-you" action={h.documents.length > 1 && can('finding.resolve') ? <Link href={startHref(h.documents[0]!.document_id, 'all', '/today')}>Review all {h.documents.length}</Link> : undefined} />
      {needYou === 0 ? (
        <Card><EmptyState title="Nothing needs you right now.">Problems due in the next 72 hours show up here.</EmptyState></Card>
      ) : (
        <ul className="task-list" aria-labelledby="needs-you" style={{ listStyle: 'none', margin: 0, padding: 0 }}>
          {h.arrivals.map((a) => (
            <Card as="li" key={`arr-${a.shipment_id}`} className="task">
              <IconDisc tone="need" icon="clock" />
              <div className="task-body">
                <h3 className="card-title task-title"><b>{a.shipment_reference}</b>: {a.text}</h3>
              </div>
              <div className="task-actions stacked"><ButtonLink variant="primary" href={`/shipments/${a.shipment_id}`}>Open</ButtonLink></div>
            </Card>
          ))}
          {h.problems.map((p) => (
            <Card as="li" key={p.finding_id} className="task">
              <IconDisc tone="need" icon="alert" />
              <div className="task-body">
                <div className="task-head">
                  <h3 className="card-title task-title"><b>{p.shipment_reference}</b>: {p.title}</h3>
                  <span className="task-due" data-overdue={!!p.deadline_at && new Date(p.deadline_at).getTime() < now.getTime() || undefined}>{dueText(p.deadline_at, now, tz)}</span>
                </div>
                <Details>
                  <p>{p.text}</p>
                  {p.rank && <p className="score">Ranked by urgency × severity × cost: {p.rank.urgency.toFixed(1)} × {p.rank.severity} × {p.rank.cost.toFixed(2)} = {p.rank.score}</p>}
                </Details>
              </div>
              <div className="task-actions stacked">
                {can('finding.resolve') || can('message.draft') ? (
                  <>
                    <ButtonLink variant="primary" href={`/shipments/${p.shipment_id}#finding-${p.finding_id}`}>Open</ButtonLink>
                    {can('message.draft') && (
                      <ButtonLink href={`/shipments/${p.shipment_id}#draft-${p.finding_id}`}>
                        Message the {(ROLE_LABEL[p.owner_party_role] ?? p.owner_party_role).toLowerCase()}
                      </ButtonLink>
                    )}
                  </>
                ) : (
                  <ButtonLink href={`/shipments/${p.shipment_id}`}>Open</ButtonLink>
                )}
              </div>
            </Card>
          ))}
          {docsShown.map((d) => {
            const w = itemWords(d);
            return (
              <Card as="li" key={d.document_id} className="task">
                <IconDisc tone="need" icon="file" />
                <div className="task-body">
                  <h3 className="card-title task-title"><b>{d.shipment_reference}</b>: {w.title}</h3>
                  <p>{w.detail}</p>
                  <p className="small"><b>{docName(d)}</b> <span className="muted mono">{d.filename}</span></p>
                  {d.doc_type && <div className="chips"><Chip>{DOC_LABEL[d.doc_type] ?? d.doc_type}</Chip></div>}
                </div>
                <div className="task-actions stacked">
                  {can('finding.resolve')
                    ? <ButtonLink variant="primary" href={startHref(d.document_id, 'doc', '/today')}>Review</ButtonLink>
                    : <ButtonLink href={`/shipments/${d.shipment_id}`}>Open</ButtonLink>}
                </div>
              </Card>
            );
          })}
        </ul>
      )}
      {h.documents.length > DOCS_SHOWN && (
        <p className="more-link"><Link href="/review">{h.documents.length - DOCS_SHOWN} more to review: see all in Review</Link></p>
      )}
      {h.later > 0 && (
        <p className="more-link"><Link href="/shipments">{h.later} more {h.later === 1 ? 'problem is' : 'problems are'} due later than 72 hours</Link></p>
      )}

      <SectionHeader title="Waiting on others" id="waiting" />
      {h.waiting.length === 0 ? (
        <Card><EmptyState title="Nothing is waiting on others." icon="clock">After you copy or send a message, the problem waits here until it is fixed.</EmptyState></Card>
      ) : (
        <ul className="task-list" aria-labelledby="waiting" style={{ listStyle: 'none', margin: 0, padding: 0 }}>
          {h.waiting.map((w) => (
            <WaitingRow key={w.finding_id} title={w.title} text={w.text} href={`/shipments/${w.shipment_id}#finding-${w.finding_id}`} linkLabel="Open shipment" />
          ))}
        </ul>
      )}

      <SectionHeader title="Clear today" id="clear-today" />
      <p className="secondary" style={{ marginBlock: '-4px 12px' }}>Shipments updated today with no open problems</p>
      <Card>
        <div className="task" style={{ gridTemplateColumns: 'auto minmax(0, 1fr)' }}>
          <IconDisc tone="ok" icon="check" />
          <b style={{ fontSize: 17 }}>{h.clearToday.length} clear today</b>
        </div>
        {h.clearToday.length > 0 ? (
          <ul className="ok-list">
            {h.clearToday.map((s) => (
              <li key={s.id}>
                <Link className="row-link" href={`/shipments/${s.id}`}>{s.reference}</Link>
                <span className="muted small">Updated {fmtDay(s.updated_at, tz)}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="secondary" style={{ margin: 0, padding: '0 24px 20px' }}>No shipment has been updated and cleared today.</p>
        )}
      </Card>

      <p className="footnote"><Icon name="lock" size={18} />MARSA never sends a message by itself. You always press Send.</p>
    </>
  );
}

function dueText(at: string | null, now: Date, tz: string): string {
  if (!at) return 'No deadline yet';
  const d = new Date(at);
  const date = fmtDay(d, tz);
  return d.getTime() < now.getTime() ? `Overdue since ${date}` : `Fix by ${date}`;
}
