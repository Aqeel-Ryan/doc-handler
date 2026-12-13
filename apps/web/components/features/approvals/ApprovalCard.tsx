'use client';
import { useRouter } from '@/components/features/inbox/pane/refresh';
import { useState } from 'react';
import { apiFetch, errorText, json } from '@/lib/client';
import { formatWhen } from '@/lib/rfq';
import { ASK_NOTE_MAX, ASK_NOTE_MIN, CANCELLED_WORDS, DECLINE_MAX, DECLINE_MIN, KIND_WORDS, REASON_LINES, type ApprovalRequest, type ApprovalState } from '@/lib/approval';
import { Card, Icon, Latin, StatusPill } from '@/components/ui';
import { T, TD, useLang, useTr, useZone } from '@/components/T';

const money = (cur: string | undefined, n: number | undefined) => (n == null ? '' : `${cur ?? ''} ${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`.trim());

/**
 * Approval, on the RFQ page and nowhere else. The coordinator sees where the quotation stands (waiting, approved, declined with the reason) and may withdraw their own waiting request (the quotation stays a draft),
 * ask again after a decline WITH a note, or ask again after a change by making the new draft. The manager sees the request read only, with the figures and the coordinator's note, and the two buttons only on a
 * request that is theirs to decide: there is no cancel for a manager. The manager's earlier reason stays on the card and in the history. Nothing here sends: approving lets the coordinator press Send.
 */
export function ApprovalCard({ rfqId, state, canEdit }: { rfqId: string; state: ApprovalState; canEdit: boolean }) {
  const lang = useLang();
  const zone = useZone();
  const mine = state.requests.filter((r) => r.canDecide);
  const shownIds = new Set([...state.needs.map((n) => n.requestId), ...mine.map((r) => r.id)]);
  const history = state.requests.filter((r) => !shownIds.has(r.id));
  const declinedHere = state.requests.some((r) => r.status === 'declined' && r.subjectId === state.quotation?.id);
  const shown = state.needs.length > 0 || mine.length > 0 || history.length > 0;
  if (!shown) return null;
  return (
    <Card as="section" className="section-card" aria-labelledby="approval-h" data-testid="approval-card">
      <h2 id="approval-h"><T>Manager’s approval</T></h2>
      {state.needs.map((n) => {
        const req = state.requests.find((r) => r.id === n.requestId);
        const earlier = req?.snapshot.askedAgainOf ? state.requests.find((r) => r.id === req.snapshot.askedAgainOf) : undefined;
        return (
          <div key={n.kind} className="stack" data-testid="approval-need" data-kind={n.kind} data-status={n.status}>
            <p style={{ margin: 0 }}><b><TD>{KIND_WORDS[n.kind]!}</TD></b>: <span dir="auto"><TD vars={Object.fromEntries(Object.entries(n.params).map(([k, v]) => [k, String(v)]))}>{REASON_LINES[n.code] ?? n.text}</TD></span></p>
            {n.status === 'pending' && <p className="notice info" role="status" data-testid="approval-waiting"><Icon name="clock" size={16} /> <T vars={{ name: state.waitingFor ?? req?.managerName ?? '' }}>{'Waiting for approval by {name}.'}</T> <T>The quotation is ready; it cannot be sent until the manager decides.</T></p>}
            {req?.snapshot.askNote && <p className="small" style={{ margin: 0 }} data-testid="approval-ask-note"><T>Your note:</T> <span dir="auto">{req.snapshot.askNote}</span></p>}
            {earlier && <EarlierDecline req={earlier} />}
            {n.status === 'pending' && canEdit && req && <Withdraw rfqId={rfqId} requestId={req.id} />}
            {n.status === 'approved' && <p className="notice ok" role="status" data-testid="approval-approved"><Icon name="check" size={16} /> <T vars={{ name: req?.decidedByName ?? '', when: formatWhen(req?.decidedAt, lang, zone) }}>{'Approved by {name} on {when}.'}</T>{req?.reason && <> <T>Their note:</T> <span dir="auto">{req.reason}</span></>}</p>}
            {n.status === 'declined' && (
              <p className="notice" role="alert" data-testid="approval-declined"><Icon name="alert" size={16} /> <T vars={{ name: req?.decidedByName ?? '', when: formatWhen(req?.decidedAt, lang, zone) }}>{'Declined by {name} on {when}.'}</T> <T>Their reason:</T> <span dir="auto">{req?.reason}</span>{' '}
                <T>It cannot be sent as it is. Change the terms and make the quotation again, or ask the manager again with a note.</T></p>
            )}
            {n.status === 'declined' && canEdit && <AskAgain rfqId={rfqId} noteRequired />}
            {n.status === 'none' && canEdit && <AskAgain rfqId={rfqId} noteRequired={declinedHere} />}
          </div>
        );
      })}
      {mine.map((r) => <Decide key={r.id} rfqId={rfqId} req={r} earlier={r.snapshot.askedAgainOf ? state.requests.find((x) => x.id === r.snapshot.askedAgainOf) : undefined} />)}
      {state.needs.length > 0 && !canEdit && mine.length === 0 && <p className="muted small" style={{ margin: 0 }}><T>You read this RFQ; only the manager it is addressed to decides.</T></p>}
      {history.length > 0 && (
        <details data-testid="approval-history">
          <summary><T>Earlier requests</T></summary>
          <ul className="plain-list">
            {history.map((r) => (
              <li key={r.id} data-status={r.status}>
                <TD>{KIND_WORDS[r.kind]!}</TD>: {r.status === 'approved' ? <T>Approved</T> : r.status === 'declined' ? <T>Declined</T> : r.status === 'cancelled' ? <T>Cancelled</T> : <T>Waiting</T>}
                {' · '}<span className="muted small">{formatWhen(r.requestedAt, lang, zone)}</span>
                {r.status === 'cancelled' && r.cancelledWhy && <> · <span className="muted small"><TD>{CANCELLED_WORDS[r.cancelledWhy] ?? r.cancelledWhy}</TD></span></>}
                {r.status === 'declined' && r.reason && <> · <span className="small" dir="auto" data-testid="approval-history-reason">{r.reason}</span></>}
              </li>
            ))}
          </ul>
        </details>
      )}
    </Card>
  );
}

