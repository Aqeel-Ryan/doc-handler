'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';
import { StatusPill } from '@/components/ui';
import { T, useTr } from '@/components/T';

/** Owner only. Two switches that are OFF until chosen: the newer extraction (v2) and vessel tracking. */
export function FeatureSwitches({ v2, tracking, alertHours, dwellHours = 72 }: { v2: boolean; tracking: boolean; alertHours: number; dwellHours?: number }) {
  const tr = useTr();
  const router = useRouter();
  const [err, setErr] = useState<string | null>(null);
  const [hours, setHours] = useState(String(alertHours));
  const [dwell, setDwell] = useState(String(dwellHours));
  async function post(path: string, body: unknown) {
    setErr(null);
    const r = await apiFetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    if (!r.ok) return setErr(await errorText(r));
    router.refresh();
  }
  return (
    <div className="form-stack">
      <div>
        <div className="actions"><StatusPill tone={v2 ? 'ok' : 'neutral'}>{v2 ? tr('On') : tr('Off')}</StatusPill><b><T>Document extraction v2</T></b></div>
        <p className="secondary" style={{ margin: '6px 0' }}><T>Reads only the values each kind of document can carry, and reads invoice lines, journey legs and containers with their figures. Switch it on only after the evaluation on real documents (docs/plans/EXTRACTION-V2-EVAL-PLAN.md). It changes how documents are read from now on; nothing is read again by itself.</T></p>
        <button className="button" onClick={() => post('/settings/extraction-v2', { enabled: !v2 })}>{v2 ? tr('Switch off') : tr('Switch on')}</button>
      </div>
      <div>
        <div className="actions"><StatusPill tone={tracking ? 'ok' : 'neutral'}>{tracking ? tr('On') : tr('Off')}</StatusPill><b><T>Vessel tracking</T></b></div>
        <p className="secondary" style={{ margin: '6px 0' }}><T>A Voyage panel on each shipment, an alert when an arrival moves, and “Arrives in 3 days · 2 documents missing” on Today. Dates are entered by hand until a tracking service is connected.</T></p>
        <div className="inline" style={{ alignItems: 'end' }}>
          <button className="button" onClick={() => post('/settings/tracking', { enabled: !tracking })}>{tracking ? tr('Switch off') : tr('Switch on')}</button>
          <label className="field" style={{ margin: 0 }}><span><T>Alert when an arrival moves by more than (hours)</T></span>
            <input className="input" type="number" min={1} max={720} value={hours} onChange={(e) => setHours(e.target.value)} style={{ maxInlineSize: 120 }} /></label>
          <button className="button" disabled={Number(hours) === alertHours || !Number.isInteger(Number(hours))} onClick={() => post('/settings/tracking', { alert_hours: Number(hours) })}><T>Save</T></button>
        </div>
        <div className="inline" style={{ alignItems: 'end', marginBlockStart: 8 }}>
          <label className="field" style={{ margin: 0 }}><span><T>Task when a container waits at a transshipment port longer than (hours)</T></span>
            <input className="input" type="number" min={1} max={2160} value={dwell} onChange={(e) => setDwell(e.target.value)} style={{ maxInlineSize: 120 }} data-testid="dwell-hours" /></label>
          <button className="button" disabled={Number(dwell) === dwellHours || !Number.isInteger(Number(dwell))} onClick={() => post('/settings/tracking', { dwell_hours: Number(dwell) })}><T>Save</T></button>
        </div>
      </div>
      {err && <p className="form-error" role="alert">{err}</p>}
    </div>
  );
}
