'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';
import { Card } from '@/components/ui';

export interface AirSettingsValues { volumetric_divisor: number; air_round_up_kg: number; air_compare_next_break: boolean }

/** The three air settings: the volumetric divisor, the rounding step of the chargeable weight, and whether a cheaper higher break is used. */
export function AirSettings({ t, v }: { t: Record<string, string>; v: AirSettingsValues }) {
  const router = useRouter();
  const [f, setF] = useState({ divisor: String(v.volumetric_divisor), round: String(v.air_round_up_kg), compare: v.air_compare_next_break });
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  return (
    <Card className="card-pad">
      <form className="form-stack" style={{ maxInlineSize: 560 }} noValidate onSubmit={async (e) => {
        e.preventDefault(); setErr(null); setMsg(null);
        const r = await apiFetch('/rates/settings', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ volumetric_divisor: Number(f.divisor), air_round_up_kg: Number(f.round), air_compare_next_break: f.compare }) });
        if (!r.ok) return setErr(await errorText(r));
        setMsg(t.as_saved!); router.refresh();
      }}>
        <label className="field"><span>{t.as_divisor}</span>
          <input className="input" name="divisor" inputMode="numeric" dir="ltr" value={f.divisor} onChange={(e) => setF({ ...f, divisor: e.target.value })} aria-describedby="as-divisor-hint" />
          <span className="hint-text" id="as-divisor-hint">{t.as_divisor_hint}</span></label>
        <label className="field"><span>{t.as_round}</span>
          <input className="input" name="round" inputMode="decimal" dir="ltr" value={f.round} onChange={(e) => setF({ ...f, round: e.target.value })} aria-describedby="as-round-hint" />
          <span className="hint-text" id="as-round-hint">{t.as_round_hint}</span></label>
        <label className="field" style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <input type="checkbox" name="compare" checked={f.compare} onChange={(e) => setF({ ...f, compare: e.target.checked })} />
          <span>{t.as_compare}<br /><span className="hint-text">{t.as_compare_hint}</span></span></label>
        <div className="actions"><button className="button primary" type="submit" data-testid="save-air-settings">{t.as_save}</button></div>
        {msg && <p role="status" data-testid="air-settings-message">{msg}</p>}{err && <p className="form-error" role="alert" data-testid="air-settings-error">{err}</p>}
      </form>
    </Card>
  );
}
