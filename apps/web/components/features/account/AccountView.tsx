'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch, errorText, json } from '@/lib/client';
import type { Me } from '@/lib/types';
import { Card, Icon, Latin } from '@/components/ui';
import { PasswordInput } from '@/components/features/auth/PasswordInput';
import { T, useTr, useTrD } from '@/components/T';
import { ROLE_NAME } from '@/lib/roles';

type Msg = { ok: boolean; text: string } | null;
const Line = ({ m }: { m: Msg }) => m ? <p className={`status-line ${m.ok ? 'ok' : 'bad'}`} role={m.ok ? 'status' : 'alert'} style={{ margin: 0 }}><Icon name={m.ok ? 'check' : 'alert'} size={18} />{m.text}</p> : null;

export function AccountView({ me, defaultMargin }: { me: Me; /** The person's own default margin on cost (null: not set); undefined: this person does not work RFQs and has none. */ defaultMargin?: number | null }) {
  return (
    <div className="stack">
      <Profile me={me} />
      {defaultMargin !== undefined && <DefaultMargin initial={defaultMargin} />}
      <Password />
      <TwoStep mfa={me.mfa} />
    </div>
  );
}

function Profile({ me }: { me: Me }) {
  const tr = useTr();
  const trd = useTrD();
  const router = useRouter();
  const [msg, setMsg] = useState<Msg>(null);
  const [busy, setBusy] = useState(false);
  return (
    <Card as="section" className="section-card" aria-labelledby="a-prof">
      <h2 id="a-prof"><T>About you</T></h2>
      <form className="form-stack" noValidate onSubmit={async (e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        const displayName = String(f.get('displayName') ?? '').trim();
        const handle = String(f.get('handle') ?? '').trim().toLowerCase();
        const language = String(f.get('language')) === 'ar' ? 'ar' : 'en';
        if (!displayName) return setMsg({ ok: false, text: tr('Type your name.') });
        setBusy(true); setMsg(null);
        const r = await apiFetch('/me', json('PATCH', { displayName, language, handle: handle || null }));
        setBusy(false);
        if (!r.ok) return setMsg({ ok: false, text: await errorText(r) });
        document.cookie = `lang=${language}; path=/; max-age=31536000; samesite=lax`;
        setMsg({ ok: true, text: tr('Saved') });
        router.refresh();
      }}>
        <p style={{ margin: 0 }}><Latin>{me.user.email}</Latin> <span className="muted">{trd(ROLE_NAME[me.user.role])}</span></p>
        <label className="field"><span><T>Your name</T></span><input className="input" name="displayName" defaultValue={me.user.displayName} dir="auto" /></label>
        <label className="field"><span><T>Language</T></span>
          <select className="input" name="language" defaultValue={me.user.language}><option value="en">{tr('English')}</option><option value="ar">{tr('العربية')}</option></select>
        </label>
        <label className="field"><span><T>Handle</T></span>
          <input className="input" name="handle" dir="ltr" defaultValue={me.user.handle ?? ''} />
          <span className="hint-text"><T>A short name, used to pass an RFQ to you. Lower case letters and numbers.</T></span>
        </label>
        <div className="save-row"><button className="button primary" type="submit" disabled={busy}><T>Save</T></button><Line m={msg} /></div>
      </form>
    </Card>
  );
}

/**
 * "My default margin (%)" (decision 77): the margin on cost this coordinator starts from when nothing is remembered for the customer. It is only ever suggested on "Set the price"; the person confirms the margin on every
 * quotation. Empty means no default.
 */
