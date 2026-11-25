'use client';
import { useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';
import { useTr } from '@/components/T';

export interface UncertainPort { raw: string; rows?: number; field?: string; suggestions: Array<{ code: string; country: string; name: string; score: number }> }

/** A port MARSA is not sure of: the person picks a suggestion (or types a UN/LOCODE) and confirms. It is saved as the company's alias. */
export function PortConfirm({ ports, t, onDone }: { ports: UncertainPort[]; t: Record<string, string>; onDone: () => void }) {
  const tr = useTr();
  const [pick, setPick] = useState<Record<string, string>>(Object.fromEntries(ports.map((p) => [p.raw, p.suggestions[0]?.code ?? ''])));
  const [err, setErr] = useState<string | null>(null);
  if (!ports.length) return null;
  return (
    <div data-testid="port-questions" className="notice" role="note" style={{ marginBlock: 8 }}>
      <b>{t.pt_title}</b> <span className="small">{t.pt_note}</span>
      {ports.map((p) => (
        <div key={p.raw} className="actions" data-testid="port-question" style={{ marginBlockStart: 6, alignItems: 'end' }}>
          <span dir="auto"><b>“{p.raw}”</b>{p.rows ? ` (${p.rows})` : ''}</span>
          <select className="input" name={`port-${p.raw}`} value={pick[p.raw] ?? ''} onChange={(e) => setPick({ ...pick, [p.raw]: e.target.value })}>
            <option value="">{t.pt_choose}</option>
            {p.suggestions.map((s) => <option key={s.code} value={s.code}>{s.name} ({s.code})</option>)}
          </select>
          <input className="input" name={`code-${p.raw}`} placeholder={tr('Port code (5 letters)')} maxLength={5} style={{ inlineSize: 110 }} value={pick[p.raw] ?? ''} onChange={(e) => setPick({ ...pick, [p.raw]: e.target.value.toUpperCase() })} />
          <button className="button" data-testid="confirm-port" disabled={!pick[p.raw]} onClick={async () => {
            setErr(null);
            const r = await apiFetch('/ports/aliases', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ alias: p.raw, code: pick[p.raw] }) });
            if (!r.ok) return setErr(await errorText(r));
            onDone();
          }}>{t.pt_confirm}</button>
        </div>
      ))}
      {err && <p className="form-error" role="alert">{err}</p>}
    </div>
  );
}
