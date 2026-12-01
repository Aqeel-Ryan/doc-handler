'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';
import { fmtInZone } from '@/lib/format';
import type { MailStatus } from '@/lib/types';
import { Icon, StatusPill } from '@/components/ui';
import { T, useTr } from '@/components/T';

async function connect(purpose: 'read' | 'send', setErr: (s: string) => void) {
  const r = await apiFetch('/mail/google/connect', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ purpose }) });
  if (!r.ok) return setErr(await errorText(r));
  window.location.href = (await r.json()).url; // Google's own sign-in page: MARSA never sees your Google password
}

async function connectMicrosoft(setErr: (s: string) => void, purpose: 'read' | 'send' = 'read') {
  const r = await apiFetch('/mail/microsoft/connect', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ purpose }) });
  if (!r.ok) return setErr(await errorText(r));
  window.location.href = (await r.json()).url; // Microsoft's own sign-in page: MARSA never sees your Microsoft password
}

/** Account → Email. Read-only by default; sending is a separate step with its own consent (Google, Outlook and IMAP). */
export function Mailbox({ s }: { s: MailStatus }) {
  const tr = useTr();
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
      <p className="secondary" style={{ margin: 0 }}><T>Mail on Zoho, or another provider that gives you an app password (IMAP)? Connect it with that app password instead.</T></p>
      <div><Link className="button" href="/mail/connect"><Icon name="mail" /><T>Connect Zoho or another mailbox</T></Link></div>
    </div>
  );

  if (!mb) {
    const anyOAuth = s.configured || s.microsoft_configured;
    return (
      <div className="form-stack">
        <p className="secondary" style={{ margin: 0 }}><T>Connect your Google or Outlook mailbox so MARSA can find mail about your shipments and add the attachments. You sign in on Google&apos;s or Microsoft&apos;s own page; MARSA never sees your password. MARSA only reads; it never deletes, moves or marks your mail.</T></p>
        {anyOAuth && <p className="notice info" style={{ margin: 0 }}>{s.notice}</p>}
        <div className="actions">
          {s.configured
            ? <button className="button primary" onClick={() => connect('read', setErr)}><Icon name="mail" /><T>Connect Google</T></button>
            : <><button className="button" disabled aria-describedby="google-not-set-up"><Icon name="mail" /><T>Connect Google</T></button><StatusPill tone="neutral"><T>Not set up yet</T></StatusPill></>}
          {s.microsoft_configured
            ? <button className="button primary" onClick={() => connectMicrosoft(setErr)}><Icon name="mail" /><T>Connect Outlook</T></button>
            : <><button className="button" disabled aria-describedby="microsoft-not-set-up"><Icon name="mail" /><T>Connect Outlook</T></button><StatusPill tone="neutral"><T>Not set up yet</T></StatusPill></>}
        </div>
        {!s.configured && <p id="google-not-set-up" className="secondary" style={{ margin: 0 }}><T>Google sign-in has not been set up for MARSA yet (missing:</T> {s.missing.join(', ')}).</p>}
        {!s.microsoft_configured && <p id="microsoft-not-set-up" className="secondary" style={{ margin: 0 }}><T>Microsoft sign-in has not been set up for MARSA yet (missing:</T> {s.microsoft_missing.join(', ')}).</p>}
        {!anyOAuth && <p className="secondary" style={{ margin: 0 }}><T>You can still drop saved emails (.eml or .msg) on a shipment.</T></p>}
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
        <div className="actions"><b>{mb.address}</b><StatusPill tone="neutral"><T>Not set up yet</T></StatusPill></div>
        <p className="secondary" style={{ margin: 0 }}>{name} <T>sign-in is not set up for MARSA right now (missing:</T> {missing.join(', ')}<T>), so this mailbox is not read. You can still drop saved emails (.eml or .msg) on a shipment.</T></p>
      </div>
    );
  }
  return (
    <div className="form-stack">
      <div className="actions">
        <b>{mb.address}</b>
        {mb.status === 'reconnect_needed' ? <StatusPill tone="need"><T>Reconnect needed</T></StatusPill>
          : mb.paused ? <StatusPill tone="neutral" icon="pause"><T>Paused</T></StatusPill>
          : mb.sync_state === 'preview' ? <StatusPill tone="wait"><T>Connected · not reading yet</T></StatusPill>
          : <StatusPill tone="ok"><T>Reading new mail</T></StatusPill>}
      </div>
      {mb.status === 'reconnect_needed' && imap && (
        <div className="notice" role="alert" style={{ margin: 0 }}>
          {mb.last_error ?? tr('The mail server did not accept the sign-in.')} <T>Nothing is read until it works again.</T>
          <div className="actions" style={{ marginBlockStart: 8 }}>
            <button className="button primary" disabled={busy} onClick={() => post(`/mailboxes/${mb.id}/retest`, {})}>{busy ? tr('Trying…') : tr('Try again')}</button>
            <Link className="button" href="/mail/connect"><T>Change settings or app password</T></Link>
          </div>
        </div>
      )}
      {mb.status === 'reconnect_needed' && microsoft && (
        <div className="notice" role="alert" style={{ margin: 0 }}>
          <T>Microsoft asked you to sign in again (for example after a password change, or if access was withdrawn in your Microsoft account). Nothing is read until you reconnect.</T>
          <div style={{ marginBlockStart: 8 }}><button className="button primary" onClick={() => connectMicrosoft(setErr)}><T>Reconnect</T></button></div>
        </div>
      )}
      {mb.status === 'reconnect_needed' && mb.provider === 'google' && (
        <div className="notice" role="alert" style={{ margin: 0 }}>
          <T>Google asked you to sign in again (while MARSA&apos;s Google app is in testing, this happens about once a week). Nothing is read until you reconnect.</T>
          <div style={{ marginBlockStart: 8 }}><button className="button primary" onClick={() => connect('read', setErr)}><T>Reconnect</T></button></div>
        </div>
      )}
      {mb.status === 'connected' && mb.sync_state === 'preview' && (
        <p style={{ margin: 0 }}><T>Nothing has been read or stored yet.</T> <Link href="/mail/preview"><T>See what MARSA would link, then start</T></Link>.</p>
      )}
      {mb.sync_state === 'active' && (
        <dl className="confirm-grid" style={{ gridTemplateColumns: '180px 1fr' }}>
          <dt><T>Reading mail from</T></dt><dd>{mb.window_start ? fmtInZone(mb.window_start) : '—'}</dd>
          <dt><T>Last checked</T></dt><dd>{mb.last_sync_at ? fmtInZone(mb.last_sync_at) : tr('not yet')}</dd>
          <dt><T>Attachments today</T></dt><dd>{mb.daily_count} <T>of</T> {mb.daily_cap}</dd>
          {mb.last_error && <><dt><T>Note</T></dt><dd>{mb.last_error}</dd></>}
        </dl>
      )}
      <p className="notice info" style={{ margin: 0 }}>{s.notice}</p>
      {mb.status === 'connected' && (
        <div className="form-stack" style={{ borderBlockStart: '1px solid var(--hairline)', paddingBlockStart: 14 }}>
          <b><T>Sending</T></b>
          {!mb.send_allowed ? (
            <>
              <p className="secondary" style={{ margin: 0 }}><T>MARSA can only read this mailbox. If you allow it, you can send a message MARSA wrote from this mailbox, one at a time, after you read it and press Send. MARSA never sends by itself.</T></p>
              <div>{imap
                ? <button className="button" disabled={busy} onClick={() => post(`/mailboxes/${mb.id}/allow-send`, {})}><Icon name="send" />{busy ? tr('Checking the sending server…') : tr('Allow MARSA to send from this mailbox')}</button>
                : <button className="button" onClick={() => (microsoft ? connectMicrosoft(setErr, 'send') : connect('send', setErr))}><Icon name="send" /><T>Allow MARSA to send from this mailbox</T></button>}</div>
            </>
          ) : (
            <>
              <div className="actions">
                {mb.send_paused ? <StatusPill tone="neutral" icon="pause"><T>Sending paused</T></StatusPill> : <StatusPill tone="ok"><T>Sending allowed</T></StatusPill>}
                <span className="small muted"><T>Up to</T> {mb.hourly_send_cap} <T>messages an hour</T></span>
                <button className="button" onClick={() => post(`/mailboxes/${mb.id}/send-pause`, { paused: !mb.send_paused })}><Icon name="pause" />{mb.send_paused ? tr('Resume sending') : tr('Pause sending')}</button>
              </div>
              {imap && (
                <label className="check-row">
                  <input type="checkbox" checked={mb.save_sent_copy} onChange={(e) => post(`/mailboxes/${mb.id}/sent-copy`, { save_sent_copy: e.target.checked })} />
                  <span><T>Save a copy in Sent</T>{mb.sent_folder ? <> <T>(your &ldquo;</T>{mb.sent_folder}<T>&rdquo; folder)</T></> : null}
                    <span className="small muted" style={{ display: 'block' }}><T>Turn this off if your mail server already keeps a copy of what MARSA sends, so it does not show twice.</T></span></span>
                </label>
              )}
            </>
          )}
        </div>
      )}
      <div className="actions">
        {mb.sync_state === 'active' && <button className="button" onClick={() => post(`/mailboxes/${mb.id}/pause`, { paused: !mb.paused })}><Icon name="pause" />{mb.paused ? tr('Resume reading') : tr('Pause reading')}</button>}
        {mb.sync_state === 'active' && <Link className="button" href="/mail/unmatched"><T>Unmatched mail</T></Link>}
        <label className="small" style={{ display: 'inline-flex', gap: 8, alignItems: 'center' }}><T>Daily attachment limit</T>
          <input className="input" style={{ inlineSize: 90 }} inputMode="numeric" defaultValue={mb.daily_cap} onBlur={(e) => {
            const n = Number(e.target.value);
            if (Number.isInteger(n) && n > 0 && n !== mb.daily_cap) post(`/mailboxes/${mb.id}/limits`, { daily_cap: n });
          }} />
        </label>
        {imap && <Link className="button" href="/mail/connect"><T>Mailbox settings</T></Link>}
        <button className="button danger" onClick={() => post(`/mailboxes/${mb.id}/disconnect`, {})}><T>Disconnect</T></button>
      </div>
      {microsoft && <p className="small muted" style={{ margin: 0 }}><T>Disconnecting deletes MARSA&apos;s sign-in for this mailbox. To remove MARSA&apos;s access in Microsoft as well: work or school accounts at myapps.microsoft.com (app permissions), personal accounts at account.live.com/consent/Manage.</T></p>}
      {imap && <p className="small muted" style={{ margin: 0 }}><T>Disconnecting deletes the app password from MARSA. To revoke it as well, delete it in your mail provider (Zoho: Zoho Accounts → Security → App passwords).</T></p>}
      {err && <p className="form-error" role="alert">{err}</p>}
    </div>
  );
}

export { connect as connectGoogle, connectMicrosoft };
