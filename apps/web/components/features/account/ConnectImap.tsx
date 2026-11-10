'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';
import type { ImapPreset, MailStatus } from '@/lib/types';
import { Icon } from '@/components/ui';

type Security = 'tls' | 'starttls';
interface Settings { imap_host: string; imap_port: number; imap_security: Security; smtp_host: string; smtp_port: number; smtp_security: Security; username: string }
interface Detection { kind: 'microsoft' | 'google' | 'zoho' | 'other' | 'unknown'; message: string | null; preset: string | null; zoho_region: string | null; settings: Settings | null; source: string | null; check_domains: string[] }

const SOURCE: Record<string, string> = { preset: 'Zoho\'s published settings', autoconfig: 'your mail provider\'s own settings file', ispdb: 'Mozilla\'s database of mail providers', srv: 'your domain\'s DNS records' };
const blank: Settings = { imap_host: '', imap_port: 993, imap_security: 'tls', smtp_host: '', smtp_port: 465, smtp_security: 'tls', username: '' };

/**
 * Connect a mailbox with an app password: Zoho presets, or any IMAP/SMTP host. Every value stays
 * editable. The password is sent once to MARSA's server, which tests it and stores it encrypted; it is
 * never shown again.
 */
export function ConnectImap({ s }: { s: MailStatus }) {
  const router = useRouter();
  const existing = s.mailbox?.provider === 'imap' ? s.mailbox : null;
  const [email, setEmail] = useState(existing?.address ?? '');
  const [preset, setPreset] = useState<string>(existing?.preset ?? 'zoho_personal');
  const [v, setV] = useState<Settings>(existing ? {
    imap_host: existing.imap_host ?? '', imap_port: existing.imap_port ?? 993, imap_security: existing.imap_security ?? 'tls',
    smtp_host: existing.smtp_host ?? '', smtp_port: existing.smtp_port ?? 465, smtp_security: existing.smtp_security ?? 'tls', username: existing.username ?? existing.address,
  } : { ...blank, ...s.imap_presets[0]?.settings });
  const [found, setFound] = useState<Detection | null>(null);
  const [checking, setChecking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<{ text: string; reason?: string } | null>(null);
  const [userTouched, setUserTouched] = useState(!!existing); // the username follows the address until edited
  const set = (k: keyof Settings, val: string | number) => setV((x) => ({ ...x, [k]: val }));

  function choose(p: ImapPreset, address = email) {
    setPreset(p.id);
    setV((x) => ({ ...(p.settings ? { ...x, ...p.settings } : { ...x, imap_host: '', smtp_host: '' }), username: x.username || address }));
  }

  async function detect(address: string) {
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(address)) return;
    setChecking(true);
    const r = await apiFetch('/mail/imap/detect', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: address }) });
    setChecking(false);
    if (!r.ok) return;
    const d = (await r.json()) as Detection;
    setFound(d);
    if (d.message) return;
    const p = s.imap_presets.find((x) => x.id === d.preset);
    if (p) choose(p, address);
    if (d.settings) setV((x) => ({ ...d.settings!, username: userTouched ? x.username : d.settings!.username || address }));
    else if (!userTouched) setV((x) => ({ ...x, username: address }));
  }

  const blocked = !!found?.message;
  const zoho = preset.startsWith('zoho');

  return (
    <div className="grid-2">
      <form className="card card-pad form-stack" noValidate onSubmit={async (e) => {
        e.preventDefault();
        setErr(null);
        const f = new FormData(e.currentTarget);
        const password = String(f.get('app_password') ?? '');
        if (!existing && !password) return setErr({ text: 'Enter the app password.' });
        if (!v.imap_host || !v.smtp_host) return setErr({ text: 'Fill in the IMAP and SMTP server names.' });
        setBusy(true);
        const r = await apiFetch('/mail/imap/connect', {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ email, preset, ...v, imap_port: Number(v.imap_port), smtp_port: Number(v.smtp_port), ...(password ? { password } : {}) }),
        });
        setBusy(false);
        if (!r.ok) {
          const b = await r.clone().json().catch(() => null);
          return setErr({ text: await errorText(r), reason: b?.reason });
        }
        router.push(existing ? '/account#mailbox' : '/mail/preview');
        router.refresh();
      }}>
        <div className="field">
          <label className="field-label" htmlFor="mail-address">Email address</label>
          <input id="mail-address" className="input" type="email" autoComplete="email" value={email} required
            onChange={(e) => { const a = e.target.value; setEmail(a); setFound(null); if (!userTouched) setV((x) => ({ ...x, username: a.trim() })); }} onBlur={(e) => detect(e.target.value.trim())} readOnly={!!existing} />
          {checking && <span className="hint-text" role="status">Checking where this mailbox is…</span>}
        </div>

        {blocked ? (
          <div className="notice" role="alert" style={{ margin: 0 }}>
            {found!.message}
            {(found!.kind === 'google' || found!.kind === 'microsoft') && <div style={{ marginBlockStart: 8 }}><Link href="/account#mailbox">Back to your account</Link></div>}
          </div>
        ) : (
          <>
            <fieldset className="field" style={{ border: 0, padding: 0, margin: 0 }}>
              <legend className="field-label" style={{ marginBlockEnd: 6 }}>Your mail provider</legend>
              {s.imap_presets.map((p) => (
                <label key={p.id} className="check-row">
                  <input type="radio" name="preset" checked={preset === p.id} onChange={() => choose(p)} />
                  <span>{p.label}</span>
                </label>
              ))}
              {found?.kind === 'zoho' && found.zoho_region && found.zoho_region !== 'zoho.com' && (
                <p className="notice info" style={{ margin: 0 }}>Your mail is in Zoho&apos;s {found.zoho_region} data centre. Copy the server names from Zoho (see the steps).</p>
              )}
            </fieldset>

            {found?.source && found.source !== 'preset' && (
              <p className="notice info" style={{ margin: 0 }}>
                These settings come from {SOURCE[found.source] ?? found.source}. Check them before you connect.
                {found.check_domains.length > 0 && <> The servers are on <b>{found.check_domains.join(', ')}</b>, not on your own domain: make sure that is your mail provider.</>}
              </p>
            )}
            {found?.kind === 'other' && !found.settings && <p className="notice info" style={{ margin: 0 }}>No server settings were found for this address. Copy them from your mail provider&apos;s help pages.</p>}

            <div className="server-grid">
              <div className="field">
                <label className="field-label" htmlFor="imap-host">IMAP server (reading)</label>
                <input id="imap-host" className="input" value={v.imap_host} onChange={(e) => set('imap_host', e.target.value.trim())} autoCapitalize="off" spellCheck={false} />
              </div>
              <div className="field">
                <label className="field-label" htmlFor="imap-port">Port</label>
                <input id="imap-port" className="input" inputMode="numeric" value={v.imap_port} onChange={(e) => set('imap_port', Number(e.target.value.replace(/\D/g, '')) || 0)} />
              </div>
              <div className="field">
                <label className="field-label" htmlFor="imap-sec">Encryption</label>
                <select id="imap-sec" className="input" value={v.imap_security} onChange={(e) => set('imap_security', e.target.value)}>
                  <option value="tls">SSL/TLS</option><option value="starttls">STARTTLS</option>
                </select>
              </div>
              <div className="field">
                <label className="field-label" htmlFor="smtp-host">SMTP server (sending)</label>
                <input id="smtp-host" className="input" value={v.smtp_host} onChange={(e) => set('smtp_host', e.target.value.trim())} autoCapitalize="off" spellCheck={false} />
              </div>
              <div className="field">
                <label className="field-label" htmlFor="smtp-port">Port</label>
                <input id="smtp-port" className="input" inputMode="numeric" value={v.smtp_port} onChange={(e) => {
                  const port = Number(e.target.value.replace(/\D/g, '')) || 0;
                  setV((x) => ({ ...x, smtp_port: port, smtp_security: port === 587 ? 'starttls' : port === 465 ? 'tls' : x.smtp_security }));
                }} />
              </div>
              <div className="field">
                <label className="field-label" htmlFor="smtp-sec">Encryption</label>
                <select id="smtp-sec" className="input" value={v.smtp_security} onChange={(e) => set('smtp_security', e.target.value)}>
                  <option value="tls">SSL/TLS</option><option value="starttls">STARTTLS</option>
                </select>
              </div>
            </div>
            {zoho && <p className="hint-text secondary" style={{ margin: 0, fontSize: 14 }}>Zoho sends on port 465 (SSL/TLS) or 587 (STARTTLS). Both work.</p>}

            <div className="field">
              <label className="field-label" htmlFor="mail-username">Username</label>
              <input id="mail-username" className="input" value={v.username} onChange={(e) => { setUserTouched(true); set('username', e.target.value.trim()); }} autoComplete="username" autoCapitalize="off" spellCheck={false} />
              <span className="hint-text">Usually your full email address.</span>
            </div>
            <div>
              <AppPassword optional={!!existing} />
            </div>

            {err && (
              <div className="form-error" role="alert">
                {err.text}
                {err.reason === 'auth' && zoho && <> In Zoho, an app password is needed if you use two-factor sign-in.</>}
              </div>
            )}
            <div className="actions">
              <button className="button primary" type="submit" disabled={busy || !email}><Icon name="mail" />{busy ? 'Testing the connection…' : 'Test connection'}</button>
              <Link className="button" href="/account#mailbox">Cancel</Link>
            </div>
            <p className="secondary small" style={{ margin: 0 }}>Test connection signs in and opens your inbox read-only. Nothing is read or stored until you press Start on the next screen.</p>
          </>
        )}
      </form>

      <aside className="card card-pad form-stack" aria-labelledby="zoho-steps">
        <h2 id="zoho-steps" className="card-title" style={{ margin: 0 }}>Zoho Mail: before you connect</h2>
        <ol className="steps-list">
          <li><b>Turn on IMAP.</b> In Zoho Mail open Settings → Mail Accounts → your address → IMAP, tick <b>IMAP Access</b>, and save.</li>
          <li><b>Create an app password</b> if you use two-factor sign-in (or sign in with Google, Apple or your company&apos;s login): Zoho Accounts → Security → App Passwords → Generate New Password. Call it &ldquo;MARSA&rdquo; and paste it here without spaces (Zoho shows it only once). Your normal password does not work then.</li>
          <li><b>In a company account,</b> your administrator&apos;s email policy must allow IMAP. If Test connection says to ask your administrator, that is what to ask for.</li>
          <li><b>Another Zoho region</b> (for example zoho.eu or zoho.in): copy the server names from Zoho: Settings → Mail Accounts → your address → <b>Server Configuration Details</b>.</li>
        </ol>
        <h2 className="card-title" style={{ margin: 0 }}>What MARSA does with it</h2>
        <ul className="steps-list">
          <li>Reads your inbox without marking anything read, moving or deleting it.</li>
          <li>Keeps the sender, recipients, date, subject and attachments of mail about your shipments, never the text.</li>
          <li>Sends only after you allow it, and only when you press <b>Send now</b> on one message.</li>
          <li>Your app password is stored encrypted and never shown again. Disconnecting deletes it.</li>
        </ul>
      </aside>
    </div>
  );
}

function AppPassword({ optional }: { optional: boolean }) {
  const [show, setShow] = useState(false);
  return (
    <div className="field">
      <label className="field-label" htmlFor="app_password">App password</label>
      <div style={{ position: 'relative' }}>
        <input id="app_password" className="input" name="app_password" type={show ? 'text' : 'password'} autoComplete="off" spellCheck={false}
          placeholder={optional ? 'Leave empty to keep the saved one' : undefined} aria-describedby="app-password-hint" style={{ paddingInlineEnd: 84 }} />
        <button type="button" className="button field-toggle" onClick={() => setShow(!show)} aria-pressed={show}
          style={{ position: 'absolute', insetInlineEnd: 6, insetBlockStart: 0, minBlockSize: 44 }}>{show ? 'Hide' : 'Show'}</button>
      </div>
      <span id="app-password-hint" className="hint-text">Stored encrypted. MARSA never shows it again.</span>
    </div>
  );
}
