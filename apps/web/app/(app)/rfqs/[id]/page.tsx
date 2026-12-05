import Link from 'next/link';
import { api, apiMaybe, getTr, lang as getLang, me as getMe } from '@/lib/api';
import { worksRfqs } from '@/lib/roles';
import { formatWhen, howArrivedText, piecesLines, statusTone, timelineWord, transPref } from '@/lib/rfq';
import type { Partner, RfqDetail, Sourcing as SourcingData, Team } from '@/lib/types';
import { Card, Icon, Latin, PageHead, StatusPill } from '@/components/ui';
import { T, TD } from '@/components/T';
import { AddressConfirm, AssigneeControls, CustomerPick, NameConfirm, Readiness } from '@/components/features/rfqs/RfqActions';
import { RfqEdit } from '@/components/features/rfqs/RfqEdit';
import { RfqParties } from '@/components/features/rfqs/RfqParties';
import { ImageRead } from '@/components/features/rfqs/ImageRead';
import { Lanes } from '@/components/features/rfqs/Lanes';
import { Drafts } from '@/components/features/rfqs/Drafts';
import { Sourcing } from '@/components/features/sourcing/Sourcing';
import { QuotationPanel } from '@/components/features/quotation/QuotationPanel';
import { ComparePanel } from '@/components/features/compare/ComparePanel';
import { CustomerAnswer } from '@/components/features/answers/CustomerAnswer';
import { SanctionsReview } from '@/components/features/sanctions/SanctionsReview';
import { ApprovalPanel } from '@/components/features/approvals/ApprovalPanel';
import { OutcomePanel } from '@/components/features/outcome/OutcomePanel';

/** One RFQ. The API answers 404 for one that does not exist or that this person may not see; api() turns that into the plain not-found page. */
export default async function RfqPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const detail = await api<RfqDetail>(`/rfqs/${encodeURIComponent(id)}`);
  const [me, team, tr, lang, sourcing, partnerList] = await Promise.all([getMe(), apiMaybe<Team>('/team'), getTr(), getLang(), apiMaybe<SourcingData>(`/rfqs/${encodeURIComponent(id)}/sourcing`), apiMaybe<{ items: Partner[] }>('/partners')]);
  const { rfq, lanes, messages, timeline, readiness } = detail;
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
  return (
    <div className="page" data-testid="rfq-page">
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
      {rfq.customerPickNeeded && <CustomerPick rfqId={rfq.id} need={rfq.customerPickNeeded} customer={rfq.customer} />}
      {rfq.customer && rfq.customer.nameConfirmed === false && <NameConfirm rfqId={rfq.id} name={rfq.customer.name} source={rfq.customer.nameSource} canEdit={rfq.canEdit} />}
      {rfq.customerAddress && <AddressConfirm rfqId={rfq.id} view={rfq.customerAddress} canEdit={rfq.canEdit} />}
      {detail.imageRead && <ImageRead rfqId={rfq.id} view={detail.imageRead} canEdit={rfq.canEdit} />}
      {readiness && !readiness.partnerRequests.ok && <Readiness rfqId={rfq.id} missing={readiness.partnerRequests.missing} canEdit={rfq.canEdit} />}

      <div className="grid-2">
        <div className="stack">
          <Lanes rfqId={rfq.id} canEdit={rfq.canEdit} lanes={lanes} reviews={detail.reviews ?? []} quotationSent={detail.quotationSent === true} transshipment={prefText} />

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
            <AssigneeControls rfqId={rfq.id} assignee={rfq.assignee} canClaim={rfq.canClaim} canPassOn={rfq.canPassOn} people={people} />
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

      <CustomerAnswer rfqId={rfq.id} canEdit={rfq.canEdit} />

      <RfqParties rfqId={rfq.id} parties={detail.parties ?? []} canEdit={rfq.canEdit} />

      {/* read again when the parties change, and when anything new is on the timeline (a send the check stopped screens the RFQ: the card shows the match it found, not the earlier "no match") */}
      <SanctionsReview key={`${(detail.parties ?? []).map((p) => `${p.role}:${p.name}:${p.country ?? ''}`).join('|')}#${timeline.length}`} rfqId={rfq.id} canDecide={worksRfqs(me.user) && me.user.sanctionsReviewer} />

      {sourcing && <Sourcing rfqId={rfq.id} canEdit={rfq.canEdit} data={sourcing} missing={readiness?.partnerRequests.ok === false ? readiness.partnerRequests.missing : []} partners={partnerList?.items ?? []} />}
      {sourcing && <ComparePanel rfqId={rfq.id} canEdit={rfq.canEdit} stage={sourcing.stage} />}
      <QuotationPanel rfqId={rfq.id} canEdit={rfq.canEdit} />
      <ApprovalPanel rfqId={rfq.id} canEdit={rfq.canEdit} />
      <OutcomePanel rfqId={rfq.id} />

      <RfqEdit detail={detail} />
      <Drafts rfqId={rfq.id} messages={messages.filter((m) => m.kind !== 'quotation')} customer={rfq.customer?.name ?? null} requestedBy={rfq.requestedBy?.name ?? rfq.requestedBy?.email ?? null} canEdit={rfq.canEdit} />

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
                  {t.kind === 'rfq.made_from_colleague_mailbox' && typeof t.data?.mailboxOwnerName === 'string' && <span className="small" data-testid="timeline-mailbox-owner"><T vars={{ name: t.data.mailboxOwnerName }}>{'Mailbox of {name}'}</T></span>}
                  {typeof t.data?.to === 'string' && names.get(t.data.to) && <span className="who-cell"><Icon name="arrow" size={14} /><span dir="auto">{names.get(t.data.to)}</span></span>}
                  {t.automatic ? <span className="chip"><T>Automatic</T></span> : t.actorName ? <span className="muted small" dir="auto">{t.actorName}</span> : null}
                </li>
              );
            })}
          </ol>
        )}
      </Card>
      <p><Link href="/rfqs" className="task-link"><T>Back to RFQs</T></Link></p>
    </div>
  );
}
