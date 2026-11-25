'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';
import { T, useTr } from '@/components/T';

/** What the company calls its assistant. Empty means the neutral default, "MARSA Assistant". Owner and Managers. */
export function AssistantName({ name }: { name: string }) {
  const tr = useTr();
  const router = useRouter();
  const [v, setV] = useState(name);
  const [err, setErr] = useState<string | null>(null);
  async function save(e: React.FormEvent) {
    e.preventDefault(); setErr(null);
    const r = await apiFetch('/assistant/settings', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: v.trim() || null }) });
    if (!r.ok) return setErr(await errorText(r));
    router.refresh();
  }
  return (
    <form onSubmit={save} className="form-stack" data-testid="assistant-name-form">
      <h2 className="card-title"><T>Assistant name</T></h2>
      <p className="secondary" style={{ margin: 0 }}><T>What the assistant is called in your company. Leave empty for the default.</T></p>
      <div className="actions">
        <input className="input" name="assistant-name" dir="auto" maxLength={40} value={v} onChange={(e) => setV(e.target.value)} placeholder={tr("MARSA Assistant")} aria-label={tr('Assistant name')} />
        <button className="button primary" type="submit"><T>Save name</T></button>
      </div>
      {err && <p className="form-error" role="alert">{err}</p>}
    </form>
  );
}
