import Link from 'next/link';
import { api, apiMaybe, getTr, lang as getLang, me as getMe } from '@/lib/api';
import { readsMail } from '@/lib/roles';
import { paneHref } from '@/lib/pane';
import type { ApprovalState } from '@/lib/approval';
import { formatWhen, howArrivedText, piecesLines, statusTone, timelineWord, transPref } from '@/lib/rfq';
import type { RfqDetail, Team } from '@/lib/types';
import { Card, Icon, Latin, PageHead, StatusPill } from '@/components/ui';
import { T, TD } from '@/components/T';
import { RfqParties } from '@/components/features/rfqs/RfqParties';
import { Lanes } from '@/components/features/rfqs/Lanes';
import { ApprovalCard } from '@/components/features/approvals/ApprovalCard';
import { Quotation } from '@/components/features/quotation/Quotation';
import type { QuotationData } from '@/lib/quotation';

/**
 * One RFQ, READ ONLY: its details and its timeline (decision 60: all RFQ work happens in the inbox's right-hand pane, step by step; the check and price pages are gone). The person who works it has
 * "Open in the inbox", which opens the same RFQ's pane on its next step. A manager (no inbox) reads it here and decides what is addressed to them: approve or decline (the approval card's own buttons).
 * The API answers 404 for one that does not exist or that this person may not see; api() turns that into the plain not-found page.
 */
