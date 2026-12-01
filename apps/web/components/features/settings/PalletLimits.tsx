'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';
import { T, useTr } from '@/components/T';

/** Owner only. The most pallets a container of each length plausibly holds. The packages-per-container check only warns above it, so the defaults are generous (they allow double-stacking). */
export function PalletLimits({ limits, defaults }: { limits: Record<string, number>; defaults: Record<string, number> }) {
  const tr = useTr();
  const router = useRouter();
  const [v, setV] = useState<Record<string, string>>(Object.fromEntries(['20', '40', '45'].map((k) => [k, String(limits[k] ?? defaults[k])])));
  const [err, setErr] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const bad = ['20', '40', '45'].some((k) => !Number.isInteger(Number(v[k])) || Number(v[k]) < 1 || Number(v[k]) > 200);
  async function save() {
    setErr(null); setSaved(false);
    const r = await apiFetch('/settings/pallet-limits', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(Object.fromEntries(['20', '40', '45'].map((k) => [k, Number(v[k])]))) });
    if (!r.ok) return setErr(await errorText(r));
    setSaved(true); router.refresh();
  }
  return (
    <div className="form-stack" data-testid="pallet-limits">
      <p className="secondary" style={{ margin: 0 }}><T>The most pallets one container holds. A document that shows more than this for the containers on the job gets a warning (never a block). The defaults allow for double-stacking: this catches typing mistakes, it is not a loading plan.</T></p>
      <div className="inline" style={{ alignItems: 'end', flexWrap: 'wrap' }}>
        {['20', '40', '45'].map((k) => (
          <label key={k} className="field" style={{ margin: 0 }}><span>{tr("{length}' container", { length: k })}</span>
            <input className="input" type="number" min={1} max={200} name={`pallets-${k}`} value={v[k]} onChange={(e) => setV({ ...v, [k]: e.target.value })} style={{ maxInlineSize: 110 }} /></label>
        ))}
        <button className="button" disabled={bad} onClick={save} data-testid="save-pallet-limits"><T>Save</T></button>
        <button className="button" onClick={() => setV(Object.fromEntries(['20', '40', '45'].map((k) => [k, String(defaults[k])])))}><T>Use the defaults</T></button>
      </div>
      {saved && <p className="notice ok" role="status"><T>Saved. The change is in the audit log.</T></p>}
      {err && <p className="form-error" role="alert">{err}</p>}
    </div>
  );
}
