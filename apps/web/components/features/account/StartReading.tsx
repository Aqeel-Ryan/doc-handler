'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';
import { T } from '@/components/T';

export function StartReading() {
  const router = useRouter();
  const [days, setDays] = useState<0 | 14>(0);
  const [err, setErr] = useState<string | null>(null);
  return (
    <form className="form-stack" onSubmit={async (e) => {
      e.preventDefault();
      const r = await apiFetch('/mail/start', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ include_days: days }) });
      if (!r.ok) return setErr(await errorText(r));
      router.replace('/account?mail=started');
      router.refresh();
    }}>
      <fieldset style={{ border: 0, padding: 0, margin: 0, display: 'grid', gap: 4 }}>
        <legend className="field-label"><T>Which mail should MARSA read?</T></legend>
        <label className="check-row"><input type="radio" name="days" checked={days === 0} onChange={() => setDays(0)} /><T>From now on (recommended)</T></label>
        <label className="check-row"><input type="radio" name="days" checked={days === 14} onChange={() => setDays(14)} /><T>Also the last 14 days</T></label>
      </fieldset>
      {err && <p className="form-error" role="alert">{err}</p>}
      <div><button className="button primary" type="submit"><T>Start</T></button></div>
    </form>
  );
}
