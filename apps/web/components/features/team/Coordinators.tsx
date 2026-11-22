'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';
import { T } from '@/components/T';

export interface CoordinatorData {
  coordinators: Array<{ id: string; display_name: string }>;
  managers: Array<{ id: string; display_name: string }>;
  assignments: Array<{ coordinator_id: string; sales_manager_id: string }>;
  coordinator_sees_margins: boolean;
}
const json = { 'content-type': 'application/json' };

/** Which Sales managers each Sales coordinator works for (they then see those managers' shipments), and whether coordinators may see margins. */
export function Coordinators({ d }: { d: CoordinatorData }) {
  const router = useRouter();
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const post = async (path: string, body: unknown, key: string) => {
    setBusy(key); setErr(null);
    const r = await apiFetch(path, { method: 'POST', headers: json, body: JSON.stringify(body) });
    setBusy(null);
    if (!r.ok) return setErr(await errorText(r));
    router.refresh();
  };
  if (d.coordinators.length === 0) return <p className="secondary" style={{ margin: 0 }}><T>No one is a Sales coordinator yet. Invite someone with that role, or change a person&apos;s role above.</T></p>;
  return (
    <div className="form-stack">
      {err && <p className="form-error" role="alert" style={{ margin: 0 }}>{err}</p>}
      {d.coordinators.map((c) => {
        const mine = new Set(d.assignments.filter((a) => a.coordinator_id === c.id).map((a) => a.sales_manager_id));
        return (
          <fieldset key={c.id} style={{ border: 0, padding: 0, margin: 0 }}>
            <legend><b>{c.display_name}</b> <T>works for</T></legend>
            {d.managers.length === 0 && <p className="secondary"><T>There are no Sales managers to choose from.</T></p>}
            {d.managers.map((m) => (
              <label key={m.id} style={{ display: 'flex', gap: 8, alignItems: 'center', minBlockSize: 32 }}>
                <input type="checkbox" checked={mine.has(m.id)} disabled={busy === c.id}
                  onChange={(e) => post(`/team/coordinators/${c.id}`, { sales_manager_ids: [...(e.target.checked ? [...mine, m.id] : [...mine].filter((x) => x !== m.id))] }, c.id)} />
                {m.display_name}
              </label>
            ))}
            {mine.size === 0 && d.managers.length > 0 && <p className="small muted" style={{ margin: 0 }}><T>Until a manager is ticked,</T> {c.display_name} <T>sees no shipments.</T></p>}
          </fieldset>
        );
      })}
      <label style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
        <input type="checkbox" checked={d.coordinator_sees_margins} disabled={busy === 'margins'} onChange={(e) => post('/team/coordinators/margins', { allowed: e.target.checked }, 'margins')} />
        <T>Coordinators may see margins (off: costs and margins are hidden from them)</T>
      </label>
    </div>
  );
}
