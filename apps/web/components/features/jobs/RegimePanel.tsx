'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Card } from '@/components/ui';
import { T, useTr } from '@/components/T';
import { apiFetch, errorText } from '@/lib/client';

export interface RegimeData {
  duty_secured: { duty: number; vat: number | null; total: number; currency: string; guarantee_amount: number; guarantee_currency: string; covered_percent: number | null } | null; guarantee_required: boolean; kind: string | null; suggested: boolean; confirmed_by: string | null; confirmed_at: string | null;
  guarantee: { kind: string; reference: string; issuer: string | null; amount: number; currency: string; valid_until: string } | null; admission_until: string | null; reexported_on: string | null;
}

/** The regime is only suggested until a declarant confirms it; the guarantee for regimes that suspend duty; the day temporarily admitted goods left again. */
export function RegimePanel({ jobId, data, canDeclare }: { jobId: string; data: RegimeData; canDeclare: boolean }) {
  const tr = useTr();
  const router = useRouter();
  const [err, setErr] = useState<string | null>(null);
  const [g, setG] = useState({ kind: data.guarantee?.kind ?? 'bank_guarantee', reference: data.guarantee?.reference ?? '', issuer: data.guarantee?.issuer ?? '', amount: String(data.guarantee?.amount ?? ''), currency: data.guarantee?.currency ?? '', valid_until: data.guarantee?.valid_until ?? '' });
  const [left, setLeft] = useState(data.reexported_on ?? '');
  const call = async (path: string, method: string, body?: unknown) => {
    setErr(null);
    const r = await apiFetch(`/jobs/${jobId}/declaration/${path}`, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) });
    if (!r.ok) return setErr(await errorText(r));
    router.refresh();
  };
  if (!data.kind) return null;
  return (
    <Card className="card-pad" data-testid="regime-panel">
      <h2 className="card-title"><T>Regime</T></h2>
      <p data-testid="regime-state" data-suggested={data.suggested ? 'true' : 'false'}>
        <b>{data.kind.replace(/_/g, ' ')}</b>{' · '}
        {data.kind === 'import' ? <T>plain import</T> : data.suggested ? <T>suggested from the shipment: a declarant confirms it before approval</T> : <span>{tr('confirmed by {name}', { name: data.confirmed_by ?? '' })}</span>}
      </p>
      {data.suggested && canDeclare && <button className="button primary" onClick={() => call('regime/confirm', 'POST')} data-testid="regime-confirm"><T>Confirm the regime</T></button>}
      {data.suggested && !canDeclare && <p className="small muted"><T>Only a declarant can confirm the regime.</T></p>}
      {data.guarantee_required && (
        <div data-testid="guarantee">
          <h3><T>Guarantee</T></h3>
          <div className="grid-2">
            <label className="field"><span><T>Type</T></span><select className="input" value={g.kind} onChange={(e) => setG({ ...g, kind: e.target.value })}><option value="bank_guarantee">{tr('Bank guarantee')}</option><option value="cash_deposit">{tr('Cash deposit')}</option><option value="bond">{tr('Bond')}</option><option value="other">{tr('Other')}</option></select></label>
            <label className="field"><span><T>Reference</T></span><input className="input" name="g-ref" value={g.reference} onChange={(e) => setG({ ...g, reference: e.target.value })} /></label>
            <label className="field"><span><T>Issuer</T></span><input className="input" value={g.issuer} onChange={(e) => setG({ ...g, issuer: e.target.value })} /></label>
            <label className="field"><span><T>Amount</T></span><input className="input" name="g-amount" inputMode="decimal" value={g.amount} onChange={(e) => setG({ ...g, amount: e.target.value })} /></label>
            <label className="field"><span><T>Currency</T></span><input className="input" name="g-cur" maxLength={3} value={g.currency} onChange={(e) => setG({ ...g, currency: e.target.value.toUpperCase() })} /></label>
            <label className="field"><span><T>Valid until</T></span><input className="input" name="g-until" placeholder={tr("YYYY-MM-DD")} value={g.valid_until} onChange={(e) => setG({ ...g, valid_until: e.target.value })} /></label>
          </div>
          {data.duty_secured && <p className="small" data-testid="duty-secured">{tr('Duty secured (estimate): the duty and VAT due if these goods were released into the country come to {total} {currency}; the guarantee is {amount} {gcurrency}.', { total: String(data.duty_secured.total), currency: data.duty_secured.currency, amount: String(data.duty_secured.guarantee_amount), gcurrency: data.duty_secured.guarantee_currency })}{data.duty_secured.covered_percent != null ? ` ${tr('It covers {percent}% of it.', { percent: String(data.duty_secured.covered_percent) })}` : ''} <span className="muted"><T>For information only: it does not change any check.</T></span></p>}
          <div className="actions"><button className="button" onClick={() => call('guarantee', 'PUT', { kind: g.kind, reference: g.reference, issuer: g.issuer || null, amount: Number(g.amount), currency: g.currency, valid_until: g.valid_until })} data-testid="guarantee-save"><T>Save the guarantee</T></button>{data.guarantee && <button className="button" onClick={() => call('guarantee/clear', 'POST')}><T>Remove it</T></button>}</div>
        </div>
      )}
      {data.kind === 'temporary_admission' && (
        <div data-testid="reexport">
          <h3><T>Re-export</T></h3>
          <p className="small muted">{data.admission_until ? tr('The goods must leave by {date}.', { date: data.admission_until }) : tr('The date the goods must leave is not entered yet.')}</p>
          <label className="field"><span><T>The goods left on</T></span><input className="input" name="reexported-on" placeholder={tr("YYYY-MM-DD")} value={left} onChange={(e) => setLeft(e.target.value)} /></label>
          <button className="button" onClick={() => call('reexported', 'POST', { on: left })} data-testid="reexport-save"><T>Record it</T></button>
        </div>
      )}
      {err && <p className="form-error" role="alert">{err}</p>}
    </Card>
  );
}