function DefaultMargin({ initial }: { initial: number | null }) {
  const tr = useTr();
  const router = useRouter();
  const [text, setText] = useState(initial == null ? '' : String(initial));
  const [msg, setMsg] = useState<Msg>(null);
  const [busy, setBusy] = useState(false);
  return (
    <Card as="section" className="section-card" aria-labelledby="a-margin" data-testid="default-margin">
      <h2 id="a-margin"><T>My default margin</T></h2>
      <form className="form-stack" noValidate onSubmit={async (e) => {
        e.preventDefault();
        const raw = text.trim().replace(',', '.');
        const n = raw === '' ? null : Number(raw);
        if (n !== null && (!Number.isFinite(n) || n < 0 || n >= 100)) return setMsg({ ok: false, text: tr('Give your default margin as a number from 0 up to (not including) 100, or leave it empty.') });
        setBusy(true); setMsg(null);
        const r = await apiFetch('/me/default-margin', json('PUT', { marginPct: n }));
        setBusy(false);
        if (!r.ok) return setMsg({ ok: false, text: await errorText(r) });
        setMsg({ ok: true, text: tr('Saved') });
        router.refresh();
      }}>
        <label className="field" style={{ maxInlineSize: 260 }}><span><T>My default margin (%)</T></span>
          <input className="input" name="defaultMargin" type="text" inputMode="decimal" dir="ltr" value={text} onChange={(e) => setText(e.target.value)} data-testid="default-margin-input" />
          <span className="hint-text"><T>The margin on cost you start from when Spot remembers nothing for the customer. It is only suggested: you confirm the margin on every quotation. Leave it empty for no default.</T></span>
        </label>
        <div className="save-row"><button className="button primary" type="submit" disabled={busy}><T>Save</T></button><Line m={msg} /></div>
      </form>
    </Card>
  );
}

function Password() {
  const tr = useTr();
  const [msg, setMsg] = useState<Msg>(null);
  const [busy, setBusy] = useState(false);
  return (
    <Card as="section" className="section-card" aria-labelledby="a-pw">
      <h2 id="a-pw"><T>Password</T></h2>
      <form className="form-stack" noValidate onSubmit={async (e) => {
        e.preventDefault();
        const form = e.currentTarget;
        const f = new FormData(form);
        const current = String(f.get('current') ?? '');
        const next = String(f.get('next') ?? '');
        if (!current || !next) return setMsg({ ok: false, text: tr('Type your current password and a new one.') });
        setBusy(true); setMsg(null);
        const r = await apiFetch('/me/password', json('POST', { current, next }));
        setBusy(false);
        if (!r.ok) return setMsg({ ok: false, text: await errorText(r) });
        form.reset();
        setMsg({ ok: true, text: tr('Password changed') });
      }}>
        <PasswordInput name="current" label={tr('Current password')} autoComplete="current-password" />
        <PasswordInput name="next" label={tr('New password')} autoComplete="new-password" />
        <div className="save-row"><button className="button primary" type="submit" disabled={busy}><T>Change password</T></button><Line m={msg} /></div>
      </form>
    </Card>
  );
}

