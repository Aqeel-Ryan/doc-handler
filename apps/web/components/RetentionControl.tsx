'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';

const label = (d: number) => (d === 1825 ? '5 years (recommended)' : d === 365 ? '365 days (the old setting)' : `${d} days`);

/** Owner only. Shortening shows a warning and needs a tick; every change is in the audit log. */
export function RetentionControl({ days }: { days: number }) {
  const router = useRouter();
  const [choice, setChoice] = useState(String([1825, 365].includes(days) ? days : 'custom'));
  const [custom, setCustom] = useState(String(days));
  const [ok, setOk] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const next = choice === 'custom' ? Number(custom) : Number(choice);
  const shorter = Number.isFinite(next) && next < days;
  return (
    <form className="form-stack" onSubmit={async (e) => {
      e.preventDefault();
      setMsg(null);
      const r = await apiFetch('/settings/retention', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ days: next, confirm_shorter: ok }) });
      setMsg(r.ok ? 'Saved.' : await errorText(r));
      setOk(false);
      router.refresh();
    }}>
      <p style={{ margin: 0 }}>Archived shipments are kept for <b>{label(days)}</b> after the archive date, then they can be deleted.</p>
      <div className="actions">
        <label className="visually-hidden" htmlFor="retention">Keep archived shipments for</label>
        <select id="retention" className="input" style={{ inlineSize: 'auto' }} value={choice} onChange={(e) => { setChoice(e.target.value); setOk(false); }}>
          <option value="1825">5 years (recommended)</option>
          <option value="365">365 days (the old setting)</option>
          <option value="custom">Another number of days</option>
        </select>
        {choice === 'custom' && <input className="input" style={{ inlineSize: 120 }} inputMode="numeric" aria-label="Days" value={custom} onChange={(e) => { setCustom(e.target.value); setOk(false); }} />}
        <button className="button" type="submit" disabled={!Number.isInteger(next) || next < 1 || next === days || (shorter && !ok)}>Save</button>
      </div>
      {shorter && (
        <div className="notice" role="alert">
          <p style={{ margin: '0 0 6px' }}><b>This is shorter than now.</b> Records can be deleted sooner. The GCC customs guide (control 5) says five calendar years; Qatar&apos;s own period for forwarders is not confirmed yet.</p>
          <label className="check-row"><input type="checkbox" checked={ok} onChange={(e) => setOk(e.target.checked)} />I understand. This change is written to the audit log.</label>
        </div>
      )}
      {msg && <p role="status" className="secondary" style={{ margin: 0 }}>{msg}</p>}
    </form>
  );
}
