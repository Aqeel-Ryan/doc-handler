'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';
import { T, useTr } from '@/components/T';

interface Imported { imported: { hauliers_added: number; areas_added: number; rows_skipped: number } | null; problems: Array<{ line: number; message: string }> }

export function HaulierUpload() {
  const tr = useTr();
  const router = useRouter();
  const [res, setRes] = useState<Imported | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <div className="form-stack">
      <label className="field"><span><T>Your hauliers and where they collect and deliver (CSV)</T></span>
        <input className="input" type="file" accept=".csv,text/csv" disabled={busy} onChange={async (e) => {
          const file = e.target.files?.[0];
          if (!file) return;
          setBusy(true); setErr(null); setRes(null);
          const r = await apiFetch('/hauliers/import', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ csv: await file.text() }) });
          setBusy(false); e.target.value = '';
          if (!r.ok) return setErr(await errorText(r));
          setRes(await r.json()); router.refresh();
        }} />
      </label>
      <p className="small muted" style={{ margin: 0 }}><T>One row per port and area a haulier serves; a blank area or equipment means any.</T> <a href="/api/proxy/hauliers/template.csv" download><T>Download the template</T></a>.</p>
      {err && <p className="form-error" role="alert" style={{ margin: 0 }}>{err}</p>}
      {res?.imported && <p className="notice ok" style={{ margin: 0 }}><T>Added</T> {res.imported.hauliers_added} <T>haulier</T>{res.imported.hauliers_added === 1 ? '' : 's'} <T>and</T> {res.imported.areas_added} <T>area</T>{res.imported.areas_added === 1 ? '' : 's'}.{res.imported.rows_skipped ? tr(' {rows_skipped} row{v1} skipped.', { rows_skipped: res.imported.rows_skipped, v1: res.imported.rows_skipped === 1 ? ' was' : 's were' }) : ''}</p>}
      {res && res.problems.length > 0 && <div className="notice" role="alert"><b>{res.imported ? tr('Skipped:') : tr('Nothing was added:')}</b><ul style={{ margin: '6px 0 0', paddingInlineStart: 20 }}>{res.problems.slice(0, 20).map((p) => <li key={p.line}><T>Line</T> {p.line}: {p.message}</li>)}</ul></div>}
    </div>
  );
}
