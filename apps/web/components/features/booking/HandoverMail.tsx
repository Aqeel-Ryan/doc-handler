'use client';
import { useRouter } from '@/components/features/inbox/pane/refresh';
import { useState } from 'react';
import { apiFetch, errorText, json } from '@/lib/client';
import { formatWhen } from '@/lib/rfq';
import type { HandoverMailRow } from '@/lib/booking';
import { Icon } from '@/components/ui';
import { T, useLang, useTr, useZone } from '@/components/T';
import { DraftToSend } from './DraftToSend';

type Kind = 'operations' | 'accounts';
const KINDS: Array<{ kind: Kind; short: 'ops' | 'acc' }> = [{ kind: 'operations', short: 'ops' }, { kind: 'accounts', short: 'acc' }];

/**
 * The two hand-over documents (round 2.3) and, beside each download, "Prepare mail" (decision 66). Preparing makes a DRAFT to ONE address inside the company with the document attached; the server refuses any
 * other address (and again at Send). You read the draft here and press Send, the same Send as every mail. Self-contained (props only) so it can move into the right pane of the mail screen.
 */
export function HandoverMail({ rfqId, canEdit, mails }: { rfqId: string; canEdit: boolean; mails: HandoverMailRow[] }) {
  const doc = (k: Kind, f: 'pdf' | 'csv') => `/api/proxy/rfqs/${encodeURIComponent(rfqId)}/handover/${k}.${f}`;
  return (
    <div className="stack" style={{ gap: 6 }} data-testid="handover-links">
      <p style={{ margin: 0 }}><b><T>Hand-over documents</T></b></p>
      {KINDS.map(({ kind, short }) => (
        <div key={kind} className="stack" style={{ gap: 6 }} data-testid={`handover-${short}`}>
          <div className="row-wrap">
            <a className="button" href={doc(kind, 'pdf')} target="_blank" rel="noreferrer" data-testid={`handover-${short}-pdf`}><Icon name="file" />{kind === 'operations' ? <T>For operations (PDF)</T> : <T>For accounts (PDF)</T>}</a>
            <a className="button" href={doc(kind, 'csv')} data-testid={`handover-${short}-csv`}><Icon name="file" />{kind === 'operations' ? <T>For operations (CSV)</T> : <T>For accounts (CSV)</T>}</a>
          </div>
          <MailRow rfqId={rfqId} kind={kind} short={short} canEdit={canEdit} mail={mails.find((m) => m.kind === kind) ?? null} />
        </div>
      ))}
      <p className="muted small" style={{ margin: 0 }}><T>For your team only. Operations has no prices. Accounts has the selling price, the partners’ rates and the cost, and no margin. Each lists the partners whose booking confirmation was sent.</T></p>
    </div>
  );
}

function MailRow({ rfqId, kind, short, canEdit, mail }: { rfqId: string; kind: Kind; short: string; canEdit: boolean; mail: HandoverMailRow | null }) {
  const tr = useTr();
  const lang = useLang();
  const zone = useZone();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [to, setTo] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  async function make() {
    setBusy(true); setErr(null);
    const r = await apiFetch(`/rfqs/${encodeURIComponent(rfqId)}/handover/${kind}/mail`, json('POST', { to: to.trim() })).catch(() => null);
    setBusy(false);
    if (!r) return setErr(tr('The service is not answering. Try again in a moment.'));
    if (!r.ok) return setErr(await errorText(r));
    setOpen(false); setTo(''); router.refresh();
  }
  const draft = mail?.status === 'draft' || mail?.status === 'failed' || mail?.status === 'sending' ? mail : null;
  return (
    <div className="stack" style={{ gap: 6 }}>
      {mail?.status === 'sent' && (
        <p className="muted small" style={{ margin: 0 }} data-testid={`handover-${short}-sent`}><Icon name="check" size={14} /> <T>Sent to</T> <span dir="ltr">{mail.to.join(', ')}</span>{mail.sentAt ? ` · ${formatWhen(mail.sentAt, lang, zone)}` : ''}</p>
      )}
      {draft && <DraftToSend rfqId={rfqId} messageId={draft.messageId} canEdit={canEdit} testId={`handover-${short}-mail`} />}
      {canEdit && !draft && !open && (
        <div><button type="button" className="button" onClick={() => setOpen(true)} data-testid={`handover-${short}-prepare`}><Icon name="mail" size={16} /><T>Prepare mail</T></button></div>
      )}
      {canEdit && open && (
        <div className="stack" style={{ gap: 6 }} data-testid={`handover-${short}-form`}>
          <label className="field" style={{ maxInlineSize: 360 }}><span><T>Send to (an address inside the company)</T></span>
            <input className="input" name={`handover-${short}-to`} type="email" dir="ltr" value={to} onChange={(e) => setTo(e.target.value)} data-testid={`handover-${short}-to`} autoComplete="off" /></label>
          <div className="row-wrap">
            <button type="button" className="button primary" disabled={busy || !to.trim()} onClick={() => void make()} data-testid={`handover-${short}-make`}><Icon name="edit" size={16} /><T>Make the draft</T></button>
            <button type="button" className="button" onClick={() => { setOpen(false); setErr(null); }}><T>Cancel</T></button>
          </div>
          <p className="muted small" style={{ margin: 0 }}><T>MARSA writes the mail with the document attached. You read it and press Send.</T></p>
        </div>
      )}
      {err && <p className="form-error" role="alert" data-testid={`handover-${short}-error`}>{err}</p>}
    </div>
  );
}
