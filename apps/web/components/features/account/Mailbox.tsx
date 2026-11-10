'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';
import { fmtInZone } from '@/lib/format';
import type { MailStatus } from '@/lib/types';
import { Icon, StatusPill } from '@/components/ui';

async function connect(purpose: 'read' | 'send', setErr: (s: string) => void) {
  const r = await apiFetch('/mail/google/connect', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ purpose }) });
  if (!r.ok) return setErr(await errorText(r));
  window.location.href = (await r.json()).url; // Google's own sign-in page: MARSA never sees your Google password
}

async function connectMicrosoft(setErr: (s: string) => void) {
  const r = await apiFetch('/mail/microsoft/connect', { method: 'POST' });
  if (!r.ok) return setErr(await errorText(r));
  window.location.href = (await r.json()).url; // Microsoft's own sign-in page: MARSA never sees your Microsoft password
}

/** Account → Email. Read-only by default; sending is a separate step with its own consent (Google and IMAP only). */
export function Mailbox({ s }: { s: MailStatus }) {
  const router = useRouter();
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const mb = s.mailbox;
  const imap = mb?.provider === 'imap';
  const microsoft = mb?.provider === 'microsoft';
  async function post(path: string, body: unknown) {
    setErr(null);
    setBusy(true);
    const r = await apiFetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    setBusy(false);
    if (!r.ok) setErr(await errorText(r));
    router.refresh();
  }

  // Zoho and other hosts with an app password: offered next to Google and Outlook whenever no mailbox is connected.
  const imapOption = s.imap_available && (
    <div className="form-stack" style={{ borderBlockStart: '1px solid var(--hairline)', paddingBlockStart: 14 }}>
      <p className="secondary" style={{ margin: 0 }}>Mail on Zoho, or another provider that gives you an app password (IMAP)? Connect it with that app password instead.</p>
      <div><Link className="button" href="/mail/connect"><Icon name="mail" />Connect Zoho or another mailbox</Link></div>
    </div>
  );

  if (!mb) {
    const anyOAuth = s.configured || s.microsoft_configured;
    return (
      <div className="form-stack">
        <p className="secondary" style={{ margin: 0 }}>Connect your Google or Outlook mailbox so MARSA can find mail about your shipments and add the attachments. You sign in on Google&apos;s or Microsoft&apos;s own page; MARSA never sees your password. MARSA only reads; it never deletes, moves or marks your mail.</p>
        {anyOAuth && <p className="notice info" style={{ margin: 0 }}>{s.notice}</p>}
        <div className="actions">
          {s.configured
            ? <button className="button primary" onClick={() => connect('read', setErr)}><Icon name="mail" />Connect Google</button>
            : <><button className="button" disabled aria-describedby="google-not-set-up"><Icon name="mail" />Connect Google</button><StatusPill tone="neutral">Not set up yet</StatusPill></>}
          {s.microsoft_configured
            ? <button className="button primary" onClick={() => connectMicrosoft(setErr)}><Icon name="mail" />Connect Outlook</button>
            : <><button className="button" disabled aria-describedby="microsoft-not-set-up"><Icon name="mail" />Connect Outlook</button><StatusPill tone="neutral">Not set up yet</StatusPill></>}
        </div>
        {!s.configured && <p id="google-not-set-up" className="secondary" style={{ margin: 0 }}>Google sign-in has not been set up for MARSA yet (missing: {s.missing.join(', ')}).</p>}
        {!s.microsoft_configured && <p id="microsoft-not-set-up" className="secondary" style={{ margin: 0 }}>Microsoft sign-in has not been set up for MARSA yet (missing: {s.microsoft_missing.join(', ')}).</p>}
        {!anyOAuth && <p className="secondary" style={{ margin: 0 }}>You can still drop saved emails (.eml or .msg) on a shipment.</p>}
        {imapOption}
        {err && <p className="form-error" role="alert">{err}</p>}
      </div>
    );
  }
  if ((mb.provider === 'google' && !s.configured) || (microsoft && !s.microsoft_configured)) {
    const name = microsoft ? 'Microsoft' : 'Google';
    const missing = microsoft ? s.microsoft_missing : s.missing;
    return (
      <div className="form-stack">
        <div className="actions"><b>{mb.address}</b><StatusPill tone="neutral">Not set up yet</StatusPill></div>
        <p className="secondary" style={{ margin: 0 }}>{name} sign-in is not set up for MARSA right now (missing: {missing.join(', ')}), so this mailbox is not read. You can still drop saved emails (.eml or .msg) on a shipment.</p>
      </div>
    );
  }
  return (
    <div className="form-stack">
      <div className="actions">
        <b>{mb.address}</b>
        {mb.status === 'reconnect_needed' ? <StatusPill tone="need">Reconnect needed</StatusPill>
          : mb.paused ? <StatusPill tone="neutral" icon="pause">Paused</StatusPill>
          : mb.sync_state === 'preview' ? <StatusPill tone="wait">Connected · not reading yet</StatusPill>
          : <StatusPill tone="ok">Reading new mail</StatusPill>}
      </div>
      {mb.status === 'reconnect_needed' && imap && (
        <div className="notice" role="alert" style={{ margin: 0 }}>
          {mb.last_error ?? 'The mail server did not accept the sign-in.'} Nothing is read until it works again.
          <div className="actions" style={{ marginBlockStart: 8 }}>
            <button className="button primary" disabled={busy} onClick={() => post(`/mailboxes/${mb.id}/retest`, {})}>{busy ? 'Trying…' : 'Try again'}</button>
            <Link className="button" href="/mail/connect">Change settings or app password</Link>
          </div>
        </div>
      )}
      {mb.status === 'reconnect_needed' && microsoft && (
        <div className="notice" role="alert" style={{ margin: 0 }}>
          Microsoft asked you to sign in again (for example after a password change, or if access was withdrawn in your Microsoft account). Nothing is read until you reconnect.
          <div style={{ marginBlockStart: 8 }}><button className="button primary" onClick={() => connectMicrosoft(setErr)}>Reconnect</button></div>
        </div>
      )}
      {mb.status === 'reconnect_needed' && mb.provider === 'google' && (
        <div className="notice" role="alert" style={{ margin: 0 }}>
          Google asked you to sign in again (while MARSA&apos;s Google app is in testing, this happens about once a week). Nothing is read until you reconnect.
          <div style={{ marginBlockStart: 8 }}><button className="button primary" onClick={() => connect('read', setErr)}>Reconnect</button></div>
        </div>
      )}
      {mb.status === 'connected' && mb.sync_state === 'preview' && (
        <p style={{ margin: 0 }}>Nothing has been read or stored yet. <Link href="/mail/preview">See what MARSA would link, then start</Link>.</p>
      )}
      {mb.sync_state === 'active' && (
        <dl className="confirm-grid" style={{ gridTemplateColumns: '180px 1fr' }}>
          <dt>Reading mail from</dt><dd>{mb.window_start ? fmtInZone(mb.window_start) : '—'}</dd>
          <dt>Last checked</dt><dd>{mb.last_sync_at ? fmtInZone(mb.last_sync_at) : 'not yet'}</dd>
          <dt>Attachments today</dt><dd>{mb.daily_count} of {mb.daily_cap}</dd>
          {mb.last_error && <><dt>Note</dt><dd>{mb.last_error}</dd></>}
        </dl>
      )}
      <p className="notice info" style={{ margin: 0 }}>{s.notice}</p>
      {mb.status === 'connected' && microsoft && (
        <div className="form-stack" style={{ borderBlockStart: '1px solid var(--hairline)', paddingBlockStart: 14 }}>
          <b>Sending</b>
          <p className="secondary" style={{ margin: 0 }}>MARSA only reads Outlook mailboxes; it cannot send from them. Copy a message MARSA wrote into Outlook to send it.</p>
        </div>
      )}
      {mb.status === 'connected' && !microsoft && (
        <div className="form-stack" style={{ borderBlockStart: '1px solid var(--hairline)', paddingBlockStart: 14 }}>
          <b>Sending</b>
          {!mb.send_allowed ? (
            <>
              <p className="secondary" style={{ margin: 0 }}>MARSA can only read this mailbox. If you allow it, you can send a message MARSA wrote from this mailbox, one at a time, after you read it and press Send. MARSA never sends by itself.</p>
              <div>{imap
                ? <button className="button" disabled={busy} onClick={() => post(`/mailboxes/${mb.id}/allow-send`, {})}><Icon name="send" />{busy ? 'Checking the sending server…' : 'Allow MARSA to send from this mailbox'}</button>
                : <button className="button" onClick={() => connect('send', setErr)}><Icon name="send" />Allow MARSA to send from this mailbox</button>}</div>
            </>
          ) : (
            <>
              <div className="actions">
                {mb.send_paused ? <StatusPill tone="neutral" icon="pause">Sending paused</StatusPill> : <StatusPill tone="ok">Sending allowed</StatusPill>}
                <span className="small muted">Up to {mb.hourly_send_cap} messages an hour</span>
                <button className="button" onClick={() => post(`/mailboxes/${mb.id}/send-pause`, { paused: !mb.send_paused })}><Icon name="pause" />{mb.send_paused ? 'Resume sending' : 'Pause sending'}</button>
              </div>
              {imap && (
                <label className="check-row">
                  <input type="checkbox" checked={mb.save_sent_copy} onChange={(e) => post(`/mailboxes/${mb.id}/sent-copy`, { save_sent_copy: e.target.checked })} />
                  <span>Save a copy in Sent{mb.sent_folder ? <> (your &ldquo;{mb.sent_folder}&rdquo; folder)</> : null}
                    <span className="small muted" style={{ display: 'block' }}>Turn this off if your mail server already keeps a copy of what MARSA sends, so it does not show twice.</span></span>
                </label>
              )}
            </>
          )}
        </div>
      )}
      <div className="actions">
        {mb.sync_state === 'active' && <button className="button" onClick={() => post(`/mailboxes/${mb.id}/pause`, { paused: !mb.paused })}><Icon name="pause" />{mb.paused ? 'Resume reading' : 'Pause reading'}</button>}
        {mb.sync_state === 'active' && <Link className="button" href="/mail/unmatched">Unmatched mail</Link>}
        <label className="small" style={{ display: 'inline-flex', gap: 8, alignItems: 'center' }}>Daily attachment limit
          <input className="input" style={{ inlineSize: 90 }} inputMode="numeric" defaultValue={mb.daily_cap} onBlur={(e) => {
            const n = Number(e.target.value);
            if (Number.isInteger(n) && n > 0 && n !== mb.daily_cap) post(`/mailboxes/${mb.id}/limits`, { daily_cap: n });
          }} />
        </label>
        {imap && <Link className="button" href="/mail/connect">Mailbox settings</Link>}
        <button className="button danger" onClick={() => post(`/mailboxes/${mb.id}/disconnect`, {})}>Disconnect</button>
      </div>
      {microsoft && <p className="small muted" style={{ margin: 0 }}>Disconnecting deletes MARSA&apos;s sign-in for this mailbox. To remove MARSA&apos;s access in Microsoft as well: work or school accounts at myapps.microsoft.com (app permissions), personal accounts at account.live.com/consent/Manage.</p>}
      {imap && <p className="small muted" style={{ margin: 0 }}>Disconnecting deletes the app password from MARSA. To revoke it as well, delete it in your mail provider (Zoho: Zoho Accounts → Security → App passwords).</p>}
      {err && <p className="form-error" role="alert">{err}</p>}
    </div>
  );
}

export { connect as connectGoogle, connectMicrosoft };
