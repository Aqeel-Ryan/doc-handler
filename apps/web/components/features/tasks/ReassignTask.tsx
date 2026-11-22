'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';
import { T } from '@/components/T';

/** Hands a task to someone else on the team. Shown only to people who may manage assignments. */
export function ReassignTask({ taskId, ownerId, people }: { taskId: string; ownerId: string; people: Array<{ id: string; display_name: string }> }) {
  const router = useRouter();
  const [err, setErr] = useState<string | null>(null);
  return (
    <span>
      <label className="visually-hidden" htmlFor={`own-${taskId}`}><T>Owner</T></label>
      <select id={`own-${taskId}`} className="input" value={ownerId} onChange={async (e) => {
        setErr(null);
        const r = await apiFetch(`/tasks/${encodeURIComponent(taskId)}/assign`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user_id: e.target.value }) });
        if (!r.ok) return setErr(await errorText(r));
        router.refresh();
      }}>
        {people.map((p) => <option key={p.id} value={p.id}>{p.display_name}</option>)}
      </select>
      {err && <span className="form-error" role="alert"> {err}</span>}
    </span>
  );
}
