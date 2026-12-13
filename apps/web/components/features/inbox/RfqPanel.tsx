'use client';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { apiFetch, errorText, json } from '@/lib/client';
import { CANNOT_MAKE_WORDS, POSSIBLE_WORDS, type InboxPanel, type MadeRfq } from '@/lib/inbox';
import { NARROW, paneHref, widen, type StepKey, type Work } from '@/lib/pane';
import { Icon } from '@/components/ui';
import { useNotice } from '@/components/ui/Notice';
import { T, TD, useTr } from '@/components/T';
import { StepPane, type PanelWithWork } from './pane/StepPane';
import './pane/pane.css';

/**
 * The right-hand pane. For the mail of ONE RFQ it is the STEP PANE (decision 60): all RFQ work, one step at a time, on the mail screen (pane/StepPane.tsx). For a Possible RFQ and an unlinked partner reply it is the
 * short "What Aqeel found" answer (decisions 30 and 41). Ordinary mail never gets here (the list's marks say so before anything is asked). The panel is asked ONCE per selection with look=1 (that is what sets
 * "last looked", so it is the person's own choosing: never a hover, never a refresh); a read again after an act in the pane is look=0. Nothing here marks a mail read or changes a tag (decisions 31 and 61).
 *
 * Widening: for comparing prices and for reading a draft or a document the pane widens over the reading area (the mail list stays visible); its button or Esc makes it narrow again. It never navigates.
 */
export function RfqPanel({ target, onGone, onNotForUs, step, onOpenRfq, onWork, listWork }: {
  target: { mailboxId: string; messageId: string } | { rfqId: string };
  /** The panel answered "nothing here" (ordinary mail, or an RFQ this person may not see): the screen drops the column. */
  onGone: () => void;
  onNotForUs: (mailboxId: string, messageId: string, undo: () => Promise<void>) => void;
  /** Optional: a step asked for by a deep link (`/inbox?rfq=<id>&step=<step>`). Without it the pane opens on the RFQ's next step. */
  step?: StepKey | null;
  /** Optional: open an RFQ's pane on the same screen (an RFQ made from a Possible mail, a partner reply linked to an RFQ). Without it the pane goes to `/inbox?rfq=<id>&step=…` (the same screen). */
  onOpenRfq?: (rfqId: string, step?: StepKey) => void;
  /** Optional: the server's work for this RFQ, each time the pane reads it (after an act): the list can show the row's new tag at once. */
  onWork?: (rfqId: string, work: Work) => void;
  /** Optional: the list's latest word on this RFQ's work (the same server source, asked again on new mail, the 60 s check and the window's focus). When it differs from what the pane holds, the pane reads the
   * RFQ again (look=0) and follows the work: a partner's reply that came in moves the pane on to "Compare prices" without a click. Reads only: nothing is marked read. */
  listWork?: Work;
}) {
  const tr = useTr();
  const router = useRouter();
  const [panel, setPanel] = useState<InboxPanel | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [w, dispatch] = useReducer(widen, NARROW);
  const seq = useRef(0);
  const key = 'rfqId' in target ? `r:${target.rfqId}` : `m:${target.mailboxId}:${target.messageId}`;
  const read = useCallback(async (q: Record<string, string>, first: boolean) => {
    const mine = ++seq.current;
    if (first) { setPanel(null); setErr(null); }
    const r = await apiFetch(`/inbox/panel?${new URLSearchParams(q)}`).catch(() => null);
    if (mine !== seq.current) return;
    if (!r) return setErr(tr('The service is not answering. Try again in a moment.'));
    if (r.status === 204 || r.status === 404) return onGone();
    if (!r.ok) return setErr(await errorText(r));
    const p = (await r.json()) as InboxPanel;
    if (mine !== seq.current) return;
    setPanel(p); setErr(null);
    if (p.kind === 'rfq' && (p as PanelWithWork).work) onWork?.(p.rfqId, (p as PanelWithWork).work!);
  }, []);
  useEffect(() => {
    void read('rfqId' in target ? { rfqId: target.rfqId, look: '1' } : { mailbox: target.mailboxId, message: target.messageId, look: '1' }, true);
  }, [key]);
  const rfqId = panel?.kind === 'rfq' ? panel.rfqId : null;
  const reloadPanel = useCallback(() => { if (rfqId) void read({ rfqId, look: '0' }, false); }, [rfqId, read]);
  const held = panel?.kind === 'rfq' ? (panel as PanelWithWork).work : undefined;
  const workKey = (x: Work | undefined) => (x ? `${x.step}|${x.tag.code}|${JSON.stringify(x.tag.params ?? {})}` : '');
  const listKey = workKey(listWork);
  useEffect(() => { if (listKey && held && listKey !== workKey(held)) reloadPanel(); }, [listKey]);
  const open = (id: string, s?: StepKey) => (onOpenRfq ? onOpenRfq(id, s) : router.push(paneHref(id, s)));

  const isRfq = panel?.kind === 'rfq';
  const wide = isRfq && w.wide;
  // Esc makes a wide pane narrow again; it is taken before the mail screen's own keys, and left alone while a dialog or a menu is open (Esc is theirs then)
  useEffect(() => {
    if (!wide) return;
    const h = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"]')) return;
      e.stopPropagation(); e.preventDefault();
      dispatch({ type: 'escape' });
    };
    window.addEventListener('keydown', h, true);
    return () => window.removeEventListener('keydown', h, true);
  }, [wide]);
  // reading a draft: the pane widens when the person goes into a draft's text
  const onFocus = (e: React.FocusEvent) => { if (isRfq && (e.target as HTMLElement).tagName === 'TEXTAREA') dispatch({ type: 'read' }); };

  return (
    <aside className="inbox-panel" aria-labelledby="panel-h" data-testid="rfq-panel" data-kind={panel?.kind} data-wide={wide ? '' : undefined} onFocus={onFocus}>
      {!isRfq && <h2 id="panel-h" className="panel-h"><Icon name="sparkles" /><T>What Aqeel found</T></h2>}
      {err && <p className="form-error" role="alert">{err}</p>}
      {!err && !panel && <p className="muted small" role="status" aria-busy="true"><T>Reading what is known about this…</T></p>}
      {panel?.kind === 'rfq' && <StepPane key={panel.rfqId} p={panel as PanelWithWork} wish={step} widening={w} onWiden={dispatch} onReloadPanel={reloadPanel} onGone={onGone} />}
      {panel?.kind === 'partner_reply' && 'messageId' in target && <PartnerReplyBody p={panel} mailboxId={target.mailboxId} messageId={target.messageId} onNotForUs={onNotForUs} onLinked={(id) => open(id)} />}
      {panel?.kind === 'possible' && 'messageId' in target && <PossibleBody p={panel} mailboxId={target.mailboxId} messageId={target.messageId} onNotForUs={onNotForUs} onMade={(id) => open(id, 'check_request')} />}
    </aside>
  );
}

