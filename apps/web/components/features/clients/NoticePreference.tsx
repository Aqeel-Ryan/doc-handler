'use client';
import { useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';

export function NoticePreference({ id, channel, whatsapp, t }: { id: string; channel: 'email' | 'whatsapp' | 'both'; whatsapp: string | null; t: Record<string, string> }) {
  const [c, setC] = useState(channel);
  const [n, setN] = useState(whatsapp ?? '');
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <span className="actions" style={{ gap: 6 }}>
      <select className="input" aria-label={t.cl_notice} name={`notice-${id}`} value={c} onChange={(e) => { setC(e.target.value as typeof c); setMsg(null); }}>
        <option value="email">{t.cl_notice_email}</option><option value="whatsapp">{t.cl_notice_whatsapp}</option><option value="both">{t.cl_notice_both}</option>
      </select>
      {c !== 'email' && <input className="input" dir="ltr" name={`number-${id}`} placeholder={t.cl_notice_number} value={n} onChange={(e) => setN(e.target.value)} />}
      <button className="button" data-testid="save-notice" disabled={busy} onClick={async () => {
        setBusy(true); setErr(null); setMsg(null);
        const r = await apiFetch(`/clients/${id}/notice-preference`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ channel: c, whatsapp: c === 'email' ? (n || null) : n }) });
        setBusy(false);
        if (!r.ok) return setErr(await errorText(r));
        setMsg(t.cl_notice_saved!);
      }}>{t.cl_notice_save}</button>
      {msg && <span className="small" role="status" data-testid="notice-saved">{msg}</span>}
      {err && <span className="form-error" role="alert">{err}</span>}
    </span>
  );
}
