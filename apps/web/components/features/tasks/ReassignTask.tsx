'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';
import { T } from '@/components/T';

/** Hands a task to someone else on the team: a small "Hand over" button that opens the list of people only when it is used. */
export function ReassignTask({ taskId, ownerId, people }: { taskId: string; ownerId: string; people: Array<{ id: string; display_name: string }> }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  if (!open) return <button type="button" className="task-hand" onClick={() => setOpen(true)}><T>Hand over</T></button>;
  return (
    <span className="task-hand-open">
      <label className="visually-hidden" htmlFor={`own-${taskId}`}><T>Owner</T></label>
      <select id={`own-${taskId}`} className="input" value={ownerId} onChange={async (e) => {
        if (e.target.value === ownerId) return;
        setErr(null);
        const r = await apiFetch(`/tasks/${encodeURIComponent(taskId)}/assign`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ user_id: e.target.value }) });
        if (!r.ok) return setErr(await errorText(r));
        setOpen(false);
        router.refresh();
      }}>
        {people.map((p) => <option key={p.id} value={p.id}>{p.display_name}</option>)}
      </select>
      <button type="button" className="task-hand" onClick={() => setOpen(false)}><T>Cancel</T></button>
      {err && <span className="form-error" role="alert"> {err}</span>}
    </span>
  );
}
