'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';
import { Card } from '@/components/ui';

const KINDS = ['carrier', 'terminal', 'haulier', 'warehouse', 'agent', 'other'];
const CATS = ['', 'freight', 'origin', 'destination', 'haulage', 'storage', 'demurrage', 'handling', 'duty', 'tax', 'other'];

export function InvoiceForm({ t }: { t: Record<string, string> }) {
  const router = useRouter();
  const [f, setF] = useState({ kind: 'carrier', supplier: '', no: '', date: '', cur: 'USD', job: '', bl: '', booking: '', container: '' });
  const [lines, setLines] = useState([{ description: '', category: '', amount: '' }]);
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <Card className="card-pad">
      <h2 className="card-title">{t.iv_record}</h2>
      <div className="grid-2" style={{ gap: 8 }}>
        <label className="field"><span>{t.iv_kind}</span><select className="input" name="kind" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}>{KINDS.map((k) => <option key={k}>{k}</option>)}</select></label>
        <label className="field"><span>{t.iv_supplier}</span><input className="input" name="supplier" dir="auto" value={f.supplier} onChange={(e) => setF({ ...f, supplier: e.target.value })} /></label>
        <label className="field"><span>{t.iv_no}</span><input className="input" name="invoice-no" value={f.no} onChange={(e) => setF({ ...f, no: e.target.value })} /></label>
        <label className="field"><span>{t.iv_cur}</span><input className="input" name="currency" maxLength={3} value={f.cur} onChange={(e) => setF({ ...f, cur: e.target.value.toUpperCase() })} /></label>
        <label className="field"><span>{t.iv_job_ref}</span><input className="input" name="job-ref" value={f.job} onChange={(e) => setF({ ...f, job: e.target.value })} /></label>
        <label className="field"><span>{t.iv_bl}</span><input className="input" name="bl" value={f.bl} onChange={(e) => setF({ ...f, bl: e.target.value })} /></label>
        <label className="field"><span>{t.iv_booking}</span><input className="input" name="booking" value={f.booking} onChange={(e) => setF({ ...f, booking: e.target.value })} /></label>
        <label className="field"><span>{t.iv_container}</span><input className="input" name="container" value={f.container} onChange={(e) => setF({ ...f, container: e.target.value })} /></label>
      </div>
      <h3 style={{ margin: '12px 0 4px' }}>{t.iv_lines}</h3>
      {lines.map((l, i) => (
        <div className="actions" key={i} style={{ marginBlockEnd: 6 }}>
          <input className="input" name={`line-desc-${i}`} dir="auto" placeholder={t.iv_desc} value={l.description} onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, description: e.target.value } : x)))} />
          <select className="input" name={`line-cat-${i}`} value={l.category} onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, category: e.target.value } : x)))}>{CATS.map((c) => <option key={c} value={c}>{c || '—'}</option>)}</select>
          <input className="input" name={`line-amt-${i}`} inputMode="decimal" placeholder={t.iv_amount} value={l.amount} onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, amount: e.target.value } : x)))} style={{ inlineSize: 120 }} />
        </div>
      ))}
      <div className="actions">
        <button className="button" onClick={() => setLines([...lines, { description: '', category: '', amount: '' }])}>{t.iv_add_line}</button>
        <button className="button primary" data-testid="record-invoice" disabled={busy} onClick={async () => {
          setBusy(true); setErr(null); setMsg(null);
          const r = await apiFetch('/invoices/purchase', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ supplier_kind: f.kind, supplier_name: f.supplier, invoice_no: f.no, currency: f.cur, invoice_date: f.date || null, refs: { job_reference: f.job || null, bl_no: f.bl || null, booking_no: f.booking || null, container_no: f.container || null }, lines: lines.filter((l) => l.description.trim()).map((l) => ({ description: l.description, ...(l.category ? { category: l.category } : {}), amount: Number(l.amount) })) }) });
          setBusy(false);
          if (!r.ok) return setErr(await errorText(r));
          const b = await r.json();
          router.push(`/invoices/${b.id}`);
        }}>{t.iv_save}</button>
      </div>
      <label className="field" style={{ marginBlockStart: 12 }}><span>{t.iv_import}</span><input className="input" type="file" accept=".csv,.txt" data-testid="invoice-csv" onChange={async (e) => {
        const file = e.target.files?.[0]; if (!file) return;
        setErr(null); const form = new FormData(); form.set('file', file);
        const r = await apiFetch('/invoices/purchase/import', { method: 'POST', body: form });
        if (!r.ok) return setErr(await errorText(r));
        const b = await r.json(); setMsg(`${b.invoices.filter((x: { id: string | null }) => x.id).length} recorded${b.problems.length ? `, ${b.problems.length} row(s) skipped` : ''}.`); router.refresh();
      }} /></label>
      {msg && <p role="status" data-testid="invoice-message">{msg}</p>}{err && <p className="form-error" role="alert">{err}</p>}
    </Card>
  );
}
