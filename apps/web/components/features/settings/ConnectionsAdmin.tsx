'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Card } from '@/components/ui';
import { T, useTr } from '@/components/T';
import { apiFetch, errorText } from '@/lib/client';

interface Conn { id: string; name: string; adapter: 'file' | 'rest' | 'cargowise'; settings: Record<string, string>; mapping: { id?: string; list?: string; fields?: Record<string, string> }; auto_approve: string[]; entry_department: string; enabled: boolean; status: string; last_sync_at: string | null; last_error: string | null }
interface Conflict { id: string; reference: string; field: string; current_value: string | null; current_source: string; proposed_value: string | null; proposed_source: string }
interface Out { id: string; reference: string; field_group: string; payload: Record<string, unknown>; error?: string | null; connection: string }
export interface ConnectionsData {
  connections: Conn[]; conflicts: Conflict[]; outbound: { waiting: Out[]; failed: Out[] };
  rules: { groups: string[]; sources: string[]; rules: Record<string, string[]> };
}
const FIELDS = ['customer_name', 'customer_email', 'incoterm', 'direction', 'mode', 'commodity', 'origin_country', 'origin_port', 'destination_country', 'destination_port', 'container_type', 'container_count', 'weight_kg', 'volume_cbm', 'ready_date', 'required_by'];
const empty = { id: '', name: '', adapter: 'rest', url: '', push_url: '', secret_env: '', header: '', query_template: '', push_template: '', map_id: '', map_list: '', rows: [['customer_name', '']] as string[][], entry: 'sales', autoStatus: false };

/**
 * The Owner's connections: set one up with a field mapping and a test run before it is saved, refresh it by hand, settle conflicts between sources, approve (or retry) what MARSA wants to write
 * to the TMS, and say who wins when sources disagree. Secrets are never typed here: settings name an environment variable.
 */