function TwoStep({ mfa }: { mfa: Me['mfa'] }) {
  const tr = useTr();
  const router = useRouter();
  const [setup, setSetup] = useState<{ secret: string; otpauth: string } | null>(null);
  const [codes, setCodes] = useState<string[] | null>(null);
  const [msg, setMsg] = useState<Msg>(null);
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<Response>, ok: (b: any) => void) => {
    setBusy(true); setMsg(null);
    const r = await fn();
    setBusy(false);
    if (!r.ok) return setMsg({ ok: false, text: await errorText(r) });
    ok(await r.json().catch(() => ({})));
    router.refresh();
  };
  const val = (e: React.FormEvent<HTMLFormElement>, k: string) => String(new FormData(e.currentTarget).get(k) ?? '');

  let body: React.ReactNode;
  if (codes) {
    body = (
      <div className="form-stack">
        <p className="note-box" role="status" style={{ margin: 0 }}><Icon name="check" size={18} /><span><T>Two-step sign-in is on. Save these recovery codes somewhere safe. Each works once if you lose your phone. They are not shown again.</T></span></p>
        <pre className="secret-box" data-testid="recovery-codes" style={{ margin: 0 }}>{codes.join('\n')}</pre>
        <div><button className="button primary" type="button" onClick={() => setCodes(null)}><T>I have saved them</T></button></div>
      </div>
    );
  } else if (mfa.enabled) {
    body = (
      <form className="form-stack" noValidate onSubmit={(e) => {
        e.preventDefault();
        const password = val(e, 'password'), code = val(e, 'code').trim();
        if (!password || !code) return setMsg({ ok: false, text: tr('Type your password and a code.') });
        void run(() => apiFetch('/me/mfa/disable', json('POST', { code, password })), () => setMsg({ ok: true, text: tr('Two-step sign-in is off.') }));
      }}>
        <p style={{ margin: 0 }}><T>On. You are asked for a code from your authenticator app each time you sign in.</T> <span className="muted"><T vars={{ n: mfa.recoveryLeft }}>{'{n} recovery codes left.'}</T></span></p>
        {mfa.requiredByCompany || mfa.requiredForRole ? <p className="note-box" style={{ margin: 0 }}><Icon name="info" size={18} /><span><T>Your company requires two-step sign-in, so it cannot be turned off.</T></span></p> : (
          <>
            <PasswordInput name="password" label={tr('Password (to turn it off)')} autoComplete="current-password" />
            <label className="field"><span><T>Current code or a recovery code</T></span><input className="input" name="code" inputMode="numeric" autoComplete="one-time-code" dir="ltr" /></label>
            <div><button className="button" type="submit" disabled={busy}><T>Turn off</T></button></div>
          </>
        )}
      </form>
    );
  } else if (setup) {
    body = (
      <form className="form-stack" noValidate onSubmit={(e) => {
        e.preventDefault();
        const code = val(e, 'code').trim();
        if (!code) return setMsg({ ok: false, text: tr('Type the 6-digit code.') });
        void run(() => apiFetch('/me/mfa/confirm', json('POST', { code })), (b) => { setSetup(null); setCodes(b.recoveryCodes ?? []); });
      }}>
        <p style={{ margin: 0 }}><T>1. In your authenticator app, add an account and type in this key.</T></p>
        <div className="secret-box" data-testid="mfa-secret">{setup.secret}</div>
        <p className="small muted" style={{ margin: 0 }}><T>Or paste this whole address, if the app asks for one.</T></p>
        <div className="secret-box" data-testid="mfa-otpauth">{setup.otpauth}</div>
        <label className="field"><span><T>2. Type the 6-digit code the app shows</T></span><input className="input" name="code" inputMode="numeric" autoComplete="one-time-code" dir="ltr" autoFocus /></label>
        <div><button className="button primary" type="submit" disabled={busy}><T>Turn on</T></button></div>
      </form>
    );
  } else {
    body = (
      <form className="form-stack" noValidate onSubmit={(e) => {
        e.preventDefault();
        const password = val(e, 'password');
        if (!password) return setMsg({ ok: false, text: tr('Type your password to start.') });
        void run(() => apiFetch('/me/mfa/start', json('POST', { password })), (b) => setSetup({ secret: b.secret, otpauth: b.otpauth }));
      }}>
        <p style={{ margin: 0 }}>{mfa.requiredByCompany || mfa.requiredForRole ? <T>Your company requires two-step sign-in. Set it up to carry on.</T> : <T>Off. It adds a code from your phone to signing in, so a stolen password is not enough.</T>}</p>
        <PasswordInput name="password" label={tr('Your password (to start)')} autoComplete="current-password" />
        <div><button className="button primary" type="submit" disabled={busy}><T>Set up two-step sign-in</T></button></div>
      </form>
    );
  }
  return (
    <Card as="section" className="section-card" aria-labelledby="a-mfa">
      <h2 id="a-mfa"><T>Two-step sign-in</T></h2>
      {body}
      <Line m={msg} />
    </Card>
  );
}
