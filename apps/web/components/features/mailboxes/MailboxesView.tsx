'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch, errorText, json } from '@/lib/client';
import type { Mailbox } from '@/lib/types';
import { Card, Icon, Latin, StatusPill, type Tone } from '@/components/ui';
import { T, useTr } from '@/components/T';
import { ConsentPanel } from './ConsentPanel';

/** The Admin sees the list (address, kind, status: never mail, cards or rows), connects the common mailbox and may pause or disconnect any; a coordinator connects and runs their own personal mailbox. */
export function MailboxesView({ boxes, meId, isAdmin, commonAddress }: { boxes: Mailbox[]; meId: string; isAdmin: boolean; commonAddress: string | null }) {
  const tr = useTr();
  const common = boxes.find((b) => b.kind === 'common' && b.status !== 'disconnected');
  const mine = boxes.filter((b) => b.kind === 'personal' && b.userId === meId && b.status !== 'disconnected');
  return (
    <div className="stack">
      <Card as="section" className="section-card" aria-labelledby="m-list">
        <h2 id="m-list"><T>Connected mailboxes</T></h2>
        {boxes.length === 0 ? <p className="muted" style={{ margin: 0 }}><T>No mailbox is connected yet.</T></p> : (
          <div className="table-wrap">
            <table className="stack-table" aria-label={tr('Mailboxes')} data-testid="mailbox-table">
              <thead><tr><th><T>Address</T></th><th><T>Kind</T></th><th><T>Status</T></th><th><T>Whose</T></th><th><span className="visually-hidden"><T>Actions</T></span></th></tr></thead>
              <tbody>{boxes.map((b) => <BoxRow key={b.id} b={b} mine={b.userId === meId} isAdmin={isAdmin} />)}</tbody>
            </table>
          </div>
        )}
        {!isAdmin && !common && <p className="muted" style={{ margin: 0 }}><T>No common mailbox is connected yet. The Admin connects it.</T></p>}
      </Card>

      <Card as="section" className="section-card" aria-labelledby="m-privacy" data-testid="mail-privacy">
        <h2 id="m-privacy"><T>What Spot reads, keeps and shows</T></h2>
        <p style={{ margin: 0 }}><b><T>Read:</T></b> <T>After you press Start reading, the mail that arrives in that mailbox, and older mail only as far back as you choose (at most 7 days): sender, subject, text and attachments. Where AI reading is switched on, text and attachments may be sent to an AI model (Anthropic’s Claude) to be read.</T></p>
        <p style={{ margin: 0 }}><b><T>Kept:</T></b> <T>For each mail: sender, subject, time and what became of it, with a short reason. The full text of customer mail is not stored; short sentences that support a value are (300 characters at most each), on the RFQ the mail became or belongs to, with the details read from it. A freight partner’s reply to a price request is kept with its text and files.</T></p>
        <p style={{ margin: 0 }}><b><T>Common mailbox, who sees it:</T></b> <T>The coordinators see its mail in their inbox exactly as it is, and a mail that looks like an RFQ but could not be read is marked as a Possible RFQ. The Admin sees only that it exists and its status.</T></p>
        <p style={{ margin: 0 }}><b><T>Your own mailbox, who sees it:</T></b> <T>Only you. Nobody else sees its mail or opens it: not a colleague, not the Owner, not a manager, not the Admin. If a Possible RFQ waits for a person longer than the company’s unclaimed time, you are alerted once. An RFQ made from a mail is seen like any other RFQ.</T></p>
      </Card>

      {!isAdmin && (
        <Card as="section" className="section-card" aria-labelledby="m-mine">
          <h2 id="m-mine"><T>Connect your own mailbox</T></h2>
          <p className="lead">{mine.length > 0 ? <T>You can have one personal mailbox. To use a different one, disconnect this one first. To fix this one, reconnect it.</T> : <T>Connect the mailbox you work from. Requests that arrive in it become RFQs assigned to you.</T>}</p>
          <Connect kind="personal" haveOne={mine.some((b) => b.status === 'connected')} />
        </Card>
      )}

      {isAdmin && (
        <Card as="section" className="section-card" aria-labelledby="m-common">
          <h2 id="m-common"><T>Common mailbox</T></h2>
          <p className="lead"><T>The shared address customers write to. Spot only reads it and never sends from it. Requests in it wait, unassigned, until a coordinator takes them.</T></p>
          {commonAddress && <p style={{ margin: 0 }}><T>Address set under Integrations:</T> <Latin>{commonAddress}</Latin></p>}
          {common ? <p style={{ margin: 0 }}><StatusPill tone="ok"><T>Connected</T></StatusPill> <Latin>{common.address}</Latin></p> : <Connect kind="common" />}
        </Card>
      )}
    </div>
  );
}