/** The coordinator asks on purpose. After a decline a note of 10 to 500 characters is needed (the server checks again). */
function AskAgain({ rfqId, noteRequired = false }: { rfqId: string; noteRequired?: boolean }) {
  const router = useRouter();
  const tr = useTr();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const long = note.trim().length;
  const noteOk = long >= ASK_NOTE_MIN && long <= ASK_NOTE_MAX;
  async function go() {
    setBusy(true); setMsg(null);
    const r = await apiFetch(`/rfqs/${encodeURIComponent(rfqId)}/approvals/ask`, json('POST', noteRequired ? { note: note.trim() } : {})).catch(() => null);
    setBusy(false);
    if (!r) return setMsg(tr('The service is not answering. Try again in a moment.'));
    if (!r.ok) return setMsg(await errorText(r));
    setNote('');
    router.refresh();
  }
  return (
    <div className="stack">
      {noteRequired && (
        <>
          <label className="field"><span><T>A note for the manager (10 to 500 characters)</T></span>
            <textarea className="input" name="askNote" dir="auto" rows={3} value={note} maxLength={ASK_NOTE_MAX + 100} onChange={(e) => setNote(e.target.value)} data-testid="approval-ask-text" /></label>
          <p className="muted small" style={{ margin: 0 }} data-testid="approval-ask-count"><T vars={{ n: long, max: ASK_NOTE_MAX }}>{'{n} of {max} characters'}</T></p>
        </>
      )}
      <div className="row-wrap">
        <button type="button" className="button" disabled={busy || (noteRequired && !noteOk)} data-testid="approval-ask" onClick={() => void go()}><Icon name="send" />{noteRequired ? <T>Ask again with this note</T> : <T>Ask the manager to approve</T>}</button>
        {msg && <span className="form-error" role="alert">{msg}</span>}
      </div>
    </div>
  );
}

/** The coordinator takes back their own waiting request. The quotation stays a draft they can edit; nothing is sent. The manager has no such button. */
function Withdraw({ rfqId, requestId }: { rfqId: string; requestId: string }) {
  const router = useRouter();
  const tr = useTr();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  async function go() {
    setBusy(true); setMsg(null);
    const r = await apiFetch(`/rfqs/${encodeURIComponent(rfqId)}/approvals/${encodeURIComponent(requestId)}/withdraw`, json('POST', {})).catch(() => null);
    setBusy(false);
    if (!r) return setMsg(tr('The service is not answering. Try again in a moment.'));
    if (!r.ok) { setMsg(await errorText(r)); router.refresh(); return; }
    router.refresh();
  }
  return (
    <div className="row-wrap">
      <button type="button" className="button" disabled={busy} data-testid="approval-withdraw" onClick={() => void go()}><T>Withdraw this request</T></button>
      <span className="muted small"><T>The quotation stays a draft you can edit; nothing is sent, and you can ask again later.</T></span>
      {msg && <span className="form-error" role="alert">{msg}</span>}
    </div>
  );
}

/** The manager's earlier decline, kept in view next to the new request. */
function EarlierDecline({ req }: { req: ApprovalRequest }) {
  const lang = useLang();
  const zone = useZone();
  return (
    <p className="small" style={{ margin: 0 }} data-testid="approval-earlier"><T vars={{ name: req.decidedByName ?? '', when: formatWhen(req.decidedAt, lang, zone) }}>{'Earlier, {name} declined this on {when}. Their reason:'}</T> <span dir="auto">{req.reason}</span></p>
  );
}

