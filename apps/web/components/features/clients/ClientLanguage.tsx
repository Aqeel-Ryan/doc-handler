'use client';
import { useState } from 'react';
import { T, useTr } from '@/components/T';
import { apiFetch, errorText } from '@/lib/client';

/** The language drafts to this customer are written in (D-64): English until someone says otherwise. A person can still change it for one draft before approving it. */
export function ClientLanguage({ id, language }: { id: string; language: 'en' | 'ar' | 'both' }) {
  const tr = useTr();
  const [v, setV] = useState(language);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <span className="actions" style={{ gap: 6 }}>
      <select className="input" aria-label={tr('Language of drafts to this customer')} name={`language-${id}`} value={v} onChange={(e) => { setV(e.target.value as typeof v); setMsg(null); }}>
        <option value="en">{tr('English')}</option><option value="ar">{tr('Arabic')}</option><option value="both">{tr('English and Arabic')}</option>
      </select>
      <button className="button" data-testid="save-language" disabled={busy} onClick={async () => {
        setBusy(true); setErr(null); setMsg(null);
        const r = await apiFetch(`/clients/${id}/language`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ language: v }) });
        setBusy(false);
        if (!r.ok) return setErr(await errorText(r));
        setMsg(tr('Saved.'));
      }}><T>Save</T></button>
      {msg && <span className="small" role="status" data-testid="language-saved">{msg}</span>}
      {err && <span className="form-error" role="alert">{err}</span>}
    </span>
  );
}