function BoxRow({ b, mine, isAdmin }: { b: Mailbox; mine: boolean; isAdmin: boolean }) {
  const tr = useTr();
  const router = useRouter();
  const [err, setErr] = useState<string | null>(null);
  const [lookback, setLookback] = useState(0);
  const run = async (path: string, init: RequestInit) => {
    setErr(null);
    const r = await apiFetch(path, init);
    if (!r.ok) return setErr(await errorText(r));
    router.refresh();
  };
  const status: { tone: Tone; text: string } = b.status === 'connected' ? (b.paused ? { tone: 'wait', text: tr('Paused') } : { tone: 'ok', text: tr('Connected') })
    : b.status === 'reconnect_needed' ? { tone: 'need', text: tr('Needs reconnecting') } : { tone: 'neutral', text: tr('Disconnected') };
  const canAct = (mine || isAdmin) && b.status !== 'disconnected';
  // starting to read (and resuming) is the mailbox's own person's for a personal one, the Admin's for the common one; the Admin may pause or disconnect a colleague's
  const mayStart = b.kind === 'personal' ? mine : isAdmin;
  return (
    <tr>
      <td data-label={tr('Address')}><Latin>{b.address}</Latin><div className="small muted">{b.provider === 'imap' ? <T>IMAP</T> : b.provider === 'google' ? <T>Google</T> : <T>Microsoft</T>}</div></td>
      <td data-label={tr('Kind')}>{b.kind === 'common' ? tr('Common, read only') : tr('Personal')}</td>
      <td data-label={tr('Status')}><StatusPill tone={status.tone}>{status.text}</StatusPill>{b.statusReason && <div className="small muted"><Latin>{b.statusReason}</Latin></div>}</td>
      <td data-label={tr('Owner')}><Latin>{b.ownerName ?? ''}</Latin></td>
      <td className="action-col">
        {canAct && b.status === 'connected' && (
          <div style={{ marginBlockEnd: 8 }}>
            {b.syncState === 'active'
              ? <p className="small muted" style={{ margin: 0 }} data-testid="reading-on"><T>Spot is reading new mail in this mailbox.</T></p>
              : !mayStart
              ? <p className="small muted" style={{ margin: 0, maxInlineSize: 280 }} data-testid="reading-not-yours"><T vars={{ name: b.ownerName ?? '' }}>{'Spot is not reading this mailbox. Only {name} can start reading it.'}</T></p>
              : <>
                  <p className="small muted" style={{ margin: '0 0 6px', maxInlineSize: 280 }}><T>Spot is not reading this mailbox yet. Start reading and mail that arrives from now on becomes RFQs, or a Possible RFQ for you to look at. Mail older than your choice below is never read. Old mail follows every normal rule, and nothing is ever sent.</T></p>
                  <label className="field" style={{ margin: '0 0 6px', maxInlineSize: 280 }}><span><T>Also read older mail</T></span>
                    <select className="input" name="lookback" value={lookback} onChange={(e) => setLookback(Number(e.target.value))}>
                      <option value={0}>{tr('No, only mail that arrives from now')}</option><option value={1}>{tr('Mail of the last day')}</option><option value={3}>{tr('Mail of the last 3 days')}</option><option value={7}>{tr('Mail of the last 7 days')}</option>
                    </select>
                  </label>
                  <p className="small muted" style={{ margin: '0 0 6px', maxInlineSize: 280 }} data-testid="lookback-note"><T>MARSA reads mail from the last 1, 3 or 7 days when you press Start reading. A Possible RFQ keeps its mark for 14 days from when MARSA took the mail in, so older mail that is read now starts its 14 days now, not on the day it was sent.</T></p>
                  <button className="button small primary" type="button" data-testid="start-reading" onClick={() => run(`/mailboxes/${encodeURIComponent(b.id)}/reading`, json('POST', { lookbackDays: lookback }))}>{tr('Start reading')}</button>
                </>}
            {b.lastError && <p className="small muted" style={{ margin: '6px 0 0' }}><Latin>{b.lastError}</Latin></p>}
          </div>
        )}
        {canAct && (
          <div className="row-wrap">
            {b.paused && !mayStart && <span className="small muted" data-testid="resume-not-yours"><T vars={{ name: b.ownerName ?? '' }}>{'Only {name} can resume it.'}</T></span>}
            {(!b.paused || mayStart) && <button className="button small" type="button" data-testid="mailbox-pause" onClick={() => run(`/mailboxes/${encodeURIComponent(b.id)}/pause`, json('POST', { paused: !b.paused }))}>{b.paused ? tr('Resume') : tr('Pause')}</button>}
            <button className="button small danger" type="button" onClick={() => { if (confirm(tr('Disconnect {address}? Spot stops reading it.', { address: b.address }))) void run(`/mailboxes/${encodeURIComponent(b.id)}`, { method: 'DELETE' }); }}>{tr('Disconnect')}</button>
          </div>
        )}
        {b.kind === 'personal' && mine && b.status !== 'disconnected' && (
          <div style={{ marginBlockStart: 8 }}>
            <p className="small muted" style={{ margin: '0 0 6px', maxInlineSize: 280 }}>{b.sendAllowed ? <T>Spot may send from this mailbox, only when you press send.</T> : <T>Spot reads this mailbox but does not send from it.</T>}</p>
            <button className="button small" type="button" onClick={() => run(`/mailboxes/${encodeURIComponent(b.id)}/allow-send`, json('POST', { allowed: !b.sendAllowed }))}>{b.sendAllowed ? tr('Stop allowing sending') : tr('Allow sending from this mailbox')}</button>
          </div>
        )}
        {b.status === 'connected' && (
          <div style={{ marginBlockStart: 8, maxInlineSize: 360 }} data-testid="manage-status" data-tier={b.kind === 'common' ? 'read' : b.tier ?? 'read'}>
            {b.kind === 'common'
              ? <p className="small muted" style={{ margin: 0 }} data-testid="manage-common"><T>MARSA only reads the common mailbox. It never changes or sends from it.</T></p>
              : mine
              ? <ConsentPanel box={{ id: b.id, provider: b.provider, address: b.address, tier: b.tier ?? 'read' }} onChanged={() => router.refresh()} />
              : <p className="small muted" style={{ margin: 0 }} data-testid="manage-admin">{b.tier === 'manage' ? <T>MARSA may manage this mailbox.</T> : <T>MARSA can only read this mailbox.</T>} <T>Only the mailbox’s person can allow this.</T></p>}
          </div>
        )}
        {err && <p className="form-error" role="alert" style={{ margin: '6px 0 0' }}>{err}</p>}
      </td>
    </tr>
  );
}

