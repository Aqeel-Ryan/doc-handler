'use client';
import { useState } from 'react';
import { Details } from '@/components/ui';
import { T, useTr } from '@/components/T';
import { apiFetch, errorText } from '@/lib/client';

/** The customer's time zone, in the customer's More details: when their reminders are due and sent (empty = the company's). */
export function ClientTimezone({ id, timezone }: { id: string; timezone: string | null }) {
  const tr = useTr();
  const [v, setV] = useState(timezone ?? '');
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  return (
    <Details label={tr('More details')}>
      <span className="actions" style={{ gap: 6 }}>
        <input className="input" aria-label={tr('Customer time zone')} placeholder={tr("Company's time zone")} value={v} onChange={(e) => { setV(e.target.value); setMsg(null); }} data-testid="client-timezone" />
        <button className="button" onClick={async () => {
          setErr(null); setMsg(null);
          const r = await apiFetch(`/clients/${id}/timezone`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ timezone: v.trim() || null }) });
          if (!r.ok) return setErr(await errorText(r));
          setMsg(tr('Saved.'));
        }}><T>Save</T></button>
        {msg && <span className="small" role="status">{msg}</span>}{err && <span className="form-error" role="alert">{err}</span>}
      </span>
    </Details>
  );
}
