'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Card } from '@/components/ui';
import { T, useTr } from '@/components/T';
import { apiFetch, errorText } from '@/lib/client';

interface Row { id: string; job_id: string; reference: string; declaration_no: string | null; customer_name: string | null; declarant: string | null; because: string[]; failures: number; open: number }
interface Check { id: string; rule_id: string; subject_key: string; status: 'pass' | 'fail' | 'na'; severity: 'critical' | 'high' | 'medium'; title: string; detail: string; decision: string | null; decision_reason: string | null }
export interface AuditData {
  audits: Row[]; admin: boolean;
  dashboard: { audited: number; looked_at: number; by_severity: Array<{ k: string | null; n: number }>; by_declarant: Array<{ k: string | null; n: number }>; by_customer: Array<{ k: string | null; n: number }>; by_check: Array<{ k: string | null; n: number }>; recurring_by_customer: Array<{ rule_id: string; customer_name: string | null; n: number }> } | null;
  settings: { sample_percent: number | null; always_customers: string[]; always_origins: string[]; value_above: number | null; value_currency: string | null; always_codes: string[]; new_declarant_filings: number | null } | null;
}
const list = (s: string) => s.split(',').map((x) => x.trim()).filter(Boolean);

export function CustomsAudit({ data }: { data: AuditData }) {
  const tr = useTr();
  const router = useRouter();
  const [open, setOpen] = useState<string | null>(null);
  const [checks, setChecks] = useState<Check[]>([]);
  const [why, setWhy] = useState<Record<string, string>>({});
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [customer, setCustomer] = useState('');
  const s = data.settings;
  const [f, setF] = useState({ sample: s?.sample_percent == null ? '' : String(s.sample_percent), customers: (s?.always_customers ?? []).join(', '), origins: (s?.always_origins ?? []).join(', '), above: s?.value_above == null ? '' : String(s.value_above), cur: s?.value_currency ?? '', codes: (s?.always_codes ?? []).join(', '), fresh: s?.new_declarant_filings == null ? '' : String(s.new_declarant_filings) });
  const load = async (id: string) => {
    setOpen(id); setErr(null);
    const r = await apiFetch(`/customs/audit/${id}`);
    if (!r.ok) return setErr(await errorText(r));
    setChecks(((await r.json()) as { checks: Check[] }).checks);
  };
  const decide = async (c: Check, decision: 'confirmed' | 'overridden') => {
    setErr(null);
    const r = await apiFetch(`/customs/audit/checks/${c.id}/decide`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ decision, reason: why[c.id] ?? '' }) });
    if (!r.ok) return setErr(await errorText(r));
    if (open) await load(open);
    router.refresh();
  };
  const save = async () => {
    setErr(null); setMsg(null);
    const r = await apiFetch('/customs/audit/settings', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sample_percent: f.sample.trim() === '' ? null : Number(f.sample), always_customers: list(f.customers), always_origins: list(f.origins), value_above: f.above.trim() === '' ? null : Number(f.above), value_currency: f.above.trim() === '' ? null : f.cur, always_codes: list(f.codes), new_declarant_filings: f.fresh.trim() === '' ? null : Number(f.fresh) }) });
    if (!r.ok) return setErr(await errorText(r));
    setMsg(tr('Saved.')); router.refresh();
  };
  const grade = (g: string) => (g === 'critical' ? tr('critical') : g === 'high' ? tr('high') : tr('medium'));
  const table = (rows: Array<{ k: string | null; n: number }>) => <table className="small"><tbody>{rows.map((r) => <tr key={r.k ?? '-'}><td dir="auto">{r.k ?? '—'}</td><td dir="ltr">{r.n}</td></tr>)}</tbody></table>;
  return (
    <div className="stack">
      {msg && <p className="small" role="status">{msg}</p>}
      {err && <p className="form-error" role="alert">{err}</p>}
      <Card className="card-pad" data-testid="audit-list">
        <h2 className="card-title"><T>Findings to resolve</T></h2>
        {data.audits.length === 0 && <p className="muted"><T>Nothing to resolve.</T></p>}
        {data.audits.map((a) => (
          <div key={a.id} data-testid="audit-row" style={{ paddingBlock: 6, borderBlockEnd: '1px solid var(--hairline)' }}>
            <b>{a.reference}</b> · <span dir="auto">{a.customer_name ?? '—'}</span> · {tr('{n} to resolve of {total}', { n: String(a.open), total: String(a.failures) })} · <span className="muted small" dir="auto">{a.because.join('; ')}</span>
            <button className="button" style={{ marginInlineStart: 8 }} onClick={() => load(a.id)} data-testid="audit-open"><T>Open</T></button>
            {open === a.id && (
              <ul style={{ paddingInlineStart: 20 }}>{checks.filter((c) => c.status === 'fail').map((c) => (
                <li key={c.id} data-testid="audit-check" data-decision={c.decision ?? ''}>
                  <b>{grade(c.severity)}</b> · <span dir="auto">{c.title}</span>{c.detail && <div className="muted" dir="auto">{c.detail}</div>}
                  {c.decision ? <div><b>{c.decision === 'confirmed' ? tr('confirmed') : tr('overridden')}</b>{c.decision_reason ? `: ${c.decision_reason}` : ''}</div>
                    : <div className="actions"><input className="input" value={why[c.id] ?? ''} onChange={(e) => setWhy({ ...why, [c.id]: e.target.value })} placeholder={tr('Reason (needed to override)')} aria-label={tr('Reason (needed to override)')} />
                      <button className="button" onClick={() => decide(c, 'confirmed')} data-testid="audit-confirm"><T>Confirm</T></button>
                      <button className="button" disabled={(why[c.id] ?? '').trim().length < 3} onClick={() => decide(c, 'overridden')} data-testid="audit-override"><T>Override</T></button></div>}
                </li>))}</ul>
            )}
          </div>
        ))}
      </Card>
      {data.admin && data.dashboard && (
        <Card className="card-pad" data-testid="audit-dashboard">
          <h2 className="card-title"><T>Dashboard</T></h2>
          <p>{tr('{n} declarations audited of {total} looked at', { n: String(data.dashboard.audited), total: String(data.dashboard.looked_at) })}</p>
          <div className="grid-2"><div><h3><T>By severity</T></h3>{table(data.dashboard.by_severity)}</div><div><h3><T>By declarant</T></h3>{table(data.dashboard.by_declarant)}</div>
            <div><h3><T>By customer</T></h3>{table(data.dashboard.by_customer)}</div><div><h3><T>By check</T></h3>{table(data.dashboard.by_check)}</div></div>
          {data.dashboard.recurring_by_customer.length > 0 && <><h3><T>The same mistake again</T></h3><ul className="small">{data.dashboard.recurring_by_customer.map((r) => <li key={r.rule_id + r.customer_name}>{r.rule_id} · <span dir="auto">{r.customer_name}</span> · {r.n}×</li>)}</ul></>}
        </Card>
      )}
      {data.admin && (
        <Card className="card-pad" data-testid="audit-settings">
          <h2 className="card-title"><T>What is audited</T></h2>
          <p className="secondary"><T>A sample of filed declarations (2 to 100 percent), and always the ones that match a condition below. Empty means that condition is not used.</T></p>
          <div className="grid-2">
            <label className="field"><span><T>Sample (percent)</T></span><input className="input" value={f.sample} onChange={(e) => setF({ ...f, sample: e.target.value })} inputMode="numeric" dir="ltr" data-testid="audit-sample" /></label>
            <label className="field"><span><T>Always audit these customers</T></span><input className="input" value={f.customers} onChange={(e) => setF({ ...f, customers: e.target.value })} dir="auto" /></label>
            <label className="field"><span><T>Always audit these origins (two letters)</T></span><input className="input" value={f.origins} onChange={(e) => setF({ ...f, origins: e.target.value })} dir="ltr" /></label>
            <label className="field"><span><T>Always audit a value above</T></span><input className="input" value={f.above} onChange={(e) => setF({ ...f, above: e.target.value })} inputMode="decimal" dir="ltr" /></label>
            <label className="field"><span><T>Currency of that value</T></span><input className="input" value={f.cur} maxLength={3} onChange={(e) => setF({ ...f, cur: e.target.value.toUpperCase() })} dir="ltr" /></label>
            <label className="field"><span><T>Always audit these tariff codes (prefixes)</T></span><input className="input" value={f.codes} onChange={(e) => setF({ ...f, codes: e.target.value })} dir="ltr" /></label>
            <label className="field"><span><T>Audit a declarant’s first filings (how many)</T></span><input className="input" value={f.fresh} onChange={(e) => setF({ ...f, fresh: e.target.value })} inputMode="numeric" dir="ltr" /></label>
          </div>
          <div className="actions"><button className="button primary" onClick={save} data-testid="audit-save"><T>Save</T></button></div>
          <h3><T>A customer’s audit pack</T></h3>
          <div className="actions"><input className="input" value={customer} onChange={(e) => setCustomer(e.target.value)} placeholder={tr('Customer name')} aria-label={tr('Customer name')} dir="auto" />
            <a className="button" aria-disabled={!customer.trim()} href={customer.trim() ? `/api/proxy/customs/audit/pack.csv?customer=${encodeURIComponent(customer.trim())}` : undefined} data-testid="audit-pack"><T>Download CSV</T></a>
            <a className="button" aria-disabled={!customer.trim()} href={customer.trim() ? `/api/proxy/customs/audit/pack.pdf?customer=${encodeURIComponent(customer.trim())}` : undefined} data-testid="audit-pack-pdf"><T>Download PDF</T></a></div>
        </Card>
      )}
    </div>
  );
}
