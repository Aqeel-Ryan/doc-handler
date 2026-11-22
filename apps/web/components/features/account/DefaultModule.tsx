'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';
import { T } from '@/components/T';

const LABEL: Record<string, string> = { inbox: 'Inbox', documents: 'Document check', bookings: 'Bookings', quotes: 'Quotes', customs: 'Customs', tracking: 'Track and trace', invoices: 'Invoices', insights: 'Insights' };

/** The module you land in after signing in. Blank: chosen by your role. */
export function DefaultModule({ modules, current }: { modules: string[]; current: string | null }) {
  const router = useRouter();
  const [err, setErr] = useState<string | null>(null);
  return (
    <div className="form-stack">
      <label className="field"><span><T>After I sign in, take me to</T></span>
        <select className="input" defaultValue={current ?? ''} onChange={async (e) => {
          setErr(null);
          const r = await apiFetch('/auth/default-module', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ module: e.target.value || null }) });
          if (!r.ok) return setErr(await errorText(r));
          router.refresh();
        }}>
          <option value=""><T>Whatever suits my role</T></option>
          {modules.filter((m) => m in LABEL).map((m) => <option key={m} value={m}>{LABEL[m]}</option>)}
        </select>
      </label>
      {err && <p className="form-error" role="alert" style={{ margin: 0 }}>{err}</p>}
    </div>
  );
}
