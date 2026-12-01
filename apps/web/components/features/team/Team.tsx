'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';
import { StatusPill } from '@/components/ui';
import { T, useTr, useTrD, TD } from '@/components/T';

export interface TeamData {
  users: Array<{ needs_modules?: Array<{ module: string; label: string }>; id: string; email: string; display_name: string; role: string; department: string | null; company_department_id: string | null; department_name: string | null; shipment_scope: 'all' | 'assigned'; status: string; email_verified_at: string | null; last_seen_at: string | null; capabilities?: string[] }>;
  invites: Array<{ id: string; email: string; role: string; department: string | null; department_name: string | null; expires_at: string }>;
  /** The company's own departments, and the functions each covers. */
  company_departments: Array<{ id: string; name: string; functions: string[]; people: number; invites: number }>;
  departments: Array<{ department: string; label: string; owns: string }>;
  services: Array<{ id: string; name: string; permissions: string[]; created_at: string; rotated_at: string | null; revoked_at: string | null }>;
  roles: Array<{ role: string; label: string; description: string }>;
  matrix: Array<{ permission: string; grants: Record<string, string> }>;
  service_permissions: string[];
}

function CopyLink({ label, value }: { label: string; value: string }) {
  const tr = useTr();
  const [copied, setCopied] = useState(false);
  return (
    <div className="copy-link" role="status">
      <label className="visually-hidden" htmlFor={`copy-${label}`}>{label}</label>
      <input id={`copy-${label}`} className="input" readOnly value={value} onFocus={(e) => e.target.select()} />
      <button type="button" className="button" onClick={async () => { await navigator.clipboard.writeText(value); setCopied(true); }}>{copied ? tr('Copied') : tr('Copy')}</button>
    </div>
  );
}

export function InviteForm({ roles, departments, functions }: { roles: TeamData['roles']; departments: TeamData['company_departments']; functions: TeamData['departments'] }) {
  const tr = useTr();
  const trd = useTrD();
  const router = useRouter();
  const [role, setRole] = useState('staff');
  const [department, setDepartment] = useState(departments[0]?.id ?? '');
  const [err, setErr] = useState<string | null>(null);
  const [link, setLink] = useState<{ url: string; email: string } | null>(null);
  const desc = roles.find((r) => r.role === role)?.description;
  return (
    <form className="form-stack" noValidate onSubmit={async (e) => {
      e.preventDefault();
      const email = String(new FormData(e.currentTarget).get('email') ?? '').trim();
      if (!email) return setErr('Enter their email.');
      setErr(null);
      const r = await apiFetch('/team/invites', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, role, department_id: role === 'staff' ? department : null }) });
      if (!r.ok) return setErr(await errorText(r));
      const b = await r.json();
      setLink({ url: `${window.location.origin}/invite/${b.token}`, email: b.email });
      router.refresh();
    }}>
      <div className="grid-2">
        <label className="field"><span><T>Their email</T></span><input className="input" name="email" type="email" autoComplete="off" /></label>
        <label className="field"><span><T>Role</T></span>
          <select className="input" value={role} onChange={(e) => setRole(e.target.value)}>
            {roles.map((r) => <option key={r.role} value={r.role}>{trd(r.label)}</option>)}
          </select>
        </label>
      </div>
      {desc && <p className="secondary" style={{ margin: 0 }}><TD>{desc}</TD></p>}
      {role === 'staff' && (
        <label className="field"><span><T>Department</T></span>
          <select className="input" value={department} onChange={(e) => setDepartment(e.target.value)}>
            {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
          <span className="small muted"><T>Covers</T> {departments.find((d) => d.id === department)?.functions.map((f) => functions.find((x) => x.department === f)?.label ?? f).join(', ')}<T>. They see only the jobs of that work.</T></span>
        </label>
      )}
      {err && <p className="form-error" role="alert" style={{ margin: 0 }}>{err}</p>}
      <div><button className="button primary" type="submit"><T>Make an invite link</T></button></div>
      {link && (
        <div className="notice ok" style={{ display: 'grid', gap: 8 }}>
          <span><T>Copy this link and send it to</T> {link.email} <T>yourself. It works once and for 7 days. MARSA does not email it.</T></span>
          <CopyLink label={tr('Invite link')} value={link.url} />
        </div>
      )}
    </form>
  );
}

