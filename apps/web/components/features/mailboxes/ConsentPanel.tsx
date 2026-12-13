'use client';
import { useId, useState } from 'react';
import { apiFetch, errorText, json } from '@/lib/client';
import { Icon } from '@/components/ui';
import { InfoTip } from '@/components/ui/Notice';
import { T, useTr } from '@/components/T';

export interface ConsentBox { id: string; provider: string; address: string; tier: 'read' | 'manage' }

/**
 * "Allow MARSA to manage this mailbox" (step 3c): the mailbox's OWN person says in plain words what MARSA may then do and what it never does, then gives the provider's consent (Microsoft and Google:
 * the provider's own page, then the ordinary callback; IMAP: a ticked box and a button). The same panel is on the Mailboxes page and, in a dialog, in the inbox. The Admin never sees it (the API
 * answers 404 to anyone but the mailbox's person); the common mailbox never has it.
 */
export function ConsentPanel({ box, onChanged }: { box: ConsentBox; onChanged?: () => void }) {
  const tr = useTr();
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState<{ sendAllowed: boolean } | null>(null);
  const boxId = useId();
  const down = tr('The service is not answering. Try again in a moment.');

  async function allow() {
    setBusy(true); setErr(null);
    const r = await apiFetch(`/mailboxes/${encodeURIComponent(box.id)}/allow-manage`, json('POST', box.provider === 'imap' ? { confirm: true } : {})).catch(() => null);
    if (!r || !r.ok) { setBusy(false); return setErr(r ? await errorText(r) : down); }
    const a = (await r.json()) as { mode: 'oauth'; url: string } | { mode: 'done'; sendAllowed: boolean };
    if (a.mode === 'oauth') { window.location.href = a.url; return; }
    setBusy(false); setDone({ sendAllowed: a.sendAllowed }); onChanged?.();
  }
  async function stop() {
    setBusy(true); setErr(null);
    const r = await apiFetch(`/mailboxes/${encodeURIComponent(box.id)}/revoke-manage`, json('POST')).catch(() => null);
    setBusy(false);
    if (!r || !r.ok) return setErr(r ? await errorText(r) : down);
    setDone(null); onChanged?.();
  }

  if (box.tier === 'manage') {
    return (
      <div className="stack consent" data-testid="consent-manage-on" style={{ gap: 8 }}>
        <p className="status-line ok" style={{ margin: 0 }}><Icon name="check" size={18} /><span><T>MARSA may manage this mailbox: mark mail read or unread, flag, archive, save drafts and send mail you write.</T></span></p>
        {done && !done.sendAllowed && <p className="note-box" data-testid="consent-no-send"><Icon name="info" /><span><T>This mailbox has no outgoing mail server, so MARSA can change mail here but not send from it.</T></span></p>}
        <div><button type="button" className="button small" disabled={busy} data-testid="consent-stop" onClick={() => void stop()}><T>Stop allowing</T></button></div>
        {err && <p className="form-error" role="alert" style={{ margin: 0 }}>{err}</p>}
      </div>
    );
  }
  return (
    <div className="stack consent" data-testid="consent-panel" style={{ gap: 10 }}>
      <h3 style={{ margin: 0 }}><T>Allow MARSA to manage this mailbox</T></h3>
      <p style={{ margin: 0 }}><b><T>If you allow it, MARSA can:</T></b></p>
      <ul className="plain-list consent-list" data-testid="consent-will">
        <li><T>mark mail read or unread when you ask</T></li>
        <li><T>flag mail and archive mail when you ask</T></li>
        <li><T>save drafts of the mail you write</T></li>
        <li><T>send the mail you write, when you press Send</T></li>
      </ul>
      <p style={{ margin: 0 }}><b><T>MARSA will never:</T></b></p>
      <ul className="plain-list consent-list" data-testid="consent-never">
        <li><T>send anything without your click</T></li>
        <li><T>store your mail: it stays in your mailbox</T></li>
        <li><T>change the common mailbox: it is read-only for everyone</T></li>
      </ul>
      {box.provider === 'google' && <p className="info-line"><InfoTip testId="consent-gmail-internal"><T>Gmail is internal-only for now: it works for your company’s own Google accounts.</T></InfoTip></p>}
      {box.provider === 'microsoft' && <p className="small muted" style={{ margin: 0 }}><T>Microsoft will ask you to approve this on its own page. If your company has to approve it first, the mailbox stays read-only until it does.</T></p>}
      {box.provider === 'imap' ? (
        <label className="check-row" style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
          <input type="checkbox" id={boxId} name="consentConfirm" checked={confirm} onChange={(e) => setConfirm(e.target.checked)} data-testid="consent-confirm" />
          <span><T>I allow MARSA to change this mailbox when I ask it to.</T></span>
        </label>
      ) : null}
      <div>
        <button type="button" className="button primary" disabled={busy || (box.provider === 'imap' && !confirm)} data-testid="consent-allow" onClick={() => void allow()}>
          <Icon name="check" size={16} /><T>Allow MARSA to manage this mailbox</T>
        </button>
      </div>
      {err && <p className="form-error" role="alert" style={{ margin: 0 }} data-testid="consent-error">{err}</p>}
    </div>
  );
}