function PossibleBody({ p, mailboxId, messageId, onNotForUs, onMade }: { p: Extract<InboxPanel, { kind: 'possible' }>; mailboxId: string; messageId: string; onNotForUs: (mailboxId: string, messageId: string, undo: () => Promise<void>) => void; onMade: (rfqId: string) => void }) {
  const tr = useTr();
  const [busy, setBusy] = useState<'make' | 'no' | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [readNote, setReadNote] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  const { ask, popup } = useNotice();
  const base = `/inbox/${mailboxId}/messages/${encodeURIComponent(messageId)}`;
  // A Possible RFQ Spot has not read yet is read when it is opened (owner, 13 Dec): an RFQ only if the reading is sure, otherwise it stays Possible and says so.
  const tried = useRef<string | null>(null);
  useEffect(() => {
    if (p.reason !== 'live_sign' || !p.canMakeRfq || tried.current === messageId) return;
    tried.current = messageId;
    void (async () => {
      if (!(await ask('ai-read-text'))) return;
      setReading(true);
      const r = await apiFetch(`${base}/read-now`, json('POST')).catch(() => null);
      setReading(false);
      if (!r || !r.ok) return;
      const a = (await r.json()) as { outcome: string; id?: string };
      if (a.outcome === 'rfq' && a.id) return onMade(a.id);
      setReadNote(a.outcome === 'not_request' ? tr('Spot read it: it does not look like a request.') : a.outcome === 'unsure' ? tr('Spot read it and is not sure it is a request, so you decide.') : null);
    })();
  }, [messageId]);  
  async function make() {
    setBusy('make'); setErr(null);
    const r = await apiFetch(`${base}/make-rfq`, json('POST')).catch(() => null);
    if (!r || !r.ok) { setBusy(null); return setErr(r ? await errorText(r) : tr('The service is not answering. Try again in a moment.')); }
    const made = (await r.json()) as MadeRfq;
    setBusy(null);
    onMade(made.id);   // its pane opens here, on "Check the request": the same screen
  }
  async function no() {
    setBusy('no'); setErr(null);
    const r = await apiFetch(`${base}/not-for-us`, json('POST')).catch(() => null);
    setBusy(null);
    if (!r || !r.ok) return setErr(r ? await errorText(r) : tr('The service is not answering. Try again in a moment.'));
    onNotForUs(mailboxId, messageId, async () => { await apiFetch(`${base}/not-for-us/undo`, json('POST')).catch(() => null); });
  }
  return (
    <div className="panel-body" data-testid="panel-possible">
      <p className="panel-why" data-testid="possible-reason"><TD>{POSSIBLE_WORDS[p.reason]}</TD></p>
      {reading && <p className="small muted" role="status" data-testid="reading-now"><T>Spot is reading this mail…</T></p>}
      {readNote && <p className="small muted" role="status" data-testid="read-now-note">{readNote}</p>}
      {p.probablyNot && <p className="small muted"><T>It reads more like a bill, an offer or a note from someone we know than a request.</T></p>}
      {err && <p className="form-error" role="alert">{err}</p>}
      {!p.canMakeRfq ? <p className="small muted" data-testid="cannot-make" data-reason={p.reasonKey}><TD>{CANNOT_MAKE_WORDS[p.reasonKey ?? 'bad_id']}</TD></p> : (
      <div className="panel-actions">
        <button type="button" className="button primary" disabled={busy !== null} onClick={() => void make()} data-testid="make-rfq"><T>Make an RFQ from it</T></button>
        <button type="button" className="button" disabled={busy !== null} onClick={() => void no()} data-testid="not-for-us"><T>Not for us</T></button>
      </div>)}
      {popup}
    </div>
  );
}