export default async function RfqPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ from?: string }> }) {
  const { id } = await params;
  const { from } = await searchParams;
  const detail = await api<RfqDetail>(`/rfqs/${encodeURIComponent(id)}`);
  const [me, team, tr, lang, approvals] = await Promise.all([getMe(), apiMaybe<Team>('/team'), getTr(), getLang(), apiMaybe<ApprovalState>(`/rfqs/${encodeURIComponent(id)}/approvals`)]);
  const inbox = readsMail(me.user);
  // a manager (no inbox) decides an approval with the quotation in front of them: its cost, markup and selling price, read only (as the old "Review the price" showed it to them)
  const quotation = !inbox && approvals?.requests?.length ? await apiMaybe<QuotationData>(`/rfqs/${encodeURIComponent(id)}/quotation`) : null;
  const { rfq, lanes, timeline } = detail;
  const people = (team?.users ?? []).filter((u) => u.status === 'active').map((u) => ({ id: u.id, name: u.displayName }));   // coordinators only: the people an RFQ can be passed to
  // Timeline entries carry people as ids (data.to, data.from); the names come from the team list and the current assignee.
  const names = new Map<string, string>([...people.map((u) => [u.id, u.name] as [string, string]), ...(rfq.assignee?.name ? [[rfq.assignee.id, rfq.assignee.name] as [string, string]] : [])]);
  const arrived = howArrivedText(rfq.howArrived ?? rfq.assignedHow);
  const c = rfq.cargo;
  const tp = rfq.transshipment;
  const pieces = piecesLines(c.pieces);
  const pref = transPref(tp.pref);
  const facts: Array<{ k: string; v: string | null }> = [
    { k: tr('Goods'), v: c.goods }, { k: tr('Weight'), v: c.weightKg != null ? `${c.weightKg} kg` : null }, { k: tr('Volume'), v: c.volumeCbm != null ? `${c.volumeCbm} cbm` : null },
    { k: tr('Incoterm'), v: c.incoterm }, { k: tr('Our customer is the'), v: c.customerRole ? (c.customerRole === 'buyer' ? tr('Buyer') : tr('Seller')) : null },
    { k: tr('Cargo ready'), v: c.readyDate?.slice(0, 10) ?? null }, { k: tr('Needed by'), v: c.neededBy?.slice(0, 10) ?? null },
  ];
  const prefText = pref === 'direct' ? tr('Direct only') : pref === 'via' ? tr('Via {hub}', { hub: tp.viaHub ?? '' }) : tr('Transshipment is acceptable');
  const dupe = rfq.possibleDuplicateOf;
  const category = rfq.status === 'won' ? 'success' : ['lost', 'cancelled', 'expired'].includes(rfq.status) ? 'rejected' : 'ongoing';
  return (
    <div className="page rfq-detail-page" data-testid="rfq-page">
      {/* opened from the inbox pane ("Details and timeline"): back goes to that RFQ in the inbox, where the person came from (owner, 13 Dec); from the RFQs page, back goes to its list */}
      <nav className="rfq-breadcrumb">{from === 'inbox' && inbox
        ? <Link href={paneHref(rfq.id)} className="task-link" data-testid="back-to-where-from"><Icon name="arrowLeft" size={16} /><T>Inbox</T></Link>
        : <Link href={`/rfqs?category=${category}`} className="task-link"><Icon name="arrowLeft" size={16} /><T>RFQs</T></Link>}</nav>
      <PageHead
        title={<Latin className="ref">{rfq.reference}</Latin>}
        lead={rfq.customer ? <Latin>{rfq.customer.name}</Latin> : <T>No customer yet</T>}
        action={<StatusPill tone={statusTone(rfq.statusTone)} large><TD>{rfq.statusLabel ?? rfq.status}</TD></StatusPill>}
      />
      <div className="badges" data-testid="badges">
        {rfq.unverifiedSender && <StatusPill tone="need" icon="shield"><T>Sender not verified</T></StatusPill>}
        {dupe && <StatusPill tone="need" icon="copy"><T>Possible duplicate</T></StatusPill>}
        {detail.imageRead && !detail.imageRead.confirmed && <StatusPill tone="need" icon="alert"><T>Image read: confirm</T></StatusPill>}
      </div>
      {dupe && (
        <div className="notice" data-testid="duplicate-note" role="status">
          <T vars={{ ref: dupe.reference }}>{'Possible duplicate of {ref}: same customer, route and shipment within 14 days. Freight partners are not asked until you decide.'}</T>{' '}
          {dupe.assigneeName
            ? <span data-testid="duplicate-assignee"><T vars={{ name: dupe.assigneeName }}>{'It is with {name}.'}</T></span>
            : <span data-testid="duplicate-assignee"><T>Nobody has it yet.</T></span>}
        </div>
      )}
      {rfq.heldReason && <div className="notice" data-testid="held-reason" role="status">{rfq.heldReason}</div>}
      {inbox && rfq.canEdit && (
        <Card as="section" className="section-card" aria-labelledby="next-h" data-testid="next-steps">
          <h2 id="next-h"><T>The work on this RFQ</T></h2>
          <p className="lead" style={{ margin: 0 }}><T>All the work on this RFQ happens in the inbox, step by step, beside its mail. This page shows its details and its history.</T></p>
          <div className="row-wrap"><Link href={paneHref(rfq.id)} className="button primary" data-testid="open-in-inbox"><T>Open in the inbox</T></Link></div>
        </Card>
      )}
      {inbox && !rfq.canEdit && rfq.canClaim && (
        <p className="row-wrap"><Link href={paneHref(rfq.id)} className="button" data-testid="open-in-inbox"><T>Open in the inbox</T></Link></p>
      )}

      <div className="grid-2">
        <div className="stack">
          <Lanes rfqId={rfq.id} canEdit={false} lanes={lanes} reviews={detail.reviews ?? []} quotationSent={detail.quotationSent === true} transshipment={prefText} />

          <Card as="section" className="section-card" aria-labelledby="facts-h">
            <h2 id="facts-h"><T>The facts</T></h2>
            <dl className="facts" data-testid="facts">
              {facts.filter((f) => f.v).map((f) => <div key={f.k}><dt>{f.k}</dt><dd dir="auto">{f.v}</dd></div>)}
              {pieces.length > 0 && <div><dt><T>Pieces</T></dt><dd dir="auto" style={{ whiteSpace: 'pre-line' }}>{pieces.join('\n')}</dd></div>}
            </dl>
            {facts.every((f) => !f.v) && pieces.length === 0 && <p className="muted" style={{ margin: 0 }}><T>Nothing is filled in yet.</T></p>}
            {(rfq.flags.length > 0 || c.dangerousGoods || c.reefer || c.outOfGauge) && (
              <div data-testid="flags">
                <div className="eyebrow"><T>Check before you send</T></div>
                <div className="chips">
                  {c.dangerousGoods && <span className="chip flag-chip"><Icon name="alert" size={16} /><T>Dangerous goods</T></span>}
                  {c.reefer && <span className="chip flag-chip"><Icon name="alert" size={16} /><T>Needs a reefer</T></span>}
                  {c.outOfGauge && <span className="chip flag-chip"><Icon name="alert" size={16} /><T>Out of gauge</T></span>}
                  {rfq.flags.map((f, i) => <span key={i} className="chip flag-chip" dir="auto"><Icon name="alert" size={16} />{f.text}</span>)}
                </div>
              </div>
            )}
          </Card>

          {rfq.assumptions.length > 0 && (
            <Card as="section" className="section-card" aria-labelledby="assume-h" data-testid="assumptions">
              <h2 id="assume-h"><T>What Spot took as read</T></h2>
              <p className="lead"><T>MARSA took these readings so nothing waits. The reply to the customer states them; they are corrected if the customer says otherwise.</T></p>
              <ul className="plain-list">{rfq.assumptions.map((a, i) => <li key={i} dir="auto">{a.text}</li>)}</ul>
            </Card>
          )}
          {rfq.openQuestions.length > 0 && (
            <Card as="section" className="section-card" aria-labelledby="q-h" data-testid="questions">
              <h2 id="q-h"><T>Still to ask the customer</T></h2>
              <ul className="plain-list">{rfq.openQuestions.map((q, i) => (
                <li key={i} dir="auto">{q.text}{q.options && q.options.length > 0 && <div className="chips" style={{ marginBlockStart: 6 }}>{q.options.map((o) => <span key={o} className="chip">{o}</span>)}</div>}</li>
              ))}</ul>
            </Card>
          )}
        </div>

        <div className="stack">
          <Card as="section" className="section-card" aria-labelledby="who-h">
            <h2 id="who-h"><T>Who has it</T></h2>
            <p style={{ margin: 0 }} data-testid="assignee"><span className="field-label"><T>Assigned to</T></span> {rfq.assignee ? <b dir="auto" data-testid="assignee-name">{rfq.assignee.name}</b> : <span className="muted" data-testid="assignee-name"><T>Nobody yet</T></span>}</p>
            {!rfq.assignee && rfq.assignedNote && <p className="notice" data-testid="assigned-note" style={{ margin: 0 }}>{rfq.assignedNote}</p>}
            <dl className="facts">
              {arrived && <div><dt><T>How it arrived</T></dt><dd data-testid="arrived">{arrived.plain ? arrived.text : <TD vars={arrived.vars}>{arrived.text}</TD>}</dd></div>}
              {rfq.requestedBy && <div><dt><T>Requested by</T></dt><dd dir="auto" data-testid="requested-by">{rfq.requestedBy.name ?? ''} {rfq.requestedBy.email && <Latin>{rfq.requestedBy.email}</Latin>}</dd></div>}
              {rfq.forwardedByEmail && <div><dt><T>Forwarded by</T></dt><dd><Latin>{rfq.forwardedByEmail}</Latin></dd></div>}
              {rfq.contact && <div><dt><T>Contact</T></dt><dd dir="auto">{rfq.contact.name} {rfq.contact.email && <Latin>{rfq.contact.email}</Latin>}</dd></div>}
            </dl>
          </Card>
        </div>
      </div>

      <RfqParties rfqId={rfq.id} parties={detail.parties ?? []} canEdit={false} />

      {/* the approval card: its decide buttons show only to the manager the request is addressed to (the server says so per request); asking and withdrawing are the coordinator's, in the pane */}
      {approvals && <ApprovalCard rfqId={rfq.id} state={approvals} canEdit={false} />}
      {quotation?.quotation && <Quotation rfqId={rfq.id} canEdit={false} data={quotation} />}

      <Card as="section" className="section-card" aria-labelledby="tl-h">
        <h2 id="tl-h"><T>Timeline</T></h2>
        {timeline.length === 0 ? <p className="muted" style={{ margin: 0 }}><T>Nothing recorded yet.</T></p> : (
          <ol className="timeline" data-testid="timeline">
            {timeline.map((t) => {
              const w = timelineWord(t.kind);
              return (
                <li key={t.id}>
                  <span className="muted small">{formatWhen(t.at, lang, me.settings.timezone)}</span>
                  <span>{w.plain ? w.text : <TD>{w.text}</TD>}</span>
                  {typeof t.data?.to === 'string' && names.get(t.data.to) && <span className="who-cell"><Icon name="arrow" size={14} /><span dir="auto">{names.get(t.data.to)}</span></span>}
                  {t.automatic ? <span className="chip"><T>Automatic</T></span> : t.actorName ? <span className="muted small" dir="auto">{t.actorName}</span> : null}
                </li>
              );
            })}
          </ol>
        )}
      </Card>
      <p>{inbox
        ? <Link href={paneHref(rfq.id)} className="task-link" data-testid="back-to-inbox"><T>Open in the inbox</T></Link>
        : <Link href="/approvals" className="task-link" data-testid="back-to-approvals"><T>Back to approvals</T></Link>}</p>
    </div>
  );
}
