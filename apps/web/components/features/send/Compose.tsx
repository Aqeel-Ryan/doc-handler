'use client';
import Link from 'next/link';
import { useRef, useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';
import { Icon } from '@/components/ui';

export interface ComposeData {
  finding_id: string; shipment_id: string; reference: string; title: string; to: string[]; to_name: string | null; subject: string; body: string;
  sandbox: boolean; sandbox_to: string | null; mailbox: { address: string; status: string; send_allowed: boolean; send_paused: boolean } | null;
}
interface Prepared {
  id: string; content_hash: string; from: string; to: string[]; cc: string[]; subject: string; body: string; attachments: string[];
  sandbox: boolean; delivered_to: string[]; delivered_cc: string[]; delivered_subject: string; new_recipients: string[];
}

const split = (s: string) => s.split(/[,;\s]+/).map((x) => x.trim()).filter(Boolean);

/**
 * Write → review (exactly what will be sent) → Send now. One message at a time; editing goes back to
 * writing and the confirmation starts again. MARSA never sends by itself.
 */
export function Compose({ c }: { c: ComposeData }) {
  const [to, setTo] = useState(c.to.join(', '));
  const [cc, setCc] = useState('');
  const [subject, setSubject] = useState(c.subject);
  const [body, setBody] = useState(c.body);
  const [prepared, setPrepared] = useState<Prepared | null>(null);
  const [ack, setAck] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState<{ delivered_to: string[]; sandbox: boolean } | null>(null);
  const key = useRef<string | null>(null);

  if (!c.mailbox || c.mailbox.status !== 'connected' || !c.mailbox.send_allowed) {
    return (
      <div className="form-stack">
        <p style={{ margin: 0 }}>To send from MARSA, connect your mailbox and allow MARSA to send from it.</p>
        <div><Link className="button primary" href="/account#mailbox">Go to Your email</Link></div>
        <p className="secondary" style={{ margin: 0 }}>Or copy the message and send it yourself: approve it on the shipment, then press Copy text.</p>
      </div>
    );
  }
  if (done) {
    return (
      <div className="notice ok" role="status">
        Sent{done.sandbox ? ` (Sandbox): delivered to ${done.delivered_to.join(', ')} only, not to the customer` : ` to ${done.delivered_to.join(', ')}`}.{' '}
        <Link href={`/shipments/${c.shipment_id}`}>Back to {c.reference}</Link>
      </div>
    );
  }

  async function review() {
    setErr(null);
    if (!split(to).length) return setErr('Add at least one recipient.');
    setBusy(true);
    key.current = crypto.randomUUID();
    const r = await apiFetch('/messages/prepare', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ finding_id: c.finding_id, to: split(to), cc: split(cc), subject, body, idempotency_key: key.current }),
    });
    setBusy(false);
    if (!r.ok) return setErr(await errorText(r));
    setPrepared(await r.json());
    setAck(false);
  }

  async function send() {
    if (!prepared) return;
    setBusy(true);
    setErr(null);
    const r = await apiFetch(`/messages/${prepared.id}/send`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ content_hash: prepared.content_hash, acknowledge_new_recipients: ack }),
    });
    setBusy(false);
    if (!r.ok) return setErr(await errorText(r));
    const b = await r.json();
    setDone({ delivered_to: b.delivered_to, sandbox: b.sandbox });
  }

  if (prepared) {
    return (
      <div className="form-stack">
        <h2 className="card-title">Check before sending</h2>
        <dl className="confirm-grid">
          <dt>From</dt><dd>{prepared.from}</dd>
          <dt>To</dt><dd>{prepared.to.join(', ')}</dd>
          {prepared.cc.length > 0 && <><dt>Cc</dt><dd>{prepared.cc.join(', ')}</dd></>}
          <dt>Subject</dt><dd>{prepared.subject}</dd>
          <dt>Attachments</dt><dd>None</dd>
        </dl>
        <pre className="mail-preview">{prepared.body}</pre>
        {prepared.sandbox && (
          <p className="banner sandbox" style={{ margin: 0, borderRadius: 12 }}><Icon name="alert" />Sandbox: this goes to {prepared.delivered_to.join(', ')} only, as “{prepared.delivered_subject}”. The customer gets nothing.</p>
        )}
        {prepared.new_recipients.length > 0 && (
          <div className="notice" role="alert">
            <p style={{ margin: '0 0 6px' }}><b>New recipient{prepared.new_recipients.length > 1 ? 's' : ''}:</b> {prepared.new_recipients.join(', ')} {prepared.new_recipients.length > 1 ? 'have' : 'has'} never appeared on this shipment.</p>
            <label className="check-row"><input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} />Yes, send to {prepared.new_recipients.length > 1 ? 'them' : 'this address'}.</label>
          </div>
        )}
        {err && <p className="form-error" role="alert">{err}</p>}
        <div className="actions">
          <button className="button primary" disabled={busy || (prepared.new_recipients.length > 0 && !ack)} onClick={send}><Icon name="send" />{busy ? 'Sending…' : 'Send now'}</button>
          <button className="button" disabled={busy} onClick={() => { setPrepared(null); setErr(null); }}>Edit</button>
        </div>
      </div>
    );
  }

  return (
    <form className="form-stack" onSubmit={(e) => { e.preventDefault(); review(); }}>
      {c.sandbox && <p className="banner sandbox" style={{ margin: 0, borderRadius: 12 }}><Icon name="alert" />Sandbox: messages go to you, not to customers.</p>}
      <p className="secondary" style={{ margin: 0 }}>From <b>{c.mailbox.address}</b>{c.to_name ? ` · to ${c.to_name}` : ''}</p>
      <label className="field"><span>To</span><input className="input" value={to} onChange={(e) => setTo(e.target.value)} placeholder="name@company.com" />
        {!c.to.length && <span className="hint-text">No email address on file for {c.to_name ?? 'this party'}. Type it in.</span>}</label>
      <label className="field"><span>Cc (optional)</span><input className="input" value={cc} onChange={(e) => setCc(e.target.value)} /></label>
      <label className="field"><span>Subject</span><input className="input" value={subject} onChange={(e) => setSubject(e.target.value)} /></label>
      <label className="field"><span>Message</span><textarea value={body} onChange={(e) => setBody(e.target.value)} rows={10} dir="auto" /></label>
      {err && <p className="form-error" role="alert">{err}</p>}
      <div className="actions">
        <button className="button primary" type="submit" disabled={busy}>Review before sending</button>
        <Link className="button" href={`/shipments/${c.shipment_id}#draft-${c.finding_id}`}>Cancel</Link>
      </div>
    </form>
  );
}
