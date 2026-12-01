'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Card } from '@/components/ui';
import { T, useTr } from '@/components/T';
import { apiFetch, errorText } from '@/lib/client';

export interface PaymentSettingsData { limits: Array<{ role: string; max_amount: number; currency: string }>; advance_threshold: number | null; advance_currency: string | null; expected: Array<{ country: string; regime: string; purpose: string }> }

/** Who may approve payments up to how much, the amount above which duties wait for the customer's advance, and the payments a job must have receipts for before it is invoiced. */
export function PaymentSettings({ data }: { data: PaymentSettingsData }) {
  const tr = useTr();
  const router = useRouter();
  const [limits, setLimits] = useState(data.limits.map((l) => ({ ...l, max_amount: String(l.max_amount) })));
  const [thr, setThr] = useState(data.advance_threshold == null ? '' : String(data.advance_threshold));
  const [cur, setCur] = useState(data.advance_currency ?? '');
  const [exp, setExp] = useState(data.expected.map((e) => `${e.country} ${e.regime} ${e.purpose}`).join('\n'));
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const put = async (path: string, body: unknown) => {
    setErr(null); setMsg(null);
    const r = await apiFetch(path, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    if (!r.ok) return setErr(await errorText(r));
    setMsg(tr('Saved.')); router.refresh();
  };
  const items = exp.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => { const [country, regime, purpose] = l.split(/\s+/); return { country: (country ?? '').toUpperCase(), regime: regime ?? 'import', purpose: purpose ?? '' }; });
  return (
    <Card className="card-pad" data-testid="payment-settings">
      <h2 className="card-title"><T>Payments</T></h2>
      <p className="secondary"><T>Owners approve any payment. Other roles approve only up to the limit you set here, and never their own request.</T></p>
      {limits.map((l, i) => (
        <div key={i} className="actions"><input className="input" value={l.role} onChange={(e) => setLimits(limits.map((x, j) => (j === i ? { ...x, role: e.target.value } : x)))} aria-label={tr('Role')} placeholder={tr("Role")} dir="ltr" />
          <input className="input" value={l.max_amount} onChange={(e) => setLimits(limits.map((x, j) => (j === i ? { ...x, max_amount: e.target.value } : x)))} aria-label={tr('Limit')} inputMode="decimal" dir="ltr" />
          <input className="input" value={l.currency} maxLength={3} onChange={(e) => setLimits(limits.map((x, j) => (j === i ? { ...x, currency: e.target.value.toUpperCase() } : x)))} aria-label={tr('Currency')} dir="ltr" style={{ width: 80 }} />
          <button className="button" onClick={() => setLimits(limits.filter((_, j) => j !== i))}><T>Remove</T></button></div>
      ))}
      <div className="actions"><button className="button" onClick={() => setLimits([...limits, { role: '', max_amount: '', currency: cur || 'SAR' }])} data-testid="add-limit"><T>Add a limit</T></button></div>
      <div className="actions"><label className="field"><span><T>Duties above this wait for the customer’s advance</T></span><input className="input" value={thr} onChange={(e) => setThr(e.target.value)} inputMode="decimal" dir="ltr" data-testid="advance-threshold" /></label>
        <label className="field"><span><T>Currency</T></span><input className="input" value={cur} maxLength={3} onChange={(e) => setCur(e.target.value.toUpperCase())} dir="ltr" style={{ width: 80 }} /></label></div>
      <div className="actions"><button className="button primary" onClick={() => put('/customs/payment-settings', { limits: limits.map((l) => ({ role: l.role.trim(), max_amount: Number(l.max_amount), currency: l.currency })), advance_threshold: thr.trim() === '' ? null : Number(thr), advance_currency: thr.trim() === '' ? null : cur })} data-testid="save-payment-settings"><T>Save</T></button></div>
      <h3><T>Payments a job needs a receipt for before it is invoiced</T></h3>
      <label className="field"><span><T>One per line: country, regime, what for (for example SA import port)</T></span><textarea className="input" rows={4} value={exp} onChange={(e) => setExp(e.target.value)} dir="ltr" data-testid="expected-list" /></label>
      <div className="actions"><button className="button" onClick={() => put('/customs/expected-disbursements', { items })} data-testid="save-expected"><T>Save</T></button></div>
      {msg && <p className="small" role="status">{msg}</p>}
      {err && <p className="form-error" role="alert">{err}</p>}
    </Card>
  );
}
