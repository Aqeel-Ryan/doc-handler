'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch, errorText, json } from '@/lib/client';
import { formatWhen } from '@/lib/rfq';
import { money, OUTCOME_LABEL, reasonText, type OutcomeData } from '@/lib/outcome';
import { Card, Icon, Latin, StatusPill, type Tone } from '@/components/ui';
import { T, TD, useLang, useTr, useZone } from '@/components/T';

type Panel = null | 'won' | 'lost' | 'pause' | 'cancel' | 'reopen';
const TONE: Record<string, Tone> = { open: 'wait', paused: 'need', won: 'ok', lost: 'neutral', expired: 'neutral', cancelled: 'neutral' };

/** Step 4, "Outcome": how the RFQ ended. Every button asks first; nothing here sends mail. */
export function Outcome({ rfqId, data }: { rfqId: string; data: OutcomeData }) {
  const tr = useTr();
  const lang = useLang();
  const zone = useZone();
  const router = useRouter();
  const [panel, setPanel] = useState<Panel>(null);
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const open = data.status === 'open', paused = data.status === 'paused', closed = !open && !paused;
  const base = `/rfqs/${encodeURIComponent(rfqId)}`;
  const cur = data.current;
  async function go(path: string, body?: unknown) {
    setBusy(true); setErr(null);
    const r = await apiFetch(`${base}/${path}`, json('POST', body ?? {})).catch(() => null);
    setBusy(false);
    if (!r) return setErr(tr('The service is not answering. Try again in a moment.'));
    if (!r.ok) return setErr(await errorText(r));
    setPanel(null); setReason(''); setNote(''); router.refresh();
  }
  const pick = (p: Panel) => { setPanel(panel === p ? null : p); setErr(null); };
  const reasonOf = (code: string | null) => reasonText(data.reasons, code, lang);
  const lostDisabled = busy || !reason;
  return (
    <Card as="section" className="section-card" aria-labelledby="outcome-h" data-testid="outcome-card" data-status={data.status}>
      <h2 id="outcome-h"><span className="step-n">4</span> <T>Outcome</T></h2>
      <div className="row-wrap" data-testid="outcome-state">
        <StatusPill tone={TONE[data.status] ?? 'neutral'} large><TD>{OUTCOME_LABEL[data.status] ?? data.status}</TD></StatusPill>
        {closed && data.closedAt && <span className="muted small">{formatWhen(data.closedAt, lang, zone)}</span>}
        {paused && data.pausedAt && <span className="muted small">{formatWhen(data.pausedAt, lang, zone)}</span>}
      </div>
      {open && <p className="muted" style={{ margin: 0 }}><T>Still in play. Record how it ends when the customer answers.</T></p>}
      {paused && (
        <p className="notice" role="status" data-testid="outcome-paused">
          {data.pausedBySystem ? <T>The customer asked to cancel, so nothing more is sent. Confirm the cancellation, or resume it if they did not mean it.</T> : <T>Paused: nothing more is sent to partners or the customer.</T>}
          {data.pauseReason && !data.pausedBySystem && <> <span dir="auto">{data.pauseReason}</span></>}
        </p>
      )}
      {closed && cur && (
        <dl className="facts" data-testid="outcome-detail">
          {reasonOf(cur.reasonCode) && <div><dt><T>Reason</T></dt><dd data-testid="outcome-reason">{reasonOf(cur.reasonCode)}</dd></div>}
          {cur.reasonNote && <div><dt><T>Note</T></dt><dd dir="auto">{cur.reasonNote}</dd></div>}
          <div><dt><T>Recorded by</T></dt><dd>{cur.how === 'system' ? <T>Automatic</T> : (cur.recordedByName ?? '')}{cur.how === 'mail' && <> <span className="chip"><T>from the customer’s mail</T></span></>}</dd></div>
          {data.status === 'won' && data.quote && <div><dt><T>Selling price</T></dt><dd><Latin>{money(data.quote.sell, data.quote.currency)}</Latin></dd></div>}
        </dl>
      )}
      {closed && data.status === 'expired' && <p className="muted" style={{ margin: 0 }}><T>The quotation ran out with no answer.</T></p>}
      {data.handoverAvailable && (
        <div className="row-wrap" data-testid="handover-links">
          <a className="button" href={`/api/proxy${base}/handover.pdf`} target="_blank" rel="noreferrer" data-testid="handover-pdf"><Icon name="file" /><T>Hand-over sheet (PDF)</T></a>
          <a className="button" href={`/api/proxy${base}/handover.csv`} data-testid="handover-csv"><Icon name="file" /><T>Hand-over sheet (CSV)</T></a>
          <span className="muted small"><T>For your team only: it shows the cost and the partners’ rates.</T></span>
        </div>
      )}
      {!open && data.partnersStillHolding.length > 0 && (
        <p className="notice" role="status" data-testid="tell-partners"><T vars={{ names: data.partnersStillHolding.map((p) => p.name).join(', ') }}>{'Tell these partners: {names}. They were asked for a rate and cannot be called back automatically.'}</T></p>
      )}

      {data.canEdit ? (
        <>
          <div className="row-wrap" data-testid="outcome-actions">
            {open && <button type="button" className="button primary" data-testid="outcome-won" onClick={() => pick('won')}><Icon name="check" /><T>Customer accepted</T></button>}
            {open && <button type="button" className="button" data-testid="outcome-lost" onClick={() => pick('lost')}><T>Lost</T></button>}
            {open && <button type="button" className="button" data-testid="outcome-pause" onClick={() => pick('pause')}><Icon name="clock" /><T>Pause</T></button>}
            {paused && <button type="button" className="button primary" data-testid="outcome-resume" disabled={busy} onClick={() => void go('resume')}><T>Resume</T></button>}
            {(open || paused) && <button type="button" className="button" data-testid="outcome-cancel" onClick={() => pick('cancel')}><T>Cancel</T></button>}
            {closed && <button type="button" className="button" data-testid="outcome-reopen" onClick={() => pick('reopen')}><T>Reopen</T></button>}
          </div>
          {panel === 'won' && (
            <div className="stack" data-testid="confirm-won">
              <p style={{ margin: 0 }}><T>Record that the customer accepted the quotation? The RFQ is closed as won.</T></p>
              <div className="row-wrap"><button type="button" className="button primary" disabled={busy} data-testid="outcome-confirm" onClick={() => void go('outcome', { outcome: 'won' })}><T>Yes, record it</T></button></div>
            </div>
          )}
          {panel === 'lost' && (
            <div className="stack" data-testid="confirm-lost">
              <label className="field"><span><T>Why was it lost?</T></span>
                <select className="input" data-testid="lost-reason" value={reason} onChange={(e) => setReason(e.target.value)}>
                  <option value="">{tr('Choose a reason')}</option>
                  {data.reasons.map((r) => <option key={r.code} value={r.code}>{r[lang]}</option>)}
                </select>
              </label>
              <label className="field"><span><T>Note (optional)</T></span><input className="input" data-testid="lost-note" maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} /></label>
              <p className="muted small" style={{ margin: 0 }}><T>Unsent drafts to partners and the customer are withdrawn.</T></p>
              <div className="row-wrap"><button type="button" className="button primary" disabled={lostDisabled} data-testid="outcome-confirm" onClick={() => void go('outcome', { outcome: 'lost', reason_code: reason, reason_note: note || null })}><T>Record as lost</T></button></div>
            </div>
          )}
          {panel === 'pause' && (
            <div className="stack" data-testid="confirm-pause">
              <label className="field"><span><T>Why pause? (optional)</T></span><input className="input" maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} /></label>
              <p className="muted small" style={{ margin: 0 }}><T>Unsent drafts are withdrawn and nothing more is chased until you resume.</T></p>
              <div className="row-wrap"><button type="button" className="button primary" disabled={busy} data-testid="outcome-confirm" onClick={() => void go('pause', { reason: note || null })}><T>Pause it</T></button></div>
            </div>
          )}
          {panel === 'cancel' && (
            <div className="stack" data-testid="confirm-cancel">
              <p style={{ margin: 0 }}><T>Cancel this RFQ? Unsent drafts are withdrawn.</T></p>
              <label className="field"><span><T>Reason (optional)</T></span>
                <select className="input" value={reason} onChange={(e) => setReason(e.target.value)}>
                  <option value="">{tr('No reason')}</option>
                  {data.reasons.map((r) => <option key={r.code} value={r.code}>{r[lang]}</option>)}
                </select>
              </label>
              <div className="row-wrap"><button type="button" className="button danger" disabled={busy} data-testid="outcome-confirm" onClick={() => void go('outcome', { outcome: 'cancelled', reason_code: reason || null })}><T>Yes, cancel it</T></button></div>
            </div>
          )}
          {panel === 'reopen' && (
            <div className="stack" data-testid="confirm-reopen">
              <p style={{ margin: 0 }}>{data.status === 'won' ? <T>This RFQ was won. Reopen it only if that was a mistake or the customer changed their mind. If a hand-over sheet was already used, tell the team.</T> : <T>Reopen this RFQ? What was closed stays in its history.</T>}</p>
              <label className="field"><span><T>Note (optional)</T></span><input className="input" maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} /></label>
              <div className="row-wrap"><button type="button" className="button primary" disabled={busy} data-testid="outcome-confirm" onClick={() => void go('reopen', { note: note || null })}><T>Yes, reopen it</T></button></div>
            </div>
          )}
          {err && <p className="form-error" role="alert" data-testid="outcome-error">{err}</p>}
        </>
      ) : <p className="muted" style={{ margin: 0 }}><T>This RFQ is not yours, so you can read it but not change how it ends.</T></p>}
      {data.history.some((h) => h.reopenedAt) && (
        <details data-testid="outcome-history"><summary><T>Earlier outcomes</T></summary>
          <ul className="plain-list">{data.history.filter((h) => h.reopenedAt).map((h) => <li key={h.id}><TD>{OUTCOME_LABEL[h.outcome] ?? h.outcome}</TD> <span className="muted small">{formatWhen(h.recordedAt, lang, zone)}</span> {reasonOf(h.reasonCode)}</li>)}</ul>
        </details>
      )}
    </Card>
  );
}