/** The manager's two buttons. A decline needs a reason of 10 to 500 characters; an approval may carry a note. Only the request's manager ever gets this (the server decides again). */
function Decide({ rfqId, req, earlier }: { rfqId: string; req: ApprovalRequest; earlier?: ApprovalRequest }) {
  const router = useRouter();
  const tr = useTr();
  const lang = useLang();
  const zone = useZone();
  const [text, setText] = useState('');
  const [declining, setDeclining] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const s = req.snapshot;
  const long = text.trim().length;
  const reasonOk = long >= DECLINE_MIN && long <= DECLINE_MAX;
  async function go(what: 'approve' | 'decline') {
    setBusy(true); setMsg(null);
    const r = await apiFetch(`/rfqs/${encodeURIComponent(rfqId)}/approvals/${encodeURIComponent(req.id)}/${what}`, json('POST', what === 'approve' ? { note: text.trim() || null } : { reason: text.trim() })).catch(() => null);
    setBusy(false);
    if (!r) return setMsg(tr('The service is not answering. Try again in a moment.'));
    if (!r.ok) { setMsg(await errorText(r)); router.refresh(); return; }
    router.refresh();
  }
  return (
    <div className="stack" data-testid="approval-decide" data-kind={req.kind}>
      <p style={{ margin: 0 }}><b><T>Your decision:</T> <TD>{KIND_WORDS[req.kind]!}</TD></b></p>
      <dl className="facts" data-testid="approval-figures">
        {s.cost != null && <div><dt><T>Cost</T></dt><dd><Latin>{money(s.currency, s.cost)}</Latin></dd></div>}
        {s.markupPct != null && <div><dt><T>Margin on cost</T></dt><dd><Latin>{s.markupPct}%</Latin></dd></div>}
        {s.sell != null && <div><dt><T>Selling price</T></dt><dd><Latin>{money(s.currency, s.sell)}</Latin></dd></div>}
        <div><dt><T>Payment terms</T></dt><dd>{s.paymentTerms ? (s.paymentTerms.kind === 'credit' ? <T vars={{ n: s.paymentTerms.days ?? 0 }}>{'Payment within {n|day}'}</T> : s.paymentTerms.kind === 'advance' ? <T>Payment in advance</T> : <T>Payment on delivery</T>) : <T>none stated</T>}</dd></div>
        {s.validUntil && <div><dt><T>Valid until</T></dt><dd><Latin>{s.validUntil}</Latin></dd></div>}
        <div><dt><T>Asked on</T></dt><dd>{formatWhen(req.requestedAt, lang, zone)}</dd></div>
      </dl>
      {s.askNote && <p style={{ margin: 0 }} data-testid="approval-ask-note"><T>The coordinator’s note:</T> <span dir="auto">{s.askNote}</span></p>}
      {earlier && <EarlierDecline req={earlier} />}
      {s.reasonCode && <p style={{ margin: 0 }} dir="auto"><TD vars={Object.fromEntries(Object.entries(s.reasonParams ?? {}).map(([k, v]) => [k, String(v)]))}>{REASON_LINES[s.reasonCode] ?? s.reasonCode}</TD></p>}
      <label className="field"><span>{declining ? <T>Why you decline (10 to 500 characters)</T> : <T>A note for the coordinator (optional)</T>}</span>
        <textarea className="input" name="approvalText" dir="auto" rows={3} value={text} maxLength={DECLINE_MAX + 100} onChange={(e) => setText(e.target.value)} data-testid="approval-text" /></label>
      {declining && <p className="muted small" style={{ margin: 0 }} data-testid="approval-count"><T vars={{ n: long, max: DECLINE_MAX }}>{'{n} of {max} characters'}</T></p>}
      <div className="row-wrap">
        {!declining && <button type="button" className="button primary" disabled={busy} data-testid="approval-approve" onClick={() => void go('approve')}><Icon name="check" /><T>Approve</T></button>}
        {!declining && <button type="button" className="button" disabled={busy} data-testid="approval-decline-start" onClick={() => setDeclining(true)}><T>Decline</T></button>}
        {declining && <button type="button" className="button primary" disabled={busy || !reasonOk} data-testid="approval-decline" onClick={() => void go('decline')}><T>Decline with this reason</T></button>}
        {declining && <button type="button" className="button" disabled={busy} onClick={() => setDeclining(false)}><T>Back</T></button>}
      </div>
      <p className="muted small" style={{ margin: 0 }}><T>Approving or declining changes nothing else: you cannot edit, send or change the price here.</T></p>
      {msg && <p className="form-error" role="alert" data-testid="approval-error">{msg}</p>}
    </div>
  );
}

export const PendingPill = () => <StatusPill tone="wait" icon="clock"><T>Waiting for approval</T></StatusPill>;