export function ConnectionsAdmin({ data }: { data: ConnectionsData }) {
  const tr = useTr();
  const router = useRouter();
  const [f, setF] = useState(empty);
  const [open, setOpen] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<Array<{ external_id: string | null; fields: Record<string, unknown>; problems: string[] }> | null>(null);
  const [text, setText] = useState<string | undefined>(undefined);
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [rules, setRules] = useState(data.rules.rules);

  const call = async (path: string, method: string, body?: unknown, ok?: string) => {
    setBusy(true); setErr(null); setMsg(null);
    const r = await apiFetch(path, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    setBusy(false);
    if (!r.ok) { setErr(await errorText(r)); return null; }
    if (ok) setMsg(ok);
    router.refresh();
    return r.json().catch(() => ({}));
  };
  const payload = () => ({
    ...(f.id ? { id: f.id } : {}), name: f.name, adapter: f.adapter,
    settings: Object.fromEntries(Object.entries({ url: f.url, push_url: f.push_url, secret_env: f.secret_env, header: f.header, query_template: f.query_template, push_template: f.push_template }).filter(([, v]) => v)),
    mapping: { ...(f.map_id ? { id: f.map_id } : {}), ...(f.map_list ? { list: f.map_list } : {}), fields: Object.fromEntries(f.rows.filter(([a, b]) => a && b)) }, auto_approve: f.autoStatus ? ['status'] : [], entry_department: f.entry,
  });
  const edit = (c: Conn) => { setOpen(true); setPreview(null); setF({ id: c.id, name: c.name, adapter: c.adapter, url: c.settings.url ?? '', push_url: c.settings.push_url ?? '', secret_env: c.settings.secret_env ?? '', header: c.settings.header ?? '', query_template: c.settings.query_template ?? '', push_template: c.settings.push_template ?? '', map_id: c.mapping.id ?? '', map_list: c.mapping.list ?? '', rows: Object.entries(c.mapping.fields ?? {}).length ? Object.entries(c.mapping.fields ?? {}) : [['customer_name', '']], entry: c.entry_department, autoStatus: c.auto_approve.includes('status') }); };
  const save = async () => { const r = await call('/hub/connections', 'POST', payload(), tr('Saved.')); if (r?.id) { setF({ ...f, id: r.id }); } };
  const test = async () => {
    const id = f.id || (await call('/hub/connections', 'POST', payload()))?.id;
    if (!id) return;
    setF((x) => ({ ...x, id })); await call('/hub/connections', 'POST', { ...payload(), id });
    const r = await call(`/hub/connections/${id}/preview`, 'POST', text === undefined ? {} : { text });
    if (r?.records) setPreview(r.records);
  };
  const pickFile = async (file: File | undefined) => setText(file ? await file.text() : undefined);
  const refresh = async (c: Conn) => { const r = await call(`/hub/connections/${c.id}/refresh`, 'POST', c.adapter === 'file' ? { text } : {}); if (r && !r.error) setMsg(tr('{n} record(s) read, {m} new job(s), {k} conflict(s).', { n: r.records, m: r.created, k: r.conflicts })); else if (r?.error) setErr(r.error); };
  const move = (g: string, i: number, d: number) => setRules((r) => { const a = [...r[g]!]; const j = i + d; if (j < 0 || j >= a.length) return r; [a[i], a[j]] = [a[j]!, a[i]!]; return { ...r, [g]: a }; });
  const sourceName = (s: string) => ({ module: tr('MARSA'), tms: tr('Your TMS'), document: tr('Documents'), email: tr('Email'), person: tr('A person') } as Record<string, string>)[s] ?? s;
  const groupName = (g: string) => ({ cargo: tr('Cargo facts'), commercial: tr('Commercial fields'), accounting: tr('Accounting fields'), customs: tr('Customs fields'), status: tr('Status') } as Record<string, string>)[g] ?? g;

  return (
    <div className="stack">
      {msg && <p className="small" role="status" data-testid="hub-msg">{msg}</p>}
      {err && <p className="form-error" role="alert">{err}</p>}
      <Card className="card-pad" data-testid="connections">
        <h2 className="card-title"><T>Your TMS or ERP</T></h2>
        <p className="secondary"><T>A job can arrive from your own system, and what MARSA produces can be written back, always after a person approves it. Passwords and keys are never typed here: name the setting that holds them.</T></p>
        {data.connections.length === 0 && <p className="muted"><T>No connection yet.</T></p>}
        {data.connections.map((c) => (
          <div key={c.id} className="actions" data-testid="connection" data-status={c.status} style={{ flexWrap: 'wrap', borderBlockEnd: '1px solid var(--hairline)', paddingBlock: 8 }}>
            <b dir="auto">{c.name}</b> <span className="muted small">{c.adapter}</span>
            <span className="small">{c.status === 'connected' ? tr('Connected') : c.status === 'error' ? tr('Problem') : tr('Not connected yet')}{c.last_sync_at ? ` · ${new Date(c.last_sync_at).toLocaleString()}` : ''}</span>
            {c.last_error && <span className="form-error small" dir="auto">{c.last_error}</span>}
            {c.adapter === 'file' && <input type="file" accept=".csv,text/csv" onChange={(e) => pickFile(e.target.files?.[0])} aria-label={tr('A CSV file')} data-testid="refresh-file" />}
            <button className="button" disabled={busy} onClick={() => refresh(c)} data-testid="refresh"><T>Refresh from TMS</T></button>
            <button className="button" onClick={() => edit(c)}><T>Edit</T></button>
          </div>
        ))}
        <div className="actions" style={{ marginBlockStart: 12 }}><button className="button" onClick={() => { setOpen(!open); setF(empty); setPreview(null); }} data-testid="new-connection"><T>Add a connection</T></button></div>
        {open && (
          <div className="form-stack" data-testid="connection-form" style={{ marginBlockStart: 12 }}>
            <div className="grid-2">
              <label className="field"><span><T>Name</T></span><input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} data-testid="conn-name" /></label>
              <label className="field"><span><T>Kind</T></span><select className="input" value={f.adapter} onChange={(e) => setF({ ...f, adapter: e.target.value })}><option value="file">{tr('A file (CSV)')}</option><option value="rest">{tr('REST (your own web address)')}</option><option value="cargowise">{tr('CargoWise (XML)')}</option></select></label>
              {f.adapter !== 'file' && <label className="field"><span><T>Address to read from</T></span><input className="input" value={f.url} onChange={(e) => setF({ ...f, url: e.target.value })} dir="ltr" /></label>}
              {f.adapter !== 'file' && <label className="field"><span><T>Address to write to</T></span><input className="input" value={f.push_url} onChange={(e) => setF({ ...f, push_url: e.target.value })} dir="ltr" /></label>}
              {f.adapter !== 'file' && <label className="field"><span><T>Name of the setting that holds the key</T></span><input className="input" value={f.secret_env} onChange={(e) => setF({ ...f, secret_env: e.target.value })} dir="ltr" /></label>}
              <label className="field"><span><T>New jobs start in</T></span><select className="input" value={f.entry} onChange={(e) => setF({ ...f, entry: e.target.value })}>{['sales', 'documentation', 'customs', 'transport', 'accounts'].map((d) => <option key={d} value={d}>{d}</option>)}</select></label>
              <label className="field"><span><T>Where the TMS's own id is</T></span><input className="input" value={f.map_id} onChange={(e) => setF({ ...f, map_id: e.target.value })} dir="ltr" data-testid="map-id" /></label>
              {f.adapter !== 'file' && <label className="field"><span><T>Where the list of records is</T></span><input className="input" value={f.map_list} onChange={(e) => setF({ ...f, map_list: e.target.value })} dir="ltr" /></label>}
            </div>
            {f.adapter === 'cargowise' && <label className="field"><span><T>The query message from your CargoWise test environment</T></span><textarea className="input" rows={3} value={f.query_template} onChange={(e) => setF({ ...f, query_template: e.target.value })} dir="ltr" /></label>}
            <fieldset className="field" style={{ border: 0, padding: 0 }}>
              <legend><T>Which of their fields fills which of ours</T></legend>
              {f.rows.map((r, i) => (
                <div key={i} className="actions">
                  <select className="input" value={r[0]} onChange={(e) => setF({ ...f, rows: f.rows.map((x, j) => (j === i ? [e.target.value, x[1]!] : x)) })} aria-label={tr('Our field')} data-testid={`map-our-${i}`}>{FIELDS.map((x) => <option key={x} value={x}>{x}</option>)}</select>
                  <input className="input" value={r[1]} onChange={(e) => setF({ ...f, rows: f.rows.map((x, j) => (j === i ? [x[0]!, e.target.value] : x)) })} placeholder={tr('Their field')} aria-label={tr('Their field')} dir="ltr" data-testid={`map-their-${i}`} />
                </div>
              ))}
              <button type="button" className="button" onClick={() => setF({ ...f, rows: [...f.rows, ['customer_name', '']] })}><T>Add a field</T></button>
            </fieldset>
            <label className="check"><input type="checkbox" checked={f.autoStatus} onChange={(e) => setF({ ...f, autoStatus: e.target.checked })} /> <T>Send status updates without asking each time (money and customs are never sent without a person)</T></label>
            {f.adapter === 'file' && <input type="file" accept=".csv,text/csv" onChange={(e) => pickFile(e.target.files?.[0])} aria-label={tr('A CSV file')} data-testid="conn-file" />}
            <div className="actions"><button className="button" disabled={busy || f.name.trim().length < 2} onClick={test} data-testid="test-run"><T>Test run</T></button><button className="button primary" disabled={busy || f.name.trim().length < 2} onClick={save} data-testid="save-connection"><T>Save</T></button></div>
            {preview && (
              <table data-testid="preview"><thead><tr><th><T>Their id</T></th><th><T>What it would fill</T></th><th><T>Problems</T></th></tr></thead>
                <tbody>{preview.map((p, i) => <tr key={i}><td dir="ltr">{p.external_id ?? '—'}</td><td dir="auto">{Object.entries(p.fields).map(([k, v]) => `${k}: ${String(v)}`).join(' · ')}</td><td>{p.problems.join('; ')}</td></tr>)}</tbody></table>
            )}
          </div>
        )}
      </Card>

      {data.conflicts.length > 0 && (
        <Card className="card-pad" data-testid="conflicts">
          <h2 className="card-title"><T>Sources that disagree</T></h2>
          <p className="secondary"><T>Nothing was overwritten. Choose which value stays, and say why.</T></p>
          {data.conflicts.map((c) => (
            <div key={c.id} data-testid="conflict" style={{ borderBlockEnd: '1px solid var(--hairline)', paddingBlock: 8 }}>
              <b dir="auto">{c.reference}</b> · {c.field}: <span dir="auto">{c.current_value ?? '—'}</span> ({sourceName(c.current_source.split(':')[0]!)}) {tr('or')} <span dir="auto">{c.proposed_value ?? '—'}</span> ({sourceName(c.proposed_source.split(':')[0]!)})
              <div className="actions" style={{ marginBlockStart: 6 }}>
                <input className="input" value={reasons[c.id] ?? ''} onChange={(e) => setReasons({ ...reasons, [c.id]: e.target.value })} placeholder={tr('Why')} aria-label={tr('Why')} />
                <button className="button" disabled={busy || (reasons[c.id] ?? '').trim().length < 3} onClick={() => call(`/hub/conflicts/${c.id}/resolve`, 'POST', { take: 'current', reason: reasons[c.id] })}><T>Keep what is there</T></button>
                <button className="button" disabled={busy || (reasons[c.id] ?? '').trim().length < 3} onClick={() => call(`/hub/conflicts/${c.id}/resolve`, 'POST', { take: 'proposed', reason: reasons[c.id] })}><T>Use the other</T></button>
              </div>
            </div>
          ))}
        </Card>
      )}

      {(data.outbound.waiting.length > 0 || data.outbound.failed.length > 0) && (
        <Card className="card-pad" data-testid="outbound">
          <h2 className="card-title"><T>Waiting to be sent to your TMS</T></h2>
          {data.outbound.waiting.map((o) => (
            <div key={o.id} className="actions" data-testid="outbound-waiting" style={{ flexWrap: 'wrap', paddingBlock: 6 }}>
              <b dir="auto">{o.reference}</b> <span dir="auto">{o.field_group}: {Object.entries(o.payload).map(([k, v]) => `${k} = ${String(v)}`).join(', ')}</span>
              <button className="button primary" disabled={busy} onClick={() => call(`/hub/outbound/${o.id}/approve`, 'POST')}><T>Approve and send</T></button>
            </div>
          ))}
          {data.outbound.failed.map((o) => (
            <div key={o.id} className="actions" data-testid="outbound-failed" style={{ flexWrap: 'wrap', paddingBlock: 6 }}>
              <b dir="auto">{o.reference}</b> <span className="form-error" dir="auto">{o.error}</span>
              <button className="button" disabled={busy} onClick={() => call(`/hub/outbound/${o.id}/retry`, 'POST')}><T>Try again</T></button>
            </div>
          ))}
        </Card>
      )}

      <Card className="card-pad" data-testid="source-rules">
        <h2 className="card-title"><T>Who wins when sources disagree</T></h2>
        <p className="secondary"><T>Strongest first. A weaker source never overwrites a stronger one: it raises a conflict for a person.</T></p>
        {data.rules.groups.map((g) => (
          <div key={g} style={{ paddingBlock: 6 }}>
            <b>{groupName(g)}</b>
            <ol style={{ margin: '4px 0', paddingInlineStart: 24 }}>{rules[g]!.map((s, i) => (
              <li key={s}>{sourceName(s)} <button type="button" className="button" onClick={() => move(g, i, -1)} aria-label={tr('Move up')}>↑</button> <button type="button" className="button" onClick={() => move(g, i, 1)} aria-label={tr('Move down')}>↓</button></li>
            ))}</ol>
            <button className="button" disabled={busy} onClick={() => call(`/hub/source-rules/${g}`, 'PUT', { priority: rules[g] }, tr('Saved.'))} data-testid={`save-rule-${g}`}><T>Save</T></button>
          </div>
        ))}
      </Card>
    </div>
  );
}
