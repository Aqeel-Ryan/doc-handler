'use client';
import { useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';

export function ThresholdForm({ value, t }: { value: number; t: Record<string, string> }) {
  const [v, setV] = useState(String(value));
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  return (
    <div className="actions" style={{ marginBlockStart: 12, alignItems: 'end' }}>
      <label className="field"><span>{t.sx_threshold}</span><input className="input" name="threshold" inputMode="decimal" value={v} onChange={(e) => setV(e.target.value)} /></label>
      <button className="button" data-testid="save-threshold" onClick={async () => {
        setErr(null); setMsg(null);
        const r = await apiFetch('/sanctions/settings', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ threshold: Number(v) }) });
        if (!r.ok) return setErr(await errorText(r));
        setMsg(t.sx_saved!);
      }}>{t.sx_save}</button>
      {msg && <span role="status">{msg}</span>}{err && <span className="form-error" role="alert">{err}</span>}
    </div>
  );
}
