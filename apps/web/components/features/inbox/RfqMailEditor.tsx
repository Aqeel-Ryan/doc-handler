'use client';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { apiFetch, errorInfo, json } from '@/lib/client';
import { parseRecipients, recipientText } from '@/lib/compose';
import { Icon } from '@/components/ui';
import { Dialog } from '@/components/ui/Dialog';
import { DraftFooter } from '@/components/features/quotation/DraftFooter';
import { StuckSending } from '@/components/features/quotation/StuckSending';
import { T, useTr } from '@/components/T';
import { paneHref } from '@/lib/pane';

/** GET /rfqs/:id/messages/:mid (the one view every RFQ draft has: the same one the RFQ page's Send reads). */
interface View {
  id: string; kind: string; status: string; to: string[]; cc: string[]; subject: string; body: string; recipientBasis: string | null; hash: string; error: string | null; stuck: boolean; sample?: boolean;
  sanctions: { blocked: boolean; hits: Array<{ id: string; partyName: string; entryName: string; listName: string }>; notScreened: string | null; warnings: string[] };
}
type Said = { ok: boolean; text: string; sanctions?: boolean } | null;

/**
 * THE RFQ MAIL EDITOR: a mail in an RFQ's bunch is answered here, never in the plain editor. The server made an rfq_message draft (POST .../reply, reply-all or forward answered mode 'rfq'); this dialog edits it
 * through the routes the RFQ page already has (customer_reply and rfq_forward: PATCH /rfqs/:id/messages/:mid; partner_followup: PATCH /rfqs/:id/sourcing/drafts/:mid) and sends it through the ONE Send route
 * (POST /rfqs/:id/messages/:mid/send with the hash of what was read), which makes every check: sanctions, approval, address confirmed, no customer in a partner mail, footer changed, a send already on its way.
 * This screen only SHOWS what that route answers; it holds none of those rules. The footer is read-only here (DraftFooter, the component the RFQ page uses): "Use my current footer" is the way to change it.
 */
