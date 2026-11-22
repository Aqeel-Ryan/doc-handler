'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import { fmtBytes } from '@/lib/addresses';
import { apiFetch, errorText } from '@/lib/client';
import { withMsg } from '@/lib/flash';
import { DOC_LABEL } from '@/lib/format';
import { AddressChips } from './AddressChips';
import { SendDialog } from './SendDialog';
import { Icon } from '@/components/ui';
import { T, useTr } from '@/components/T';

export interface ComposeData {
  finding_id: string; shipment_id: string; reference: string; title: string; to: string[]; cc: string[]; bcc: string[]; to_name: string | null;
  subject: string; body: string; attachment_ids: string[]; saved: boolean; saved_at: string | null; mailbox_id: string | null;
  sandbox: boolean; sandbox_to: string | null; can_send: boolean;
  mailboxes: Array<{ id: string; address: string; provider: string; status: string; can_send: boolean }>;
  documents: Array<{ id: string; doc_type: string | null; filename: string; size_bytes: number }>;
  max_attachment_bytes: number;
}

/**
 * The compose form: From (the person's connected mailbox; a picker when there is more than one), To, Cc, Bcc,
 * Subject, Body and Attachments from this shipment's documents. Save keeps the draft. Send opens the one
 * confirmation dialog. Nothing goes out until the person presses Send in that dialog.
 */
export function Compose({ c, back, alsoFindingIds = [], embedded }: { c: ComposeData; back: string; alsoFindingIds?: string[]; embedded?: { onSent: (said: string) => void } }) {
  const tr = useTr();
  const router = useRouter();
  const sendable = c.mailboxes.filter((m) => m.can_send);
  const [mailboxId, setMailboxId] = useState(c.mailbox_id && sendable.some((m) => m.id === c.mailbox_id) ? c.mailbox_id : sendable[0]?.id ?? '');
  const [to, setTo] = useState(c.to);
  const [cc, setCc] = useState(c.cc);
  const [bcc, setBcc] = useState(c.bcc);
  const [subject, setSubject] = useState(c.subject);
  const [body, setBody] = useState(c.body);
  const [picked, setPicked] = useState<string[]>(c.attachment_ids);
  const [dialog, setDialog] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState<string | null>(c.saved_at);

  const total = useMemo(() => c.documents.filter((d) => picked.includes(d.id)).reduce((n, d) => n + d.size_bytes, 0), [c.documents, picked]);
  const over = total > c.max_attachment_bytes;
  const noMailbox = sendable.length === 0;

  const payload = () => ({ mailbox_id: mailboxId || null, to, cc, bcc, subject, body, attachment_ids: picked });
  async function save(): Promise<boolean> {
    setBusy(true);
    setErr(null);
    const r = await apiFetch(`/findings/${c.finding_id}/message-draft`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload()) });
    setBusy(false);
    if (!r.ok) { setErr(await errorText(r)); return false; }
    setSavedAt((await r.json()).saved_at);
    return true;
  }
  function openSend() {
    setErr(null);
    if (!to.length) return setErr('Add at least one recipient in To.');
    if (!subject.trim()) return setErr('Add a subject.');
    if (!body.trim()) return setErr('Write the message.');
    if (over) return setErr(`The attachments are ${fmtBytes(total)}; the limit is ${fmtBytes(c.max_attachment_bytes)}. Remove one.`);
    setDialog(true);
  }

  return (
    <form className="form-stack" noValidate onSubmit={(e) => { e.preventDefault(); openSend(); }}>
      <div className="field">
        <span className="field-label" id="from-label"><T>From</T></span>
        {sendable.length > 1 ? (
          <select className="input" aria-labelledby="from-label" value={mailboxId} onChange={(e) => setMailboxId(e.target.value)}>
            {sendable.map((m) => <option key={m.id} value={m.id}>{m.address}</option>)}
          </select>
        ) : sendable[0] ? <div className="input static" aria-labelledby="from-label">{sendable[0].address}</div> : (
          <p className="notice" style={{ margin: 0 }}><T>Connect a mailbox in Account to send from MARSA.</T> <Link href="/account#mailbox"><T>Go to Account</T></Link></p>
        )}
      </div>
      <AddressChips label={tr('To')} value={to} onChange={setTo} required />
      {c.to.length === 0 && to.length === 0 && <span className="hint-text"><T>No email address on file for</T> {c.to_name ?? tr('this party')}<T>. Type it in.</T></span>}
      <AddressChips label={tr('Cc')} value={cc} onChange={setCc} />
      <AddressChips label={tr('Bcc')} value={bcc} onChange={setBcc} />
      <label className="field"><span><T>Subject</T></span><input className="input" value={subject} onChange={(e) => setSubject(e.target.value)} maxLength={300} /></label>
      <label className="field"><span><T>Message</T></span><textarea value={body} onChange={(e) => setBody(e.target.value)} rows={10} dir="auto" /></label>

      <fieldset className="field" style={{ border: 0, padding: 0, margin: 0 }}>
        <legend className="field-label" style={{ marginBlockEnd: 6 }}><T>Attachments</T></legend>
        {c.documents.length === 0 ? <p className="secondary" style={{ margin: 0 }}><T>This shipment has no documents yet.</T></p> : (
          <div className="attach-list">
            {c.documents.map((d) => (
              <label key={d.id} className="check-row">
                <input type="checkbox" checked={picked.includes(d.id)} onChange={(e) => setPicked(e.target.checked ? [...picked, d.id] : picked.filter((x) => x !== d.id))} />
                <span>{d.doc_type ? `${DOC_LABEL[d.doc_type] ?? d.doc_type} · ` : ''}{d.filename} <span className="muted">({fmtBytes(d.size_bytes)})</span></span>
              </label>
            ))}
          </div>
        )}
        <span className={`attach-meter ${over ? 'over' : ''}`} aria-live="polite">{picked.length ? tr('{length} attached, {v1} of {v2}', { length: picked.length, v1: fmtBytes(total), v2: fmtBytes(c.max_attachment_bytes) }) : tr('Up to {v0} in total', { v0: fmtBytes(c.max_attachment_bytes) })}</span>
      </fieldset>

      {err && <p className="form-error" role="alert">{err}</p>}
      <div className="actions">
        <button className="button primary" type="submit" disabled={busy || noMailbox || !c.can_send} title={noMailbox ? tr('Connect a mailbox in Account to send from MARSA') : undefined}><Icon name="send" /><T>Send</T></button>
        <button className="button" type="button" disabled={busy} onClick={async () => { if (await save() && !embedded) router.push(withMsg(back, 'Draft saved.')); }}><T>Save</T></button>
        {!embedded && <Link className="button" href={back}><T>Cancel</T></Link>}
        {savedAt && <span className="small muted" role="status"><T>Draft saved</T></span>}
      </div>
      {noMailbox && <p className="small muted" style={{ margin: 0 }}><T>Connect a mailbox in Account to send from MARSA. Save and Copy still work.</T></p>}
      {dialog && <SendDialog findingId={c.finding_id} alsoFindingIds={alsoFindingIds} shipmentId={c.shipment_id} form={payload()} backTo={back} onClose={() => setDialog(false)} onSent={embedded?.onSent} />}
    </form>
  );
}