export function UserRow({ u, roles, departments, isSelf }: { u: TeamData['users'][number]; roles: TeamData['roles']; departments: TeamData['company_departments']; isSelf: boolean }) {
  const tr = useTr();
  const trd = useTrD();
  const router = useRouter();
  const [err, setErr] = useState<string | null>(null);
  async function patch(body: Record<string, string | boolean | null>) {
    setErr(null);
    const r = await apiFetch(`/team/users/${u.id}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    if (!r.ok) setErr(await errorText(r));
    router.refresh();
  }
  const active = u.status === 'active';
  return (
    <tr>
      <td><b>{u.display_name}</b>{isSelf && <span className="muted"> <T>(you)</T></span>}<div className="small muted">{u.email}</div>
        {u.email_verified_at ? <span className="small muted"><T>Email verified</T></span> : <span className="small muted"><T>Email not verified yet</T></span>}
        {(u.needs_modules ?? []).map((m) => <div key={m.module} className="small" data-testid="needs-module" data-module={m.module}><b>{tr('Needs the {module} module, which is off', { module: m.label })}</b></div>)}
        {err && <div className="form-error" role="alert">{err}</div>}</td>
      <td>
        <label className="visually-hidden" htmlFor={`role-${u.id}`}><T>Role for</T> {u.display_name}</label>
        <select id={`role-${u.id}`} className="input" value={u.role} disabled={!active} onChange={(e) => patch({ role: e.target.value })}>
          {roles.map((r) => <option key={r.role} value={r.role}>{trd(r.label)}</option>)}
        </select>
        {u.role !== 'customs_declarant' && (
          <label className="small" style={{ display: 'flex', gap: 6, alignItems: 'center', marginBlockStart: 6 }}>
            <input type="checkbox" checked={!!u.capabilities?.includes('declarant')} disabled={!active} onChange={(e) => patch({ can_declare: e.target.checked })} />
            <T>Can record declarations as filed</T>
          </label>
        )}
        {u.role !== 'owner' && (
          <label className="small" style={{ display: 'flex', gap: 6, alignItems: 'center', marginBlockStart: 6 }}>
            <input type="checkbox" data-testid="officer-toggle" checked={!!u.capabilities?.includes('sanctions_officer')} disabled={!active} onChange={(e) => patch({ can_release_sanctions: e.target.checked })} />
            <T>Can release sanctions hits</T>
          </label>
        )}
      </td>
      <td>
        <label className="visually-hidden" htmlFor={`dept-${u.id}`}><T>Department for</T> {u.display_name}</label>
        <select id={`dept-${u.id}`} className="input" value={u.company_department_id ?? ''} disabled={!active} onChange={(e) => patch({ department_id: e.target.value || null })}>
          <option value="">{['owner', 'manager', 'viewer'].includes(u.role) ? tr('All departments') : tr('Not assigned')}</option>
          {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
        </select>
      </td>
      <td>
        <label className="visually-hidden" htmlFor={`scope-${u.id}`}><T>Shipments</T> {u.display_name} <T>sees</T></label>
        <select id={`scope-${u.id}`} className="input" value={u.shipment_scope} disabled={!active} onChange={(e) => patch({ shipment_scope: e.target.value })}>
          <option value="all"><T>Every shipment</T></option>
          <option value="assigned"><T>Only shipments they are on</T></option>
        </select>
      </td>
      <td>{active ? <StatusPill tone="ok"><T>Active</T></StatusPill> : <StatusPill tone="neutral" icon="pause"><T>Deactivated</T></StatusPill>}</td>
      <td style={{ textAlign: 'end' }}>
        <button className="button" type="button" onClick={() => patch({ status: active ? 'deactivated' : 'active' })}>{active ? tr('Deactivate') : tr('Reactivate')}</button>
      </td>
    </tr>
  );
}

export function RevokeInvite({ id }: { id: string }) {
  const router = useRouter();
  return <button className="button" type="button" onClick={async () => { await apiFetch(`/team/invites/${id}/revoke`, { method: 'POST' }); router.refresh(); }}><T>Cancel invite</T></button>;
}

export function ServiceLogins({ services, grantable }: { services: TeamData['services']; grantable: string[] }) {
  const tr = useTr();
  const router = useRouter();
  const [token, setToken] = useState<{ name: string; token: string } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  async function post(path: string, body?: unknown) {
    setErr(null);
    const r = await apiFetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) });
    if (!r.ok) { setErr(await errorText(r)); return null; }
    router.refresh();
    return r.json();
  }
  return (
    <div className="form-stack">
      {services.length > 0 && (
        <div className="table-wrap"><table>
          <thead><tr><th><T>Name</T></th><th><T>Can</T></th><th><T>Status</T></th><th><span className="visually-hidden"><T>Actions</T></span></th></tr></thead>
          <tbody>
            {services.map((s) => (
              <tr key={s.id}>
                <td className="mono"><T>service:</T> {s.name}</td>
                <td className="small">{s.permissions.join(', ')}</td>
                <td>{s.revoked_at ? <StatusPill tone="neutral" icon="pause"><T>Revoked</T></StatusPill> : <StatusPill tone="ok"><T>Active</T></StatusPill>}</td>
                <td style={{ textAlign: 'end' }}>
                  {!s.revoked_at && (
                    <span className="actions" style={{ justifyContent: 'flex-end' }}>
                      <button className="button" type="button" onClick={async () => { const b = await post(`/team/service-accounts/${s.id}/rotate`); if (b) setToken({ name: s.name, token: b.token }); }}><T>New secret</T></button>
                      <button className="button danger" type="button" onClick={() => post(`/team/service-accounts/${s.id}/revoke`)}><T>Revoke</T></button>
                    </span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table></div>
      )}
      <form className="form-stack" onSubmit={async (e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        const b = await post('/team/service-accounts', { name: String(f.get('name') ?? '').trim(), permissions: f.getAll('perm').map(String) });
        if (b) setToken({ name: b.name, token: b.token });
      }}>
        <label className="field"><span><T>New service login name</T></span><input className="input" name="name" placeholder={tr('for example upload-bot')} pattern="[a-z0-9][a-z0-9-]{1,40}" /></label>
        <fieldset style={{ border: 0, padding: 0, margin: 0 }}>
          <legend className="field-label"><T>It may</T></legend>
          {grantable.map((p) => <label key={p} className="check-row"><input type="checkbox" name="perm" value={p} defaultChecked={p === 'shipment.view'} />{p}</label>)}
        </fieldset>
        <div><button className="button" type="submit"><T>Create service login</T></button></div>
      </form>
      {err && <p className="form-error" role="alert">{err}</p>}
      {token && (
        <div className="notice ok" style={{ display: 'grid', gap: 8 }}>
          <span><T>Secret for service:</T> {token.name}<T>. It is shown only now. Store it in the integration&apos;s settings.</T></span>
          <CopyLink label={tr('Service secret')} value={token.token} />
        </div>
      )}
    </div>
  );
}