export function RfqMailEditor({ rfqId, messageId, reference, from, onClose }: { rfqId: string; messageId: string; reference: string; from: string | null; onClose: (how: 'sent' | 'kept') => void }) {
  const tr = useTr();
  const [v, setV] = useState<View | null>(null);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [to, setTo] = useState(''); const [cc, setCc] = useState(''); const [subject, setSubject] = useState(''); const [body, setBody] = useState('');
  const [hash, setHash] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<Said>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [footerStale, setFooterStale] = useState(false);
  const [footerKey, setFooterKey] = useState(0);
  const [asking, setAsking] = useState(false);
  const sendingRef = useRef(false);
  const base = `/rfqs/${encodeURIComponent(rfqId)}/messages/${encodeURIComponent(messageId)}`;
  const down = tr('The service is not answering. Try again in a moment.');
  const partner = v?.kind === 'partner_followup';
  // who may be typed: a forward, a reply the person addressed by hand and a partner follow-up take an address; a reply to the customer or the requester keeps theirs
  const toEditable = !!v && (v.kind === 'rfq_forward' || partner || (v.kind === 'customer_reply' && v.recipientBasis === 'manual'));
  const ccEditable = !!v && !partner;

  const load = useCallback(async () => {
    const r = await apiFetch(base).catch(() => null);
    if (!r || !r.ok) return setLoadErr(r ? (await errorInfo(r)).text : down);
    const d = (await r.json()) as View;
    setV(d); setTo(recipientText(d.to)); setCc(recipientText(d.cc)); setSubject(d.subject); setBody(d.body); setHash(d.hash);
  }, [base, down]);
  useEffect(() => { void load(); }, [load]);

  const onFooter = useCallback((s: { changed: boolean; hash: string }) => { setFooterStale(s.changed); }, []);
  const toL = parseRecipients(to), ccL = parseRecipients(cc);
  const bad = [...toL.invalid, ...ccL.invalid];
  const dirty = !!v && (subject !== v.subject || body !== v.body || toL.valid.join() !== v.to.join() || ccL.valid.join() !== v.cc.join());
  const isDraft = v?.status === 'draft';

  /** Saves through the route of this kind of message; answers true when it is saved. */
  async function save(): Promise<boolean> {
    if (!v) return false;
    const r = partner
      ? await apiFetch(`/rfqs/${encodeURIComponent(rfqId)}/sourcing/drafts/${encodeURIComponent(messageId)}`, json('PATCH', { subject, body, ...(toEditable && toL.valid.length ? { to: toL.valid } : {}) })).catch(() => null)
      : await apiFetch(`/rfqs/${encodeURIComponent(rfqId)}/messages/${encodeURIComponent(messageId)}`, json('PATCH', { subject, body, cc: ccL.valid, ...(toEditable && toL.valid.length ? { to: toL.valid } : {}) })).catch(() => null);
    if (!r || !r.ok) { setMsg({ ok: false, text: r ? (await errorInfo(r)).text : down }); return false; }
    await load();
    return true;
  }
  async function saveClick() { setBusy(true); setMsg(null); const ok = await save(); setBusy(false); if (ok) setMsg({ ok: true, text: tr('Saved') }); }

  /** Send: what is saved is what is read; the hash of it goes with the click. The Send route checks everything else. */
  async function send() {
    if (sendingRef.current || !v) return;
    sendingRef.current = true; setBusy(true); setMsg(null); setNotice(null);
    try {
      if (dirty && !(await save())) return;
      const cur = await apiFetch(base).catch(() => null);
      if (!cur || !cur.ok) return setMsg({ ok: false, text: cur ? (await errorInfo(cur)).text : down });
      const view = (await cur.json()) as View;
      const r = await apiFetch(`${base}/send`, json('POST', { content_hash: view.hash })).catch(() => null);
      if (!r) return setMsg({ ok: false, text: down });
      if (r.ok) { onClose('sent'); return; }
      const e = await errorInfo(r);
      const current = e.params.current as { to: string[]; cc: string[]; subject: string; body: string; hash: string } | undefined;
      if ((e.code === 'changed_read_again' || e.code === 'signature_changed_show_again') && current) {
        setTo(recipientText(current.to)); setCc(recipientText(current.cc)); setSubject(current.subject); setBody(current.body); setHash(current.hash);
        setNotice(e.code === 'changed_read_again' ? tr('The message changed after you opened it. Read it again below, then press Send.') : tr('Your signature was added at the end of the message. Read it again below, then press Send.'));
        await load();
        return;
      }
      if (e.code === 'footer_changed') { setFooterKey((k) => k + 1); return setMsg({ ok: false, text: e.text }); }
      setMsg({ ok: false, text: e.text, sanctions: e.code === 'sanctions_blocked' });
      await load();
    } finally { sendingRef.current = false; setBusy(false); }
  }

  const close = () => { if (dirty) setAsking(true); else onClose('kept'); };
  const kindWords = v?.kind === 'rfq_forward' ? tr('Forward') : partner ? tr('Reply to the partner') : tr('Reply');

  return (
    <Dialog labelledBy="rfqmail-h" testId="rfq-compose" wide onEscape={close}>
      <div className="compose-bar">
        <h2 id="rfqmail-h" style={{ margin: 0 }} data-testid="compose-title">{kindWords}</h2>
        <button type="button" className="button small compose-close" onClick={close} data-testid="compose-close"><Icon name="x" size={16} /><T>Close</T></button>
      </div>
      <p className="note-box" data-testid="rfq-banner"><Icon name="info" /><span><T vars={{ reference }}>{'This mail belongs to RFQ {reference}: it is sent from the RFQ with all its checks.'}</T>{' '}
        <Link href={paneHref(rfqId)} data-testid="rfq-banner-link"><T>Open the RFQ</T></Link></span></p>
      {loadErr && <p className="form-error" role="alert" data-testid="compose-fail">{loadErr}</p>}
      {!v && !loadErr && <p className="muted" role="status" aria-busy="true"><T>Opening the draft…</T></p>}
      {v && (
        <div className="stack" data-testid="rfq-compose-body" data-kind={v.kind} data-status={v.status}>
          {from && <p className="small muted" style={{ margin: 0 }} data-testid="compose-from"><T>From:</T> <bdi dir="ltr">{from}</bdi></p>}
          {notice && <p className="notice" role="alert" data-testid="notice-changed">{notice}</p>}
          <label className="field"><span><T>To</T></span><input className="input" name="rfqTo" dir="ltr" value={to} readOnly={!toEditable || !isDraft} onChange={(e) => setTo(e.target.value)} data-testid="compose-to" /></label>
          {!toEditable && isDraft && <p className="small muted" style={{ margin: 0 }}><T>This goes to the customer’s or requester’s own address. Use “Send to the requester instead” on the RFQ page to change it.</T></p>}
          {!partner && <label className="field"><span><T>Cc</T></span><input className="input" name="rfqCc" dir="ltr" value={cc} readOnly={!ccEditable || !isDraft} onChange={(e) => setCc(e.target.value)} data-testid="compose-cc" /></label>}
          {bad.length > 0 && <p className="form-error" role="alert" style={{ margin: 0 }} data-testid="compose-bad-address"><T>These are not email addresses:</T> <bdi dir="ltr">{bad.join(', ')}</bdi></p>}
          <label className="field"><span><T>Subject</T></span><input className="input" name="rfqSubject" dir="auto" value={subject} readOnly={!isDraft} onChange={(e) => setSubject(e.target.value)} data-testid="compose-subject" /></label>
          <label className="field"><span><T>Message</T></span><textarea className="input" name="rfqBody" dir="auto" rows={10} value={body} readOnly={!isDraft} onChange={(e) => setBody(e.target.value)} data-testid="compose-body" /></label>
          {v.kind === 'rfq_forward' && isDraft && <p className="small muted" style={{ margin: 0 }} data-testid="forward-note"><T>This forward carries only your own words. The original mail is not attached to it.</T></p>}
          <DraftFooter rfqId={rfqId} id={messageId} canEdit={isDraft} reload={footerKey} gap={16} onState={onFooter} />
          {v.sanctions.blocked && (
            <div className="notice" role="alert" data-testid="draft-blocked">
              <p style={{ margin: 0 }}><b><T>A possible sanctions match must be reviewed before this can be sent.</T></b></p>
              <Link className="task-link" href={paneHref(rfqId)} data-testid="draft-review-link"><T>Go to the sanctions check</T></Link>
            </div>
          )}
          <div className="compose-review" data-testid="compose-summary" role="group" aria-label={tr('What will be sent')}>
            <p className="small" style={{ margin: 0 }}><b><T>To:</T></b> <bdi dir="ltr">{toL.valid.join(', ') || tr('nobody yet')}</bdi>{ccL.valid.length > 0 && <> · <b><T>Cc:</T></b> <bdi dir="ltr">{ccL.valid.join(', ')}</bdi></>}</p>
            <p className="small" style={{ margin: 0 }}><b><T>Subject:</T></b> <span dir="auto">{subject || tr('(no subject)')}</span></p>
          </div>
          {isDraft && (
            <div className="row-wrap">
              <button type="button" className="button" disabled={busy || !dirty || bad.length > 0} onClick={() => void saveClick()} data-testid="draft-save"><T>Save changes</T></button>
              <button type="button" className="button primary" disabled={busy || footerStale || bad.length > 0 || (toL.valid.length === 0)} onClick={() => void send()} data-testid="compose-send" data-hash={hash}><Icon name="send" /><T>Send</T></button>
              {footerStale && <span className="small muted"><T>Use your current footer first, then send.</T></span>}
            </div>
          )}
          {v.status === 'sent' && <p className="status-line ok" style={{ margin: 0 }} data-testid="rfq-already-sent"><Icon name="check" size={18} />{v.sample ? <T>Sample: not sent</T> : <T>Sent</T>}</p>}
          {v.status === 'sending' && v.stuck && <StuckSending rfqId={rfqId} id={messageId} canEdit />}
          {v.status === 'sending' && !v.stuck && <p className="notice info" role="status" data-testid="rfq-sending"><T>This mail is being sent.</T></p>}
          {v.status === 'failed' && <p className="form-error" role="alert" data-testid="draft-failed"><T>The mail was not sent. It may or may not have reached the recipient: decide whether to try again.</T> <Link href={paneHref(rfqId)}><T>Open the RFQ</T></Link></p>}
          {msg && <p className={`status-line ${msg.ok ? 'ok' : 'bad'}`} style={{ margin: 0 }} role={msg.ok ? 'status' : 'alert'} data-testid="compose-fail" data-ok={msg.ok ? '1' : '0'}><Icon name={msg.ok ? 'check' : 'alert'} size={18} />{msg.text}
            {msg.sanctions && <> <Link className="task-link" href={paneHref(rfqId)}><T>Go to the sanctions check</T></Link></>}</p>}
        </div>
      )}
      {asking && (
        <Dialog labelledBy="rfqleave-h" alert testId="leave-dialog" onEscape={() => setAsking(false)}>
          <h3 id="rfqleave-h" style={{ margin: 0 }}><T>Leave without saving?</T></h3>
          <p style={{ margin: 0 }}><T>Your changes to this draft are not saved yet. The draft itself stays on the RFQ.</T></p>
          <div className="row-wrap">
            <button type="button" className="button primary" onClick={() => void save().then((ok) => { if (ok) onClose('kept'); else setAsking(false); })} data-testid="leave-keep"><T>Save and close</T></button>
            <button type="button" className="button danger" onClick={() => onClose('kept')} data-testid="leave-discard"><T>Leave without saving</T></button>
            <button type="button" className="button" onClick={() => setAsking(false)} data-testid="leave-continue"><T>Keep writing</T></button>
          </div>
        </Dialog>
      )}
    </Dialog>
  );
}
