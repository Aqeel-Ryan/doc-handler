import Link from 'next/link';
import { redirect } from 'next/navigation';
import { api, me as getMe } from '@/lib/api';
import { DOC_LABEL, ROLE_LABEL, reasonText } from '@/lib/format';
import type { HomeData } from '@/lib/types';
import { ButtonLink, Card, Chip, Details, EmptyState, Icon, IconDisc, SearchInput, SectionHeader, StatusPill, WaitingRow } from '@/components/ui';

const DOCS_SHOWN = 5;
const TZ = 'Asia/Qatar';

/** Today: what needs you, what is waiting on others, and what has no open problems. Role-aware. */
export default async function TodayPage() {
  const [h, me] = await Promise.all([api<HomeData>('/home'), getMe()]);
  const can = (p: string) => !!me?.permissions.includes(p);
  // First visit: people who can create shipments get the guided first shipment (skippable, reopenable).
  if (me?.user && !me.user.onboarding_done_at && can('shipment.create')) redirect('/guided');
  const now = new Date();
  const hour = Number(new Intl.DateTimeFormat('en-GB', { hour: 'numeric', hourCycle: 'h23', timeZone: TZ }).format(now));
  const part = hour < 12 ? 'morning' : hour < 17 ? 'afternoon' : 'evening';
  const first = me?.user?.display_name.split(' ')[0];
  const docsShown = h.documents.slice(0, DOCS_SHOWN);
  const needYou = h.problems.length + h.documents.length;

  return (
    <>
      <div className="today-head">
        <div className="greeting">
          <div className="today-date">{new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: TZ }).format(now)}</div>
          <h1>Good {part}{first ? `, ${first}` : ''}</h1>
          <p className="secondary" style={{ margin: '6px 0 0' }}>Here is what needs you today.</p>
        </div>
        <SearchInput />
      </div>

      <div className="summary-pills" aria-label="Summary">
        <StatusPill tone="need" large>{h.counts.needYou} need you</StatusPill>
        <StatusPill tone="wait" large>{h.counts.waiting} waiting on others</StatusPill>
        <StatusPill tone="ok" large>{h.counts.noProblems} with no open problems</StatusPill>
      </div>

      <SectionHeader title="Needs you" id="needs-you" action={h.documents.length ? <Link href="/review">See all in Review</Link> : undefined} />
      {needYou === 0 ? (
        <Card><EmptyState title="Nothing needs you right now.">Problems due in the next 72 hours show up here.</EmptyState></Card>
      ) : (
        <ul className="task-list" aria-labelledby="needs-you" style={{ listStyle: 'none', margin: 0, padding: 0 }}>
          {h.problems.map((p) => (
            <Card as="li" key={p.finding_id} className="task">
              <IconDisc tone="need" icon="alert" />
              <div className="task-body">
                <h3 className="card-title">{p.title}</h3>
                <p>{p.text}</p>
                <div className="chips">
                  <Chip>{p.shipment_reference}</Chip>
                  <Chip>{dueText(p.deadline_at, now)}</Chip>
                </div>
                {p.rank && (
                  <Details>
                    <p className="score">Ranked by urgency × severity × cost: {p.rank.urgency.toFixed(1)} × {p.rank.severity} × {p.rank.cost.toFixed(2)} = {p.rank.score}</p>
                  </Details>
                )}
              </div>
              <div className="task-actions">
                {can('finding.resolve') || can('message.draft') ? (
                  <>
                    <ButtonLink variant="primary" href={`/shipments/${p.shipment_id}#finding-${p.finding_id}`}>Look at it</ButtonLink>
                    {can('message.draft') && (
                      <ButtonLink href={`/shipments/${p.shipment_id}#draft-${p.finding_id}`}>
                        Ask the {(ROLE_LABEL[p.owner_party_role] ?? p.owner_party_role).toLowerCase()} to fix it
                      </ButtonLink>
                    )}
                  </>
                ) : (
                  <ButtonLink href={`/shipments/${p.shipment_id}`}>Open</ButtonLink>
                )}
              </div>
            </Card>
          ))}
          {docsShown.map((d) => (
            <Card as="li" key={d.document_id} className="task">
              <IconDisc tone="need" icon="file" />
              <div className="task-body">
                <h3 className="card-title">{d.title}</h3>
                <p>{reasonText(d.message, d.doc_type)} <span className="mono">{d.filename}</span></p>
                <div className="chips">
                  <Chip>{d.shipment_reference}</Chip>
                  {d.doc_type && <Chip>{DOC_LABEL[d.doc_type] ?? d.doc_type}</Chip>}
                </div>
              </div>
              <div className="task-actions">
                {can('finding.resolve')
                  ? <ButtonLink variant="primary" href={`/review/${d.document_id}`}>Check it</ButtonLink>
                  : <ButtonLink href={`/shipments/${d.shipment_id}`}>Open</ButtonLink>}
              </div>
            </Card>
          ))}
        </ul>
      )}
      {h.documents.length > DOCS_SHOWN && (
        <p className="more-link"><Link href="/review">{h.documents.length - DOCS_SHOWN} more documents to check: see all in Review</Link></p>
      )}
      {h.later > 0 && (
        <p className="more-link"><Link href="/shipments">{h.later} more {h.later === 1 ? 'problem is' : 'problems are'} due later than 72 hours</Link></p>
      )}

      <SectionHeader title="Waiting on others" id="waiting" />
      {h.waiting.length === 0 ? (
        <Card><EmptyState title="Nothing is waiting on others." icon="clock">When you approve or send a message, the problem waits here until it is fixed.</EmptyState></Card>
      ) : (
        <ul className="task-list" aria-labelledby="waiting" style={{ listStyle: 'none', margin: 0, padding: 0 }}>
          {h.waiting.map((w) => (
            <WaitingRow key={w.finding_id} title={w.title} text={w.text} href={`/shipments/${w.shipment_id}#finding-${w.finding_id}`} linkLabel="Open shipment" />
          ))}
        </ul>
      )}

      <SectionHeader title="No open problems" id="no-problems" />
      <Card>
        <div className="task" style={{ gridTemplateColumns: 'auto minmax(0, 1fr)' }}>
          <IconDisc tone="ok" icon="check" />
          <b style={{ fontSize: 17 }}>
            {h.noProblems.length === 1 ? '1 shipment has no open problems' : `${h.noProblems.length} shipments have no open problems`}
          </b>
        </div>
        {h.noProblems.length > 0 && (
          <details style={{ paddingInline: 24, paddingBlockEnd: 8 }}>
            <summary className="task-link" style={{ cursor: 'pointer' }}>Show them</summary>
            <ul className="ok-list" style={{ paddingInline: 0 }}>
              {h.noProblems.map((s) => (
                <li key={s.id}>
                  <Link className="row-link" href={`/shipments/${s.id}`}>{s.reference}</Link>
                  {s.note && <span className="muted small">{s.note}</span>}
                </li>
              ))}
            </ul>
          </details>
        )}
      </Card>

      <p className="footnote"><Icon name="lock" size={18} />MARSA never sends a message by itself. You always press Send.</p>
    </>
  );
}

function dueText(at: string | null, now: Date): string {
  if (!at) return 'No deadline yet';
  const d = new Date(at);
  const date = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: TZ }).format(d);
  return d.getTime() < now.getTime() ? `Overdue since ${date}` : `Fix by ${date}`;
}