/** Google and Microsoft sign in elsewhere and come back; IMAP is a form (a mail server address, a login). */
function Connect({ kind, haveOne = false }: { kind: 'personal' | 'common'; haveOne?: boolean }) {
  const tr = useTr();
  const [err, setErr] = useState<string | null>(null);
  async function oauth(p: 'google' | 'microsoft') {
    setErr(null);
    // One personal mailbox per person: say so here, as the server would, instead of sending the person to a sign-in page that ends in a refusal.
    if (haveOne) return setErr(tr('You already have a mailbox connected. Disconnect it first.'));
    const r = await apiFetch(`/mailboxes/${p}/start?kind=${kind}`);
    if (!r.ok) return setErr(await errorText(r));
    const b = (await r.json()) as { url: string };
    window.location.href = b.url;
  }
  return (
    <div className="stack">
      <div className="row-wrap">
        <button className="button" type="button" onClick={() => oauth('google')}><Icon name="mail" /><T>Connect Google</T></button>
        <button className="button" type="button" onClick={() => oauth('microsoft')}><Icon name="mail" /><T>Connect Microsoft</T></button>
      </div>
      {err && <p className="form-error" role="alert" style={{ margin: 0 }}>{err}</p>}
      <details className="disclosure" data-testid={`imap-${kind}`}>
        <summary>{tr('Connect another mailbox (IMAP)')}</summary>
        <ImapForm kind={kind} />
      </details>
    </div>
  );
}

