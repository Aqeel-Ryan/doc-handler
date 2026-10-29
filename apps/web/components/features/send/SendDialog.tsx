'use client';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { fmtBytes } from '@/lib/addresses';
import { apiFetch, errorText } from '@/lib/client';
import { withMsg } from '@/lib/flash';
import { Icon } from '@/components/ui';

export interface SendForm { mailbox_id?: string | null; to: string[]; cc: string[]; bcc: string[]; subject: string; body: string; attachment_ids: string[] }
interface Prepared {
  id: string; content_hash: string; from: string; to: string[]; cc: string[]; bcc: string[]; subject: string; body: string; sandbox: boolean;
  delivered_to: string[]; delivered_subject: string; new_recipients: string[]; attachments: Array<{ document_id: string; filename: string; size_bytes: number }>;
}

/**
 * The one confirmation before a message goes out: From, To, Cc, Bcc, Subject, attachments, the new-recipient
 * tick when it applies, then Send. What is listed here is exactly what the server recorded and will send
 * (it checks the content hash), so an edit after this point means a new confirmation.
 */
export function SendDialog({ findingId, alsoFindingIds = [], shipmentId, form, backTo, onClose, onSent }: { findingId: string; alsoFindingIds?: string[]; shipmentId: string; form: SendForm; backTo: string; onClose: () => void; onSent?: (said: string) => void }) {
  const router = useRouter();
  const ref = useRef<HTMLDialogElement>(null);
  const [p, setP] = useState<Prepared | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [ack, setAck] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
    let live = true;
    // A new confirmation key for each opening (React may run this effect twice in development; the server refuses a key it has seen).
    const key = crypto.randomUUID();
    (async () => {
      const r = await apiFetch('/messages/prepare', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ finding_id: findingId, ...(alsoFindingIds.length ? { also_finding_ids: alsoFindingIds } : {}), ...(form.mailbox_id ? { mailbox_id: form.mailbox_id } : {}), to: form.to, cc: form.cc, bcc: form.bcc, subject: form.subject, body: form.body, attachment_ids: form.attachment_ids, idempotency_key: key }),
      });
      if (!live) return;
      if (!r.ok) return setErr(await errorText(r));
      setP(await r.json());
    })();
    return () => { live = false; };
  // the dialog is opened for one form; a different form is a new dialog (the form is not watched)
  }, []);

  async function send() {
    if (!p) return;
    setBusy(true);
    setErr(null);
    const r = await apiFetch(`/messages/${p.id}/send`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ content_hash: p.content_hash, acknowledge_new_recipients: ack }),
    });
    setBusy(false);
    if (!r.ok) return setErr(await errorText(r));
    const b = await r.json();
    const said = b.sandbox ? `Sent in Sandbox: delivered to ${(b.delivered_to as string[]).join(', ')} only. The customer received nothing.` : `Sent to ${(b.delivered_to as string[]).join(', ')}.`;
    if (onSent) { onSent(said); return; }
    router.push(withMsg(backTo || `/shipments/${shipmentId}`, said));
    router.refresh();
  }

  const needTick = (p?.new_recipients.length ?? 0) > 0;
  return (
    <dialog ref={ref} className="send-dialog" aria-labelledby="send-title" onCancel={(e) => { if (busy) e.preventDefault(); else onClose(); }} onClose={onClose}>
      <div className="dlg-body">
        <h2 id="send-title" className="card-title">Send this message?</h2>
        {!p && !err && <p className="secondary" role="status">Preparing…</p>}
        {p && (
          <>
            <dl className="confirm-grid">
              <dt>From</dt><dd>{p.from}</dd>
              <dt>To</dt><dd>{p.to.join(', ')}</dd>
              {p.cc.length > 0 && <><dt>Cc</dt><dd>{p.cc.join(', ')}</dd></>}
              {p.bcc.length > 0 && <><dt>Bcc</dt><dd>{p.bcc.join(', ')}</dd></>}
              <dt>Subject</dt><dd>{p.subject}</dd>
              <dt>Attachments</dt>
              <dd>{p.attachments.length ? <ul style={{ margin: 0, paddingInlineStart: 18 }}>{p.attachments.map((a) => <li key={a.document_id}>{a.filename} <span className="muted">({fmtBytes(a.size_bytes)})</span></li>)}</ul> : 'None'}</dd>
            </dl>
            <details className="disclosure"><summary>Message text</summary><pre className="mail-preview">{p.body}</pre></details>
            {p.sandbox && (
              <p className="banner sandbox" style={{ margin: 0, borderRadius: 12 }}><Icon name="alert" />Sandbox: this goes to {p.delivered_to.join(', ')} only, as “{p.delivered_subject}”. The customer gets nothing.</p>
            )}
            {needTick && (
              <div className="notice" role="alert" style={{ margin: 0 }}>
                <p style={{ margin: '0 0 6px' }}><b>New recipient{p.new_recipients.length > 1 ? 's' : ''}:</b> {p.new_recipients.join(', ')} {p.new_recipients.length > 1 ? 'have' : 'has'} never appeared on this shipment.</p>
                <label className="check-row"><input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} />Yes, send to {p.new_recipients.length > 1 ? 'them' : 'this address'}.</label>
              </div>
            )}
          </>
        )}
        {err && <p className="form-error" role="alert">{err}</p>}
      </div>
      <div className="dlg-foot">
        <button className="button" disabled={busy} onClick={() => { ref.current?.close(); }}>{p ? 'Back to editing' : 'Close'}</button>
        <button className="button primary" disabled={!p || busy || (needTick && !ack)} onClick={send}><Icon name="send" />{busy ? 'Sending…' : 'Send'}</button>
      </div>
    </dialog>
  );
}
