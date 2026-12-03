'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch, errorText, json } from '@/lib/client';
import type { Role, Team, TeamUser } from '@/lib/types';
import { Card, Icon, Latin, StatusPill } from '@/components/ui';
import { T, useTr } from '@/components/T';

export function TeamView({ team, meId, isOwner }: { team: Team; meId: string; isOwner: boolean }) {
  return (
    <div className="stack">
      {isOwner && team.suggestSecondOwner && (
        <div className="note-box" data-testid="second-owner-hint" role="note"><Icon name="info" /><span><T>Add a second Owner so someone can always get in. Optional.</T></span></div>
      )}
      {isOwner && <InviteBox />}
      {isOwner && team.invites.length > 0 && <PendingInvites invites={team.invites} />}
      <div className="data-table">
        <div className="table-wrap">
          <table className="stack-table" data-testid="team-table">
            <thead><tr>
              <th><T>Name</T></th>{isOwner && <th><T>Email</T></th>}<th><T>Role</T></th><th><T>Handle</T></th><th><T>Sanctions reviewer</T></th><th><T>Status</T></th>
            </tr></thead>
            <tbody>{team.users.map((u) => <UserRow key={u.id} u={u} isOwner={isOwner} isMe={u.id === meId} />)}</tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

function InviteBox() {
  const tr = useTr();
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<Role>('coordinator');
  const [err, setErr] = useState<string | null>(null);
  const [link, setLink] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  async function create(e: React.FormEvent) {
    e.preventDefault();
    if (!email.trim()) return setErr(tr('Type the email address of the person you are inviting.'));
    setBusy(true); setErr(null); setLink(null); setCopied(false);
    const r = await apiFetch('/team/invites', json('POST', { email: email.trim(), role }));
    setBusy(false);
    if (!r.ok) return setErr(await errorText(r));
    const b = (await r.json()) as { token: string };
    setLink(`${window.location.origin}/invite/${b.token}`);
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
            <option value="coordinator">{tr('Coordinator')}</option>
            <option value="owner">{tr('Owner')}</option>
          </select>
        </label>
        <button className="button primary" type="submit" disabled={busy}><Icon name="plus" /><T>Create invite link</T></button>
      </form>
      {err && <p className="form-error" role="alert" style={{ margin: 0 }}>{err}</p>}
      {link && (
        <div className="stack" data-testid="invite-result">
          <p style={{ margin: 0 }}><T>Send this link to them yourself. It works once and runs out in a few days.</T></p>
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
  const router = useRouter();
  const [err, setErr] = useState<string | null>(null);
  return (
    <Card as="section" className="section-card" aria-labelledby="t-pend">
      <h2 id="t-pend"><T>Invites waiting</T></h2>
      <ul className="people-list">
        {invites.map((i) => (
          <li key={i.id}>
            <span><Latin>{i.email}</Latin> <StatusPill tone="wait" icon="clock">{i.role === 'owner' ? tr('Owner') : tr('Coordinator')}</StatusPill></span>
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

function UserRow({ u, isOwner, isMe }: { u: TeamUser; isOwner: boolean; isMe: boolean }) {
  const tr = useTr();
  const router = useRouter();
  const [handle, setHandle] = useState(u.handle ?? '');
  const [err, setErr] = useState<string | null>(null);
  const active = u.status === 'active';
  async function patch(body: Record<string, unknown>) {
    setErr(null);
    const r = await apiFetch(`/team/users/${encodeURIComponent(u.id)}`, json('PATCH', body));
    if (!r.ok) {
      if (r.status === 409) return setErr(tr('The last Owner cannot be changed or turned off.'));
      return setErr(await errorText(r));
    }
    router.refresh();
  }
  return (
    <tr>
      <td data-label={tr('Name')}><b dir="auto">{u.displayName}</b>{isMe && <> <span className="muted small"><T>(you)</T></span></>}</td>
      {isOwner && <td data-label={tr('Email')}><Latin>{u.email}</Latin></td>}
      <td data-label={tr('Role')}>
        {isOwner ? (
          <select className="input" aria-label={tr('Role of {name}', { name: u.displayName })} value={u.role} onChange={(e) => patch({ role: e.target.value })}>
            <option value="coordinator">{tr('Coordinator')}</option>
            <option value="owner">{tr('Owner')}</option>
          </select>
        ) : (u.role === 'owner' ? tr('Owner') : tr('Coordinator'))}
      </td>
      <td data-label={tr('Handle')}>
        {isOwner ? (
          <div className="inline-form" style={{ flexWrap: 'nowrap' }}>
            <input className="input" aria-label={tr('Handle of {name}', { name: u.displayName })} dir="ltr" value={handle} onChange={(e) => setHandle(e.target.value.toLowerCase())} style={{ minInlineSize: 110 }} />
            {handle !== (u.handle ?? '') && <button className="button small" type="button" onClick={() => patch({ handle })}><T>Save</T></button>}
          </div>
        ) : <span dir="ltr">{u.handle ?? ''}</span>}
      </td>
      <td data-label={tr('Sanctions reviewer')}>
        {isOwner ? (
          <label className="switch-row" style={{ minBlockSize: 0 }}>
            <span className="switch"><input type="checkbox" role="switch" aria-label={tr('{name} is a sanctions reviewer', { name: u.displayName })} checked={u.sanctionsReviewer} onChange={(e) => patch({ sanctionsReviewer: e.target.checked })} /><i /></span>
          </label>
        ) : <StatusPill tone={u.sanctionsReviewer ? 'ok' : 'neutral'}>{u.sanctionsReviewer ? tr('Yes') : tr('No')}</StatusPill>}
      </td>
      <td data-label={tr('Status')}>
        <div className="row-wrap">
          <StatusPill tone={active ? 'ok' : 'neutral'} icon={active ? 'check' : 'ban'}>{active ? tr('Active') : tr('Turned off')}</StatusPill>
          {isOwner && !isMe && <button className="button small" type="button" onClick={() => patch({ status: active ? 'deactivated' : 'active' })}>{active ? tr('Turn off') : tr('Turn on')}</button>}
        </div>
        {err && <p className="form-error" role="alert" style={{ margin: '6px 0 0' }}>{err}</p>}
      </td>
    </tr>
  );
}
