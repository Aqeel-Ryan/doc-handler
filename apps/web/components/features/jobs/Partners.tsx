'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';
import type { PartnerData } from '@/lib/types';
import { StatusPill } from '@/components/ui';

interface Imported { imported: { partners_added: number; partners_updated: number; lanes_added: number; rows_skipped: number } | null; problems: Array<{ line: number; message: string }> }

export function PartnerUpload() {
  const router = useRouter();
  const [res, setRes] = useState<Imported | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <div className="form-stack">
      <label className="field"><span>Your partners and the routes they serve (CSV)</span>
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
      <p className="small muted" style={{ margin: 0 }}>One row per route. Rows with the same partner name are one partner. <a href="/api/proxy/partners/template.csv" download>Download the template</a>.</p>
      {err && <p className="form-error" role="alert" style={{ margin: 0 }}>{err}</p>}
      {res?.imported && <p className="notice ok" style={{ margin: 0 }}>Added {res.imported.partners_added} partner{res.imported.partners_added === 1 ? '' : 's'} and {res.imported.lanes_added} route{res.imported.lanes_added === 1 ? '' : 's'}{res.imported.partners_updated ? `; updated ${res.imported.partners_updated}` : ''}.{res.imported.rows_skipped ? ` ${res.imported.rows_skipped} row${res.imported.rows_skipped === 1 ? ' was' : 's were'} skipped.` : ''}</p>}
      {res && res.problems.length > 0 && (
        <div className="notice" role="alert">
          <b>{res.imported ? 'These rows were skipped:' : 'Nothing was added:'}</b>
          <ul style={{ margin: '6px 0 0', paddingInlineStart: 20 }}>{res.problems.slice(0, 20).map((p) => <li key={p.line}>Line {p.line}: {p.message}</li>)}</ul>
        </div>
      )}
    </div>
  );
}

export function PartnerRow({ p }: { p: PartnerData }) {
  const router = useRouter();
  const [err, setErr] = useState<string | null>(null);
  async function patch(body: unknown) {
    setErr(null);
    const r = await apiFetch(`/partners/${p.id}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    if (!r.ok) setErr(await errorText(r));
    router.refresh();
  }
  const where = (c: string, port: string | null) => (port ? `${port}, ${c}` : `${c} (any port)`);
  return (
    <tr>
      <td><b>{p.name}</b><div className="small muted">{p.emails.join(', ')}</div>{err && <div className="form-error" role="alert">{err}</div>}</td>
      <td className="small">{p.lanes.map((l) => <div key={l.id}>{where(l.origin_country, l.origin_port)} → {where(l.destination_country, l.destination_port)}{l.mode ? ` · ${l.mode}` : ''}</div>)}</td>
      <td>{p.active ? <StatusPill tone="ok">Asked for quotes</StatusPill> : <StatusPill tone="neutral" icon="pause">Not asked</StatusPill>}</td>
      <td className="action-col"><button className="button" onClick={() => patch({ active: !p.active })}>{p.active ? 'Stop asking' : 'Ask again'}</button></td>
    </tr>
  );
}

export function SalesSettingsForm({ s }: { s: { default_margin_pct: number; rfq_wait_hours: number; quote_currency: string; quote_valid_days: number } }) {
  const router = useRouter();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  return (
    <form className="form-stack" onSubmit={async (e) => {
      e.preventDefault();
      const f = new FormData(e.currentTarget);
      const r = await apiFetch('/sales/settings', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({
        default_margin_pct: Number(f.get('margin')), rfq_wait_hours: Number(f.get('wait')), quote_currency: String(f.get('currency')), quote_valid_days: Number(f.get('valid')),
      }) });
      setMsg(r.ok ? { ok: true, text: 'Saved.' } : { ok: false, text: await errorText(r) });
      router.refresh();
    }}>
      <div className="grid-2">
        <label className="field"><span>Default margin (%): where each shipment’s margin starts. Sales confirms the real one per shipment</span><input className="input" name="margin" type="number" min={0} max={99} step="0.5" defaultValue={s.default_margin_pct} /></label>
        <label className="field"><span>Wait for partner replies (hours)</span><input className="input" name="wait" type="number" min={1} max={720} defaultValue={s.rfq_wait_hours} /></label>
        <label className="field"><span>Quote currency</span><input className="input" name="currency" maxLength={3} defaultValue={s.quote_currency} /></label>
        <label className="field"><span>Quotation valid for (days)</span><input className="input" name="valid" type="number" min={1} max={90} defaultValue={s.quote_valid_days} /></label>
      </div>
      {msg && <p className={msg.ok ? 'notice ok' : 'form-error'} role={msg.ok ? 'status' : 'alert'} style={{ margin: 0 }}>{msg.text}</p>}
      <div><button className="button" type="submit">Save</button></div>
    </form>
  );
}
