'use client';
import { useEffect, useState } from 'react';
import { computeRoi, EXAMPLE, fromQuery, toQuery, type RoiInput } from '@/lib/tools/roi';
import { tt, type L } from '@/lib/tools/text';

export function RoiCalc({ l }: { l: L }) {
  const t = tt(l);
  const [i, setI] = useState<RoiInput>(EXAMPLE);
  const [copied, setCopied] = useState(false);
  useEffect(() => { setI(fromQuery(window.location.search, EXAMPLE)); }, []);   // a shared link fills the form
  const upd = (k: keyof RoiInput, v: string) => { const next = { ...i, [k]: k === 'currency' ? v.toUpperCase().slice(0, 3) : v === '' ? 0 : Number(v) } as RoiInput; setI(next); window.history.replaceState(null, '', `?${toQuery(next)}`); setCopied(false); };
  const r = computeRoi(i);
  const m = (n: number) => `${r.currency} ${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const fields: Array<[keyof RoiInput, string]> = [['requestsPerMonth', t.roi_requests], ['minutesSavedPerRequest', t.roi_minutes], ['hourlyCost', t.roi_hourly], ['errorsPerMonth', t.roi_errors], ['costPerError', t.roi_cost_err], ['errorsAvoidedPct', t.roi_avoided], ['monthlyCost', t.roi_monthly]];
  return (
    <div>
      <p className="small muted" data-testid="roi-example">{t.roi_example}</p>
      <div className="grid-2" style={{ gap: 8 }}>
        {fields.map(([k, label]) => <label className="field" key={k}><span>{label}</span><input className="input" inputMode="decimal" name={k} data-testid={`roi-${k}`} value={String(i[k])} onChange={(e) => upd(k, e.target.value)} /></label>)}
        <label className="field"><span>{t.roi_currency}</span><input className="input" name="currency" maxLength={3} value={i.currency} onChange={(e) => upd('currency', e.target.value)} /></label>
      </div>
      <table data-testid="roi-result" style={{ marginBlock: 12 }}><tbody>
        <tr><td>{t.roi_hours}</td><td data-testid="roi-hours">{r.hoursSavedPerMonth}</td></tr>
        <tr><td>{t.roi_time_value}</td><td>{m(r.timeValue)}</td></tr>
        <tr><td>{t.roi_err_value}</td><td>{m(r.errorValue)}</td></tr>
        <tr><td>{t.roi_value}</td><td>{m(r.monthlyValue)}</td></tr>
        <tr><td>{t.roi_cost}</td><td>{m(r.monthlyCost)}</td></tr>
        <tr><td><b>{t.roi_net}</b></td><td data-testid="roi-net"><b>{m(r.monthlyNet)}</b></td></tr>
        <tr><td>{t.roi_pct}</td><td data-testid="roi-pct">{r.roiPct == null ? t.roi_na : `${r.roiPct}%`}</td></tr>
        <tr><td>{t.roi_payback}</td><td data-testid="roi-payback">{r.paybackMonths == null ? t.roi_never : `${r.paybackMonths} ${t.roi_months}`}</td></tr>
        <tr><td>{t.roi_year}</td><td>{m(r.yearlyNet)}</td></tr>
      </tbody></table>
      <div className="actions tools-noprint">
        <button className="button" data-testid="roi-copy" onClick={async () => { await navigator.clipboard?.writeText(`${window.location.origin}${window.location.pathname}?${toQuery(i)}`).catch(() => undefined); setCopied(true); }}>{t.copy_link}</button>
        <button className="button" onClick={() => window.print()}>{t.print}</button>
        {copied && <span role="status" data-testid="roi-copied">{t.copied}</span>}
      </div>
    </div>
  );
}
