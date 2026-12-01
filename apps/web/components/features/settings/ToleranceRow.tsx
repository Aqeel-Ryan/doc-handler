'use client';
import { apiFetch } from '@/lib/client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { fmtInZone } from '@/lib/format';
import { T, useTr } from '@/components/T';

export interface ToleranceRule {
  id: string; title: string; severity: string; field: string | null;
  default: { type: 'absolute' | 'relative'; value: number };
  override: { type: 'absolute' | 'relative'; value: number; at: string; by: string | null } | null;
}

/** Relative tolerances are shown and typed as percentages; absolute ones in the field's own unit. */
const show = (t: { type: string; value: number }) => (t.type === 'relative' ? `${+(t.value * 100).toFixed(4)} %` : `± ${t.value}`);

export function ToleranceRow({ r, canEdit = true }: { r: ToleranceRule; canEdit?: boolean }) {
  const tr = useTr();
  const router = useRouter();
  const eff = r.override ?? r.default;
  const [value, setValue] = useState(String(eff.type === 'relative' ? +(eff.value * 100).toFixed(4) : eff.value));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function call(method: 'POST' | 'DELETE') {
    const n = Number(value);
    if (method === 'POST' && (!value.trim() || !Number.isFinite(n) || n < 0)) return setErr('Enter a number ≥ 0.');
    setBusy(true);
    setErr(null);
    const r_ = await apiFetch(`/settings/tolerances/${encodeURIComponent(r.id)}`, {
      method, headers: method === 'POST' ? { 'content-type': 'application/json' } : undefined,
      body: method === 'POST' ? JSON.stringify({ type: r.default.type, value: r.default.type === 'relative' ? n / 100 : n }) : undefined,
    });
    setBusy(false);
    if (!r_.ok) return setErr((await r_.json().catch(() => null))?.message ?? `HTTP ${r_.status}`);
    router.refresh();
  }

  return (
    <tr>
      <td><b>{r.title}</b><div className="muted small mono">{r.id}{r.field ? ` · ${r.field}` : ''}</div></td>
      <td className="mono small">{show(r.default)}</td>
      <td>
        {!canEdit ? <span className="mono small">{show(eff)}</span> : <>
        <form className="inline" onSubmit={(e) => { e.preventDefault(); call('POST'); }}>
          <input className="mono" style={{ inlineSize: 90 }} value={value} onChange={(e) => { setValue(e.target.value); setErr(null); }}
            inputMode="decimal" aria-label={tr('{title} tolerance', { title: r.title })} />
          <span className="muted small">{r.default.type === 'relative' ? '%' : tr('absolute')}</span>
          <button className="btn small primary" disabled={busy} type="submit"><T>Save</T></button>
          {r.override && <button className="btn small" type="button" disabled={busy} onClick={() => call('DELETE')}><T>Reset to default</T></button>}
        </form>
        {err && <div className="small" role="alert" style={{ color: 'var(--danger)' }}>{err}</div>}
        </>}
      </td>
      <td className="small muted">{r.override ? `${r.override.by ?? '?'} · ${fmtInZone(r.override.at)}` : tr('default')}</td>
    </tr>
  );
}
