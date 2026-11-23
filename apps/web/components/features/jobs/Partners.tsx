'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';
import type { PartnerData } from '@/lib/types';
import { StatusPill } from '@/components/ui';
import { T, useTr } from '@/components/T';

interface Imported { imported: { partners_added: number; partners_updated: number; lanes_added: number; rows_skipped: number } | null; problems: Array<{ line: number; message: string }> }

export function PartnerUpload() {
  const tr = useTr();
  const router = useRouter();
  const [res, setRes] = useState<Imported | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <div className="form-stack">
      <label className="field"><span><T>Your partners and the routes they serve (CSV)</T></span>
        <input className="input" type="file" accept=".csv,text/csv" disabled={busy} onChange={async (e) => {
          const file = e.target.files?.[0];
          if (!file) return;
          setBusy(true); setErr(null); setRes(null);
          const r = await apiFetch('/partners/import', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ csv: await file.text() }) });
          setBusy(false);
          e.target.value = '';
          if (!r.ok) return setErr(await errorText(r));
          setRes(await r.json());
          router.refresh();
        }} />
      </label>
      <p className="small muted" style={{ margin: 0 }}><T>One row per route. Rows with the same partner name are one partner.</T> <a href="/api/proxy/partners/template.csv" download><T>Download the template</T></a>.</p>
      {err && <p className="form-error" role="alert" style={{ margin: 0 }}>{err}</p>}
      {res?.imported && <p className="notice ok" style={{ margin: 0 }}><T>Added</T> {res.imported.partners_added} <T>partner</T>{res.imported.partners_added === 1 ? '' : 's'} <T>and</T> {res.imported.lanes_added} <T>route</T>{res.imported.lanes_added === 1 ? '' : 's'}{res.imported.partners_updated ? tr('; updated {partners_updated}', { partners_updated: res.imported.partners_updated }) : ''}.{res.imported.rows_skipped ? tr(' {rows_skipped} row{v1} skipped.', { rows_skipped: res.imported.rows_skipped, v1: res.imported.rows_skipped === 1 ? ' was' : 's were' }) : ''}</p>}
      {res && res.problems.length > 0 && (
        <div className="notice" role="alert">
          <b>{res.imported ? tr('These rows were skipped:') : tr('Nothing was added:')}</b>
          <ul style={{ margin: '6px 0 0', paddingInlineStart: 20 }}>{res.problems.slice(0, 20).map((p) => <li key={p.line}><T>Line</T> {p.line}: {p.message}</li>)}</ul>
        </div>
      )}
    </div>
  );
}

export function PartnerRow({ p }: { p: PartnerData }) {
  const tr = useTr();
  const router = useRouter();
  const [err, setErr] = useState<string | null>(null);
  async function patch(body: unknown) {
    setErr(null);
    const r = await apiFetch(`/partners/${p.id}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    if (!r.ok) setErr(await errorText(r));
    router.refresh();
  }
  const where = (c: string, port: string | null) => (port ? `${port}, ${c}` : `${c} (any port)`);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  async function save(f: FormData) {
    setErr(null); setBusy(true);
    const emails = [...new Set(String(f.get('emails') ?? '').split(/[\s,;]+/).map((x) => x.trim()).filter(Boolean))];
    const r = await apiFetch(`/partners/${p.id}`, { method: 'PATCH', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: String(f.get('name') ?? ''), emails, notes: String(f.get('notes') ?? '').trim() || null }) });
    setBusy(false);
    if (!r.ok) return setErr(await errorText(r));
    setEditing(false);
    router.refresh();
  }
  if (editing) {
    return (
      <tr>
        <td colSpan={4}>
          <form className="form-stack" onSubmit={(e) => { e.preventDefault(); void save(new FormData(e.currentTarget)); }}>
            <div className="grid-2">
              <label className="field"><span><T>Name</T></span><input className="input" name="name" required maxLength={200} defaultValue={p.name} /></label>
              <label className="field"><span><T>Notes</T></span><input className="input" name="notes" maxLength={1000} defaultValue={p.notes ?? ''} /></label>
            </div>
            <label className="field"><span><T>Email addresses (one per line, or separated by commas)</T></span>
              <textarea className="input" name="emails" rows={3} required defaultValue={p.emails.join('\n')} /></label>
            <p className="small muted" style={{ margin: 0 }}><T>Partners are matched by name when you upload a CSV: after renaming, use the new name in the file.</T></p>
            {err && <p className="form-error" role="alert" style={{ margin: 0 }}>{err}</p>}
            <div className="actions">
              <button className="button primary" type="submit" disabled={busy}><T>Save</T></button>
              <button className="button" type="button" disabled={busy} onClick={() => { setEditing(false); setErr(null); }}><T>Cancel</T></button>
            </div>
          </form>
        </td>
      </tr>
    );
  }
  return (
    <tr>
      <td><b>{p.name}</b><div className="small muted">{p.emails.join(', ')}</div>{err && <div className="form-error" role="alert">{err}</div>}</td>
      <td className="small">{p.lanes.map((l) => <div key={l.id}>{where(l.origin_country, l.origin_port)} → {where(l.destination_country, l.destination_port)}{l.mode ? ` · ${l.mode}` : ''}</div>)}</td>
      <td>{p.active ? <StatusPill tone="ok"><T>Asked for quotes</T></StatusPill> : <StatusPill tone="neutral" icon="pause"><T>Not asked</T></StatusPill>}</td>
      <td className="action-col">
        <button className="button" onClick={() => setEditing(true)}>{tr('Edit')}</button>{' '}
        <button className="button" onClick={() => patch({ active: !p.active })}>{p.active ? tr('Stop asking') : tr('Ask again')}</button>
      </td>
    </tr>
  );
}

export function SalesSettingsForm({ s }: { s: { default_margin_pct: number; rfq_wait_hours: number; quote_currency: string; quote_valid_days: number } }) {
  const tr = useTr();
  const router = useRouter();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  return (
    <form className="form-stack" onSubmit={async (e) => {
      e.preventDefault();
      const f = new FormData(e.currentTarget);
      const r = await apiFetch('/sales/settings', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({
        default_margin_pct: Number(f.get('margin')), rfq_wait_hours: Number(f.get('wait')), quote_currency: String(f.get('currency')), quote_valid_days: Number(f.get('valid')),
      }) });
      setMsg(r.ok ? { ok: true, text: tr('Saved.') } : { ok: false, text: await errorText(r) });
      router.refresh();
    }}>
      <div className="grid-2">
        <label className="field"><span><T>Default margin (%): where each shipment’s margin starts. Sales confirms the real one per shipment</T></span><input className="input" name="margin" type="number" min={0} max={99} step="0.5" defaultValue={s.default_margin_pct} /></label>
        <label className="field"><span><T>Wait for partner replies (hours)</T></span><input className="input" name="wait" type="number" min={1} max={720} defaultValue={s.rfq_wait_hours} /></label>
        <label className="field"><span><T>Quote currency</T></span><input className="input" name="currency" maxLength={3} defaultValue={s.quote_currency} /></label>
        <label className="field"><span><T>Quotation valid for (days)</T></span><input className="input" name="valid" type="number" min={1} max={90} defaultValue={s.quote_valid_days} /></label>
      </div>
      {msg && <p className={msg.ok ? 'notice ok' : 'form-error'} role={msg.ok ? 'status' : 'alert'} style={{ margin: 0 }}>{msg.text}</p>}
      <div><button className="button" type="submit"><T>Save</T></button></div>
    </form>
  );
}
