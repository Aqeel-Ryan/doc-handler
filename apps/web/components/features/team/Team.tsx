'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';
import { StatusPill } from '@/components/ui';

export interface TeamData {
  users: Array<{ id: string; email: string; display_name: string; role: string; department: string | null; company_department_id: string | null; department_name: string | null; shipment_scope: 'all' | 'assigned'; status: string; email_verified_at: string | null; last_seen_at: string | null; capabilities?: string[] }>;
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
  const [copied, setCopied] = useState(false);
  return (
    <div className="copy-link" role="status">
      <label className="visually-hidden" htmlFor={`copy-${label}`}>{label}</label>
      <input id={`copy-${label}`} className="input" readOnly value={value} onFocus={(e) => e.target.select()} />
      <button type="button" className="button" onClick={async () => { await navigator.clipboard.writeText(value); setCopied(true); }}>{copied ? 'Copied' : 'Copy'}</button>
    </div>
  );
}

export function InviteForm({ roles, departments, functions }: { roles: TeamData['roles']; departments: TeamData['company_departments']; functions: TeamData['departments'] }) {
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
        <label className="field"><span>Their email</span><input className="input" name="email" type="email" autoComplete="off" /></label>
        <label className="field"><span>Role</span>
          <select className="input" value={role} onChange={(e) => setRole(e.target.value)}>
            {roles.map((r) => <option key={r.role} value={r.role}>{r.label}</option>)}
          </select>
        </label>
      </div>
      {desc && <p className="secondary" style={{ margin: 0 }}>{desc}</p>}
      {role === 'staff' && (
        <label className="field"><span>Department</span>
          <select className="input" value={department} onChange={(e) => setDepartment(e.target.value)}>
            {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
          <span className="small muted">Covers {departments.find((d) => d.id === department)?.functions.map((f) => functions.find((x) => x.department === f)?.label ?? f).join(', ')}. They see only the jobs of that work.</span>
        </label>
      )}
      {err && <p className="form-error" role="alert" style={{ margin: 0 }}>{err}</p>}
      <div><button className="button primary" type="submit">Make an invite link</button></div>
      {link && (
        <div className="notice ok" style={{ display: 'grid', gap: 8 }}>
          <span>Copy this link and send it to {link.email} yourself. It works once and for 7 days. MARSA does not email it.</span>
          <CopyLink label="Invite link" value={link.url} />
        </div>
      )}
    </form>
  );
}

export function UserRow({ u, roles, departments, isSelf }: { u: TeamData['users'][number]; roles: TeamData['roles']; departments: TeamData['company_departments']; isSelf: boolean }) {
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
      <td><b>{u.display_name}</b>{isSelf && <span className="muted"> (you)</span>}<div className="small muted">{u.email}</div>
        {u.email_verified_at ? <span className="small muted">Email verified</span> : <span className="small muted">Email not verified yet</span>}
        {err && <div className="form-error" role="alert">{err}</div>}</td>
      <td>
        <label className="visually-hidden" htmlFor={`role-${u.id}`}>Role for {u.display_name}</label>
        <select id={`role-${u.id}`} className="input" value={u.role} disabled={!active} onChange={(e) => patch({ role: e.target.value })}>
          {roles.map((r) => <option key={r.role} value={r.role}>{r.label}</option>)}
        </select>
        {u.role !== 'customs_declarant' && (
          <label className="small" style={{ display: 'flex', gap: 6, alignItems: 'center', marginBlockStart: 6 }}>
            <input type="checkbox" checked={!!u.capabilities?.includes('declarant')} disabled={!active} onChange={(e) => patch({ can_declare: e.target.checked })} />
            Can record declarations as filed
          </label>
        )}
        {u.role !== 'owner' && (
          <label className="small" style={{ display: 'flex', gap: 6, alignItems: 'center', marginBlockStart: 6 }}>
            <input type="checkbox" data-testid="officer-toggle" checked={!!u.capabilities?.includes('sanctions_officer')} disabled={!active} onChange={(e) => patch({ can_release_sanctions: e.target.checked })} />
            Can release sanctions hits
          </label>
        )}
      </td>
      <td>
        <label className="visually-hidden" htmlFor={`dept-${u.id}`}>Department for {u.display_name}</label>
        <select id={`dept-${u.id}`} className="input" value={u.company_department_id ?? ''} disabled={!active} onChange={(e) => patch({ department_id: e.target.value || null })}>
          <option value="">{['owner', 'manager', 'viewer'].includes(u.role) ? 'All departments' : 'Not assigned'}</option>
          {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
        </select>
      </td>
      <td>
        <label className="visually-hidden" htmlFor={`scope-${u.id}`}>Shipments {u.display_name} sees</label>
        <select id={`scope-${u.id}`} className="input" value={u.shipment_scope} disabled={!active} onChange={(e) => patch({ shipment_scope: e.target.value })}>
          <option value="all">Every shipment</option>
          <option value="assigned">Only shipments they are on</option>
        </select>
      </td>
      <td>{active ? <StatusPill tone="ok">Active</StatusPill> : <StatusPill tone="neutral" icon="pause">Deactivated</StatusPill>}</td>
      <td style={{ textAlign: 'end' }}>
        <button className="button" type="button" onClick={() => patch({ status: active ? 'deactivated' : 'active' })}>{active ? 'Deactivate' : 'Reactivate'}</button>
      </td>
    </tr>
  );
}

export function RevokeInvite({ id }: { id: string }) {
  const router = useRouter();
  return <button className="button" type="button" onClick={async () => { await apiFetch(`/team/invites/${id}/revoke`, { method: 'POST' }); router.refresh(); }}>Cancel invite</button>;
}

export function ServiceLogins({ services, grantable }: { services: TeamData['services']; grantable: string[] }) {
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
          <thead><tr><th>Name</th><th>Can</th><th>Status</th><th><span className="visually-hidden">Actions</span></th></tr></thead>
          <tbody>
            {services.map((s) => (
              <tr key={s.id}>
                <td className="mono">service: {s.name}</td>
                <td className="small">{s.permissions.join(', ')}</td>
                <td>{s.revoked_at ? <StatusPill tone="neutral" icon="pause">Revoked</StatusPill> : <StatusPill tone="ok">Active</StatusPill>}</td>
                <td style={{ textAlign: 'end' }}>
                  {!s.revoked_at && (
                    <span className="actions" style={{ justifyContent: 'flex-end' }}>
                      <button className="button" type="button" onClick={async () => { const b = await post(`/team/service-accounts/${s.id}/rotate`); if (b) setToken({ name: s.name, token: b.token }); }}>New secret</button>
                      <button className="button danger" type="button" onClick={() => post(`/team/service-accounts/${s.id}/revoke`)}>Revoke</button>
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
        <label className="field"><span>New service login name</span><input className="input" name="name" placeholder="for example upload-bot" pattern="[a-z0-9][a-z0-9-]{1,40}" /></label>
        <fieldset style={{ border: 0, padding: 0, margin: 0 }}>
          <legend className="field-label">It may</legend>
          {grantable.map((p) => <label key={p} className="check-row"><input type="checkbox" name="perm" value={p} defaultChecked={p === 'shipment.view'} />{p}</label>)}
        </fieldset>
        <div><button className="button" type="submit">Create service login</button></div>
      </form>
      {err && <p className="form-error" role="alert">{err}</p>}
      {token && (
        <div className="notice ok" style={{ display: 'grid', gap: 8 }}>
          <span>Secret for service: {token.name}. It is shown only now. Store it in the integration&apos;s settings.</span>
          <CopyLink label="Service secret" value={token.token} />
        </div>
      )}
    </div>
  );
}
