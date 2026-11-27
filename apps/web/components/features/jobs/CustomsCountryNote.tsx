'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Card } from '@/components/ui';
import { T, useTr } from '@/components/T';
import { apiFetch, errorText } from '@/lib/client';

export interface CustomsCountryData {
  country: string | null; name: string | null; source: 'port' | 'override' | null; port: string | null; reason: string | null;
  rules: { status: 'ok'; version: number } | { status: 'no_rules'; message: string };
  declaration: { country: string | null; profile_version: number | null } | null;
  broker_required?: boolean;
  region?: { key: string; name: string; source: 'port' | 'override'; reason: string | null } | null; regions?: Record<string, string> | null;
}

/** Which country's customs rules apply to this job, where that came from, and (for a person who files) a way to set it by hand with a reason. */
export function CustomsCountryNote({ jobId, data, canSet }: { jobId: string; data: CustomsCountryData; canSet: boolean }) {
  const tr = useTr();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [country, setCountry] = useState('');
  const [reason, setReason] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [region, setRegion] = useState('');
  async function save(clear: boolean) {
    setBusy(true); setErr(null);
    const r = await apiFetch(`/jobs/${jobId}/customs-country`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ country: clear ? null : country.trim().toUpperCase(), reason }) });
    setBusy(false);
    if (!r.ok) return setErr(await errorText(r));
    setOpen(false); setReason(''); setCountry('');
    router.refresh();
  }
  return (
    <Card className="card-pad" data-testid="customs-country">
      <h2 className="card-title"><T>Customs country</T></h2>
      <p style={{ margin: 0 }} data-testid="customs-country-line">
        {data.country ? <b dir="auto">{data.name}</b> : <T>Not known yet</T>}
        {data.source === 'port' && data.port ? <span className="muted"> · {tr('from the port {port}', { port: data.port })}</span> : null}
        {data.source === 'override' ? <span className="muted"> · {tr('set by hand')}{data.reason ? `: ${data.reason}` : ''}</span> : null}
      </p>
      {data.rules.status === 'no_rules'
        ? <p className="notice" role="note" style={{ marginBlockEnd: 0 }} data-testid="no-rules">{data.country ? tr('No rules configured for {country}.', { country: data.name ?? data.country }) : tr('The customs port of this job is not known, so its country cannot be derived.')}</p>
        : <p className="small muted" style={{ marginBlockEnd: 0 }}>{tr('Rules of {country}, version {n}', { country: data.name ?? '', n: String(data.rules.version) })}</p>}
      {data.regions && <p className="small" style={{ margin: '4px 0' }} data-testid="customs-region">{data.region ? tr('Emirate: {name}', { name: data.region.name }) : tr('Emirate not known')}{data.region?.source === 'override' ? ` · ${tr('set by hand')}${data.region.reason ? `: ${data.region.reason}` : ''}` : data.region ? ` · ${tr('from the port')}` : ''}</p>}
      {data.declaration?.profile_version != null && <p className="small muted" style={{ marginBlock: 4 }} data-testid="declaration-profile">{tr('This worksheet was prepared under version {n} of the rules', { n: String(data.declaration.profile_version) })}</p>}
      {canSet && !open && <div className="actions" style={{ marginBlockStart: 8 }}><button className="button" onClick={() => setOpen(true)} data-testid="country-override-open"><T>Set the country by hand</T></button></div>}
      {open && (
        <div className="form-stack" style={{ marginBlockStart: 8 }}>
          <label className="field"><span><T>Country (two letters, for example QA)</T></span><input className="input" value={country} maxLength={2} onChange={(e) => setCountry(e.target.value)} dir="ltr" data-testid="country-override-country" /></label>
          <label className="field"><span><T>Why</T></span><input className="input" value={reason} onChange={(e) => setReason(e.target.value)} data-testid="country-override-reason" /></label>
          {data.regions && <label className="field"><span><T>Emirate</T></span><select className="input" value={region} onChange={(e) => setRegion(e.target.value)} data-testid="region-select"><option value="">—</option>{Object.entries(data.regions).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>}
          {err && <p className="form-error" role="alert">{err}</p>}
          <div className="actions">
            <button className="button primary" disabled={busy || country.trim().length !== 2 || reason.trim().length < 3} onClick={() => save(false)} data-testid="country-override-save"><T>Save</T></button>
            {data.regions && <button className="button" disabled={busy || !region || reason.trim().length < 3} onClick={async () => { setBusy(true); setErr(null); const r = await apiFetch(`/jobs/${jobId}/customs-region`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ region, reason }) }); setBusy(false); if (!r.ok) return setErr(await errorText(r)); setOpen(false); setReason(''); router.refresh(); }} data-testid="region-save"><T>Set the emirate</T></button>}
            {data.source === 'override' && <button className="button" disabled={busy || reason.trim().length < 3} onClick={() => save(true)}><T>Back to the port’s country</T></button>}
            <button className="button" onClick={() => setOpen(false)}><T>Cancel</T></button>
          </div>
        </div>
      )}
    </Card>
  );
}
