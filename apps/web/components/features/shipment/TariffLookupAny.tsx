'use client';
import { apiFetch } from '@/lib/client';
import { useState } from 'react';
import type { Dict } from '@/lib/i18n';
import type { TariffLookupResult } from '@/lib/types';
import { TariffLine } from '@/components/features/shipment/TariffLine';

/** Free lookup of any code, for checking a value the documents did not provide. */
export function TariffLookupAny({ d }: { d: Dict }) {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<TariffLookupResult | null>(null);
  const [err, setErr] = useState<string | null>(null);
  return (
    <div className="tariff-any">
      <form noValidate onSubmit={async (e) => {
        e.preventDefault();
        if (!code.trim()) return;
        setBusy(true);
        setErr(null);
        const r = await apiFetch(`/customs-lookup/${encodeURIComponent(code.trim())}`).catch(() => null);
        setBusy(false);
        if (!r?.ok) { setRes(null); return setErr(`${d.tariffError}${r ? ` (HTTP ${r.status})` : ''}`); }
        setRes(await r.json());
      }}>
        <span className="small muted">{d.tariffLookupAny}</span>
        <input className="mono" value={code} onChange={(e) => setCode(e.target.value)} placeholder={d.tariffCodePlaceholder} aria-label={d.tariffCodePlaceholder} maxLength={40} />
        <button className="btn small" type="submit" disabled={busy || !code.trim()}>{busy ? '…' : d.tariffLookupBtn}</button>
      </form>
      {err && <div className="small" role="alert" style={{ color: 'var(--danger)', marginBlockStart: 6 }}>{err}</div>}
      {res && (
        <div className="tariff-line" style={{ marginInline: -13, marginBlockStart: 6 }}>
          <div className="tariff-code">
            <b className="mono">{res.code12 || d.none}</b>
            <span className={`pill ${res.status === 'found' ? 'ok' : 'flag'}`}>{res.status === 'found' ? d.tariffFound : d.tariffNotFound}</span>
          </div>
          <TariffLine r={res} d={d} />
        </div>
      )}
    </div>
  );
}
