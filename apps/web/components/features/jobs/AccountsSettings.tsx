'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';
import { T, useTr } from '@/components/T';

export function AccountsSettingsForm({ s }: { s: { credit_days: number; payment_instructions: string | null } }) {
  const tr = useTr();
  const router = useRouter();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  return (
    <form className="form-stack" onSubmit={async (e) => {
      e.preventDefault();
      const f = new FormData(e.currentTarget);
      const r = await apiFetch('/accounts/settings', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ credit_days: Number(f.get('days')), payment_instructions: String(f.get('instr') ?? '').trim() || null }) });
      setMsg(r.ok ? { ok: true, text: tr('Saved.') } : { ok: false, text: await errorText(r) });
      router.refresh();
    }}>
      <label className="field"><span><T>Customers pay within (days)</T></span><input className="input" name="days" type="number" min={0} max={365} defaultValue={s.credit_days} /></label>
      <label className="field"><span><T>How to pay (printed on every invoice and reminder)</T></span><textarea className="input" name="instr" rows={4} defaultValue={s.payment_instructions ?? ''} placeholder={tr('Bank, account name, IBAN…')} style={{ fontFamily: 'inherit' }} /></label>
      {msg && <p className={msg.ok ? 'notice ok' : 'form-error'} role={msg.ok ? 'status' : 'alert'} style={{ margin: 0 }}>{msg.text}</p>}
      <div><button className="button" type="submit"><T>Save</T></button></div>
    </form>
  );
}
