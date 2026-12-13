'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch, errorText, json } from '@/lib/client';
import type { Role, Team, TeamUser } from '@/lib/types';
import { Card, Icon, Latin, StatusPill } from '@/components/ui';
import { T, useTr, useTrD } from '@/components/T';
import { ROLE_NAME } from '@/lib/roles';

/** The Admin's people page: invitations (all four roles), who is also a coordinator, the Managers switch and who manages whom, deactivation. Nobody else opens it. */
export function TeamView({ team, meId }: { team: Team; meId: string }) {
  const tr = useTr();
  const managers = team.users.filter((u) => u.role === 'manager' && u.status === 'active');
  const on = team.managersEnabled === true;
  return (
    <div className="stack">
      {team.suggestSecondAdmin && (
        <div className="note-box" data-testid="second-admin-hint" role="note"><Icon name="info" /><span><T>Add a second Admin so someone can always get in. Optional.</T></span></div>
      )}
      {team.suggestSecondOwner && (
        <div className="note-box" data-testid="second-owner-hint" role="note"><Icon name="info" /><span><T>Add a second Owner so someone can always get in. Optional.</T></span></div>
      )}
      <InviteBox />
      {team.invites.length > 0 && <PendingInvites invites={team.invites} />}
      <ManagersSwitch on={on} />
      <div className="data-table">
        <div className="table-wrap">
          <table className="stack-table" aria-label={tr('Team')} data-testid="team-table">
            <thead><tr>
              <th><T>Name</T></th><th><T>Email</T></th><th><T>Role</T></th><th><T>Also a coordinator</T></th>{on && <th><T>Manager</T></th>}<th><T>Handle</T></th><th><T>Status</T></th>
            </tr></thead>
            <tbody>{team.users.map((u) => <UserRow key={u.id} u={u} isMe={u.id === meId} managers={managers} managersOn={on} />)}</tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

/** The Managers switch (off to start with). Switched off, nobody can be given a manager and a manager sees only that Managers is off. */
function ManagersSwitch({ on }: { on: boolean }) {
  const tr = useTr();
  const router = useRouter();
  const [err, setErr] = useState<string | null>(null);
  async function flip(v: boolean) {
    setErr(null);
    const r = await apiFetch('/settings/system', json('PATCH', { managersEnabled: v })).catch(() => null);
    if (!r || !r.ok) return setErr(r ? await errorText(r) : tr('The service is not answering. Try again in a moment.'));
    router.refresh();
  }
  return (
    <Card as="section" className="section-card" aria-labelledby="t-mgr" data-testid="managers-switch">
      <h2 id="t-mgr"><T>Managers</T></h2>
      <p className="lead"><T>Optional. A manager reads the RFQs of the coordinators they manage, with cost and margin, and approves the margin of each quotation. Give each coordinator one manager, or none.</T></p>
      <label className="switch-row">
        <span className="switch"><input type="checkbox" name="managersEnabled" role="switch" checked={on} onChange={(e) => void flip(e.target.checked)} /><i /></span>
        <span className="switch-text"><b>{tr('Managers are switched on')}</b></span>
      </label>
      {err && <p className="form-error" role="alert" style={{ margin: 0 }}>{err}</p>}
    </Card>
  );
}

function InviteBox() {
  const tr = useTr();
  const trd = useTrD();
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<Role>('coordinator');
  const [also, setAlso] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [link, setLink] = useState<string | null>(null);
  const [mailed, setMailed] = useState(false);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  async function create(e: React.FormEvent) {
    e.preventDefault();
    if (!email.trim()) return setErr(tr('Type the email address of the person you are inviting.'));
    setBusy(true); setErr(null); setLink(null); setMailed(false); setCopied(false);
    const r = await apiFetch('/team/invites', json('POST', { email: email.trim(), role, ...(role === 'owner' && also ? { alsoCoordinator: true } : {}) }));
    setBusy(false);
    if (!r.ok) return setErr(await errorText(r));
    const b = (await r.json()) as { token?: string; emailSent?: boolean };
    if (b.emailSent) setMailed(true);   // the link went to the invited address; it is not shown here
    else if (b.token) setLink(`${window.location.origin}/invite/${b.token}`);   // no system email on this server (or it refused): the Admin passes the link on by hand
    setEmail('');
    router.refresh();
  }
  async function copy() {
    if (!link) return;
    try { await navigator.clipboard.writeText(link); } catch { /* the field is selectable as a fallback */ }
    setCopied(true);
  }
  return (
    <Card as="section" className="section-card" aria-labelledby="t-inv">
      <h2 id="t-inv"><T>Invite someone</T></h2>
      <form className="inline-form" onSubmit={create} noValidate>
        <label className="field"><span><T>Email</T></span><input className="input" type="email" name="inviteEmail" dir="ltr" value={email} onChange={(e) => setEmail(e.target.value)} placeholder={tr('name@yourcompany.com')} /></label>
        <label className="field" style={{ flex: '0 1 200px' }}><span><T>Role</T></span>
          <select className="input" name="inviteRole" value={role} onChange={(e) => setRole(e.target.value as Role)}>
            {(['coordinator', 'manager', 'owner', 'admin'] as Role[]).map((r) => <option key={r} value={r}>{trd(ROLE_NAME[r])}</option>)}
          </select>
        </label>
        {role === 'owner' && <label className="check-row"><input type="checkbox" name="inviteAlso" checked={also} onChange={(e) => setAlso(e.target.checked)} /><span><T>Also a coordinator (works RFQs like one)</T></span></label>}
        <button className="button primary" type="submit" disabled={busy}><Icon name="plus" /><T>Create invite link</T></button>
      </form>
      {err && <p className="form-error" role="alert" style={{ margin: 0 }}>{err}</p>}
      {mailed && <p role="status" style={{ margin: 0 }} data-testid="invite-emailed"><T>We emailed the sign-up link to that address. It works once and runs out in 7 days.</T></p>}
      {link && (
        <div className="stack" data-testid="invite-result">
          <p style={{ margin: 0 }}><T>The link could not be emailed (the system email is not set up, or it was refused). Send this link to them yourself. It works once and runs out in 7 days.</T></p>
          <div className="copy-link">
            <input className="input" readOnly dir="ltr" value={link} aria-label={tr('Invite link')} data-testid="invite-link" onFocus={(e) => e.currentTarget.select()} />
            <button className="button" type="button" onClick={copy}><Icon name={copied ? 'check' : 'copy'} />{copied ? tr('Copied') : tr('Copy link')}</button>
          </div>
        </div>
      )}
    </Card>
  );
}

function PendingInvites({ invites }: { invites: Team['invites'] }) {
  const tr = useTr();
  const trd = useTrD();
  const router = useRouter();
  const [err, setErr] = useState<string | null>(null);
  return (
    <Card as="section" className="section-card" aria-labelledby="t-pend">
      <h2 id="t-pend"><T>Invites waiting</T></h2>
      <ul className="people-list">
        {invites.map((i) => (
          <li key={i.id}>
            <span><Latin>{i.email}</Latin> <StatusPill tone="wait" icon="clock">{trd(ROLE_NAME[i.role])}{i.alsoCoordinator ? ` · ${tr('Coordinator')}` : ''}</StatusPill></span>
            <button className="button small" type="button" onClick={async () => {
              setErr(null);
              const r = await apiFetch(`/team/invites/${encodeURIComponent(i.id)}`, { method: 'DELETE' });
              if (!r.ok) return setErr(await errorText(r));
              router.refresh();
            }}><T>Cancel invite</T></button>
          </li>
        ))}
      </ul>
      {err && <p className="form-error" role="alert" style={{ margin: 0 }}>{err}</p>}
    </Card>
  );
}

function UserRow({ u, isMe, managers, managersOn }: { u: TeamUser; isMe: boolean; managers: TeamUser[]; managersOn: boolean }) {
  const tr = useTr();
  const trd = useTrD();
  const router = useRouter();
  const [handle, setHandle] = useState(u.handle ?? '');
  const [err, setErr] = useState<string | null>(null);
  const active = u.status === 'active';
  async function patch(body: Record<string, unknown>) {
    setErr(null);
    const r = await apiFetch(`/team/users/${encodeURIComponent(u.id)}`, json('PATCH', body));
    if (!r.ok) {
      if (r.status === 409) return setErr(u.role === 'admin' ? tr('The last Admin cannot be changed or turned off.') : tr('The last Owner cannot be changed or turned off.'));
      return setErr(await errorText(r));
    }
    router.refresh();
  }
  const [cleared, setCleared] = useState(false);
  const [reset, setReset] = useState<'closed' | 'ask' | 'done'>('closed');
  const resettable = !isMe && active && (u.role === 'coordinator' || u.role === 'manager');
  async function resetMfa(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const password = String(f.get('adminPassword') ?? '');
    if (!password) return setErr(tr('Enter your own password.'));
    setErr(null);
    const r = await apiFetch(`/team/users/${encodeURIComponent(u.id)}/reset-mfa`, json('POST', { password, code: String(f.get('adminCode') ?? '').trim() }));
    if (!r.ok) return setErr(await errorText(r));
    setReset('done');
  }
  async function clearLimits() {
    setErr(null); setCleared(false);
    const r = await apiFetch(`/team/users/${encodeURIComponent(u.id)}/clear-sign-in-limits`, json('POST', {}));
    if (!r.ok) return setErr(await errorText(r));
    setCleared(true);
  }
  async function setManager(managerId: string) {
    setErr(null);
    const r = await apiFetch(`/team/users/${encodeURIComponent(u.id)}/manager`, json('PUT', { managerId: managerId || null }));
    if (!r.ok) return setErr(await errorText(r));
    router.refresh();
  }
  return (
    <tr>
      <td data-label={tr('Name')}><b dir="auto">{u.displayName}</b>{isMe && <> <span className="muted small"><T>(you)</T></span></>}</td>
      <td data-label={tr('Email')}><Latin>{u.email}</Latin></td>
      <td data-label={tr('Role')}>
        <select className="input" aria-label={tr('Role of {name}', { name: u.displayName })} value={u.role} onChange={(e) => patch({ role: e.target.value })}>
          {(['coordinator', 'manager', 'owner', 'admin'] as Role[]).map((r) => <option key={r} value={r}>{trd(ROLE_NAME[r])}</option>)}
        </select>
      </td>
      <td data-label={tr('Also a coordinator')}>
        {u.role === 'owner' ? (
          <label className="switch-row" style={{ minBlockSize: 0 }}>
            <span className="switch"><input type="checkbox" role="switch" aria-label={tr('{name} is also a coordinator', { name: u.displayName })} checked={u.alsoCoordinator} onChange={(e) => patch({ alsoCoordinator: e.target.checked })} /><i /></span>
          </label>
        ) : <span className="muted">{'—'}</span>}
      </td>
      {managersOn && (
        <td data-label={tr('Manager')}>
          {u.role === 'coordinator' ? (
            <select className="input" aria-label={tr('Manager of {name}', { name: u.displayName })} value={u.managerId ?? ''} onChange={(e) => void setManager(e.target.value)}>
              <option value="">{tr('None')}</option>
              {managers.map((m) => <option key={m.id} value={m.id}>{m.displayName}</option>)}
            </select>
          ) : <span className="muted">{'—'}</span>}
        </td>
      )}
      <td data-label={tr('Handle')}>
        <div className="inline-form" style={{ flexWrap: 'nowrap' }}>
          <input className="input" aria-label={tr('Handle of {name}', { name: u.displayName })} dir="ltr" value={handle} onChange={(e) => setHandle(e.target.value.toLowerCase())} style={{ minInlineSize: 110 }} />
          {handle !== (u.handle ?? '') && <button className="button small" type="button" onClick={() => patch({ handle })}><T>Save</T></button>}
        </div>
      </td>
      <td data-label={tr('Status')}>
        <div className="row-wrap">
          <StatusPill tone={active ? 'ok' : 'neutral'} icon={active ? 'check' : 'ban'}>{active ? tr('Active') : tr('Turned off')}</StatusPill>
          {!isMe && <button className="button small" type="button" onClick={() => patch({ status: active ? 'deactivated' : 'active' })}>{active ? tr('Turn off') : tr('Turn on')}</button>}
          {active && <button className="button small" type="button" data-testid="clear-sign-in-limits" onClick={() => void clearLimits()}>{tr('Clear sign-in limits')}</button>}
          {cleared && <span className="muted small" role="status" data-testid="limits-cleared"><T>Sign-in limits cleared.</T></span>}
          {resettable && reset === 'closed' && <button className="button small" type="button" data-testid="reset-mfa" onClick={() => setReset('ask')}>{tr('Reset two-step sign-in')}</button>}
          {reset === 'done' && <span className="muted small" role="status" data-testid="mfa-reset-done"><T>Two-step sign-in reset. They were signed out and can set it up again.</T></span>}
        </div>
        {reset === 'ask' && (
          <form className="form-stack" noValidate onSubmit={resetMfa} data-testid="reset-mfa-form" style={{ marginBlockStart: 8 }}>
            <p className="muted small" style={{ margin: 0 }}><T>Use this when the person lost their phone and their recovery codes. Give your own password, and a current code from your authenticator app if you use two-step sign-in.</T></p>
            <label className="field"><span><T>Your password</T></span><input className="input" name="adminPassword" type="password" autoComplete="current-password" dir="ltr" /></label>
            <label className="field"><span><T>Your code (if you use two-step sign-in)</T></span><input className="input" name="adminCode" inputMode="numeric" autoComplete="one-time-code" dir="ltr" /></label>
            <div className="row-actions"><button className="button primary small" type="submit"><T>Reset their two-step sign-in</T></button><button className="button small" type="button" onClick={() => setReset('closed')}><T>Cancel</T></button></div>
          </form>
        )}
        {active && <p className="muted small" style={{ margin: '6px 0 0' }}><T>Turning someone off gives their open RFQs back to unassigned.</T></p>}
        {err && <p className="form-error" role="alert" style={{ margin: '6px 0 0' }}>{err}</p>}
      </td>
    </tr>
  );
}
