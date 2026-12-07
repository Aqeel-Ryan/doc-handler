'use client';
import { useRouter } from '@/components/features/inbox/pane/refresh';
import { useState } from 'react';
import { apiFetch, errorText, json } from '@/lib/client';
import type { AutoConfirmation } from '@/lib/types';
import type { CoverageAuto } from '@/lib/compare';
import { Icon } from '@/components/ui';
import { T, useTr } from '@/components/T';

/**
 * ASKED ONCE (decisions 43 and 44): an answer that was NOT a new click is shown as answered, tagged with how it was answered, with an Undo that asks again. The server decides what is carried; this only shows it.
 * Tags: "Confirmed by you earlier on this RFQ" (carried), "Matches the customer's request" (two independent mails agree), "Answered by the customer" with their sentence, "Copied from RFQ-n".
 */
export function AutoTag({ basis, by, from }: { basis: 'carried' | 'matched' | 'customer_answer' | 'copied'; by?: string | null; from?: string | null }) {
  return basis === 'carried' ? <T>Confirmed by you earlier on this RFQ</T>
    : basis === 'matched' ? <T>Matches the customer's request</T>
      : basis === 'customer_answer' ? <T>Answered by the customer</T>
        : <T vars={{ ref: from ?? '' }}>{'Copied from {ref}'}</T>;
  void by;
}

async function undo(rfqId: string, field: 'coverage' | 'second_lane' | 'place', target: string, tr: (s: string) => string): Promise<string | null> {
  const r = await apiFetch(`/rfqs/${encodeURIComponent(rfqId)}/confirmations/undo`, json('POST', { field, target })).catch(() => null);
  if (!r) return tr('The service is not answering. Try again in a moment.');
  return r.ok ? null : errorText(r);
}

/** The Undo button: asks the question again (the answer is removed and the same words never answer it again). */
export function UndoButton({ rfqId, field, target }: { rfqId: string; field: 'coverage' | 'second_lane' | 'place'; target: string }) {
  const tr = useTr();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  return (
    <>
      <button type="button" className="button small" data-testid="auto-undo" disabled={busy} onClick={async () => { setBusy(true); setErr(null); const e = await undo(rfqId, field, target, tr); setBusy(false); if (e) setErr(e); else router.refresh(); }}><Icon name="undo" size={16} /><T>Undo</T></button>
      {err && <span className="form-error" role="alert">{err}</span>}
    </>
  );
}

/** The coverage questions of the chosen option that needed no person. */
export function CoverageAutoList({ rfqId, items, canEdit }: { rfqId: string; items: CoverageAuto[]; canEdit: boolean }) {
  if (!items.length) return null;
  return (
    <div className="stack" style={{ gap: 6 }} data-testid="coverage-auto">
      {items.map((a) => (
        <p key={a.quoteId} className="status-line ok" style={{ margin: 0, flexWrap: 'wrap' }} data-testid="auto-answer" data-basis={a.basis} data-field="coverage" role="status">
          <Icon name="check" size={18} />
          <span dir="auto"><T vars={{ destination: a.destination }}>{'This rate covers delivery to {destination}: answered'}</T> · <b data-testid="auto-tag"><AutoTag basis={a.basis} /></b>{a.basis === 'carried' && a.by ? <> (<span>{a.by}</span>)</> : null}</span>
          {a.sentence && <q className="small muted" dir="auto">{a.sentence}</q>}
          {canEdit && <UndoButton rfqId={rfqId} field="coverage" target={a.quoteId} />}
        </p>
      ))}
    </div>
  );
}

/** What the customer answered or an earlier RFQ supplied, on "Check the request": one line each, tagged, with the customer's sentence. (A place the customer answered is not asked again.) */
export function ConfirmationTags({ rfqId, items, canEdit }: { rfqId: string; items: AutoConfirmation[]; canEdit: boolean }) {
  const shown = items.filter((c) => c.basis === 'customer_answer' || c.basis === 'copied');
  if (!shown.length) return null;
  return (
    <div className="stack" style={{ gap: 6 }} data-testid="confirmation-tags">
      {shown.map((c) => (
        <p key={c.id} className="status-line ok" style={{ margin: 0, flexWrap: 'wrap' }} data-testid="auto-answer" data-basis={c.basis} data-field={c.field} data-target={c.targetKey} role="status">
          <Icon name="check" size={18} />
          <span dir="auto">{c.targetKey === 'origin' ? <T>Origin</T> : c.targetKey === 'destination' ? <T>Destination</T> : <T>Place</T>} · <b data-testid="auto-tag"><AutoTag basis={c.basis} from={c.sourceReference ?? ''} /></b></span>
          {c.basis === 'customer_answer' && c.evidence && <q className="small" dir="auto" data-testid="auto-sentence">{c.evidence}</q>}
          {canEdit && <UndoButton rfqId={rfqId} field="place" target={c.targetKey} />}
        </p>
      ))}
    </div>
  );
}

/** "Same as RFQ-n": ONE press copies the confirmed places, cargo, equipment and Incoterm of an earlier RFQ of this customer that this person holds or held. Never a price, a partner or the customer's name or address. */
export function SameAs({ rfqId, sources }: { rfqId: string; sources: Array<{ id: string; reference: string; origin: string | null; destination: string | null; mode: string | null }> }) {
  const tr = useTr();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [from, setFrom] = useState('');
  if (!sources.length) return null;
  async function copy() {
    if (!from) return;
    setBusy(true); setMsg(null);
    const r = await apiFetch(`/rfqs/${encodeURIComponent(rfqId)}/copy-from`, json('POST', { fromRfqId: from })).catch(() => null);
    setBusy(false);
    if (!r) return setMsg({ ok: false, text: tr('The service is not answering. Try again in a moment.') });
    if (!r.ok) return setMsg({ ok: false, text: await errorText(r) });
    const done = (await r.json().catch(() => null)) as { skipped?: string[] } | null;
    setMsg({ ok: true, text: tr('Copied. Check the details below, then go on.') + (done?.skipped?.length ? ` ${tr('Not copied, because this request already has them:')} ${done.skipped.join(', ')}.` : '') }); setFrom(''); router.refresh();
  }
  return (
    <div className="stack" style={{ gap: 6 }} data-testid="same-as">
      <label className="field" style={{ maxInlineSize: 420 }}>
        <span><T>Same as an earlier RFQ of this customer</T></span>
        <select className="input" name="sameAs" data-testid="same-as-select" disabled={busy} value={from} onChange={(e) => setFrom(e.target.value)}>
          <option value="">{tr('Choose an earlier RFQ…')}</option>
          {sources.map((s) => <option key={s.id} value={s.id}>{`${s.reference}: ${s.origin ?? '?'} → ${s.destination ?? '?'}${s.mode ? ` (${s.mode})` : ''}`}</option>)}
        </select>
      </label>
      <div><button type="button" className="button" data-testid="same-as-copy" disabled={busy || !from} onClick={() => void copy()}><Icon name="plus" size={16} /><T>Copy</T></button></div>
      <p className="muted small" style={{ margin: 0 }}><T>Copies the places, cargo, equipment and Incoterm, only where this request has nothing yet. Never a price, a partner or the customer's name or address.</T></p>
      {msg && <p className={`status-line ${msg.ok ? 'ok' : 'bad'}`} style={{ margin: 0 }} role={msg.ok ? 'status' : 'alert'} data-testid="same-as-msg"><Icon name={msg.ok ? 'check' : 'alert'} size={18} />{msg.text}</p>}
    </div>
  );
}