/** "Partner reply, not linked" (decision 41): the reason, a list of the person's own RFQs (those with a request to this partner first) and "Link this mail to an RFQ"; "Not for us" for a wrong guess. */
function PartnerReplyBody({ p, mailboxId, messageId, onNotForUs, onLinked }: { p: Extract<InboxPanel, { kind: 'partner_reply' }>; mailboxId: string; messageId: string; onNotForUs: (mailboxId: string, messageId: string, undo: () => Promise<void>) => void; onLinked: (rfqId: string) => void }) {
  const tr = useTr();
  const [pick, setPick] = useState(p.rfqs[0]?.id ?? '');
  const [busy, setBusy] = useState<'link' | 'no' | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const base = `/inbox/${mailboxId}/messages/${encodeURIComponent(messageId)}`;
  async function link() {
    if (!pick) return;
    setBusy('link'); setErr(null);
    const r = await apiFetch(`${base}/link-rfq`, json('POST', { rfqId: pick })).catch(() => null);
    if (!r || !r.ok) { setBusy(null); return setErr(r ? await errorText(r) : tr('The service is not answering. Try again in a moment.')); }
    setBusy(null);
    onLinked(pick);   // that RFQ's pane opens here: the same screen
  }
  async function no() {
    setBusy('no'); setErr(null);
    const r = await apiFetch(`${base}/not-for-us`, json('POST')).catch(() => null);
    setBusy(null);
    if (!r || !r.ok) return setErr(r ? await errorText(r) : tr('The service is not answering. Try again in a moment.'));
    onNotForUs(mailboxId, messageId, async () => { await apiFetch(`${base}/not-for-us/undo`, json('POST')).catch(() => null); });
  }
  return (
    <div className="panel-body" data-testid="panel-partner-reply">
      <p className="panel-why" data-testid="partner-reply-reason"><T>This looks like an answer from a freight partner, but no RFQ holds it yet.</T></p>
      {err && <p className="form-error" role="alert">{err}</p>}
      {!p.canLink || !p.rfqs.length ? <p className="small muted" data-testid="cannot-link"><T>You have no open RFQ to link it to.</T></p> : (
        <label className="field"><span><T>Link it to</T></span>
          <select className="input" name="linkRfq" value={pick} onChange={(e) => setPick(e.target.value)} data-testid="link-rfq-pick">
            {p.rfqs.map((x) => <option key={x.id} value={x.id}>{x.reference}{x.customer ? ` · ${x.customer}` : ''}{x.asked ? ` · ${tr('asked this partner')}` : ''}</option>)}
          </select></label>
      )}
      <div className="panel-actions">
        {p.canLink && p.rfqs.length > 0 && <button type="button" className="button primary" disabled={busy !== null || !pick} onClick={() => void link()} data-testid="link-rfq"><T>Link this mail to an RFQ</T></button>}
        <button type="button" className="button" disabled={busy !== null} onClick={() => void no()} data-testid="not-for-us"><T>Not for us</T></button>
      </div>
    </div>
  );
}