function ImapForm({ kind }: { kind: 'personal' | 'common' }) {
  const tr = useTr();
  const router = useRouter();
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const g = (k: string) => String(f.get(k) ?? '').trim();
    if (!g('address') || !g('password') || !g('imapHost')) return setErr(tr('Enter the address, the password and the incoming mail server.'));
    setBusy(true); setErr(null); setDone(null);
    const body: Record<string, unknown> = {
      kind, address: g('address').toLowerCase(), username: g('username') || undefined, password: g('password'),
      imapHost: g('imapHost'), imapPort: Number(g('imapPort') || 993), imapSecurity: g('imapSecurity') || 'tls',
    };
    if (kind === 'personal' && g('smtpHost')) { body.smtpHost = g('smtpHost'); body.smtpPort = Number(g('smtpPort') || 465); body.smtpSecurity = g('smtpSecurity') || 'tls'; }
    const r = await apiFetch('/mailboxes/imap', json('POST', body));
    setBusy(false);
    if (!r.ok) return setErr(await errorText(r));
    setDone(tr('Connected.'));
    router.refresh();
  }
  return (
    <form className="form-stack" style={{ marginBlockStart: 12 }} onSubmit={submit} noValidate>
      <div className="note-box" data-testid="imap-note"><Icon name="info" size={18} /><span><T>This mailbox does not tell us who really sent a mail, so mail from inside your company will go to a person.</T></span></div>
      <label className="field"><span><T>Mailbox address</T></span><input className="input" name="address" type="email" dir="ltr" autoComplete="off" /></label>
      <label className="field"><span><T>Login name (if it is not the address)</T></span><input className="input" name="username" dir="ltr" autoComplete="off" /></label>
      <label className="field"><span><T>Password or app password</T></span><input className="input" name="password" type="password" dir="ltr" autoComplete="new-password" /></label>
      <div className="server-grid">
        <label className="field"><span><T>Incoming server</T></span><input className="input" name="imapHost" dir="ltr" placeholder={tr('imap.example.com')} /></label>
        <label className="field"><span><T>Port</T></span><input className="input" name="imapPort" inputMode="numeric" dir="ltr" defaultValue="993" /></label>
        <label className="field"><span><T>Encryption</T></span><select className="input" name="imapSecurity" defaultValue="tls"><option value="tls">{tr('SSL/TLS')}</option><option value="starttls">{tr('STARTTLS')}</option></select></label>
      </div>
      {kind === 'personal' ? (
        <div className="server-grid">
          <label className="field"><span><T>Outgoing server</T></span><input className="input" name="smtpHost" dir="ltr" placeholder={tr('smtp.example.com')} /></label>
          <label className="field"><span><T>Port</T></span><input className="input" name="smtpPort" inputMode="numeric" dir="ltr" defaultValue="465" /></label>
          <label className="field"><span><T>Encryption</T></span><select className="input" name="smtpSecurity" defaultValue="tls"><option value="tls">{tr('SSL/TLS')}</option><option value="starttls">{tr('STARTTLS')}</option></select></label>
        </div>
      ) : <p className="small muted" style={{ margin: 0 }}><T>A common mailbox is only read, so it needs no outgoing server.</T></p>}
      {err && <p className="form-error" role="alert" style={{ margin: 0 }}>{err}</p>}
      {done && <p className="status-line ok" role="status" style={{ margin: 0 }}><Icon name="check" size={18} />{done}</p>}
      <div><button className="button primary" type="submit" disabled={busy}>{busy ? tr('Testing the connection…') : tr('Connect mailbox')}</button></div>
    </form>
  );
}
