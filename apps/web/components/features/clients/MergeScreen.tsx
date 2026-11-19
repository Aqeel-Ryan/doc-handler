'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';
import { Card } from '@/components/ui';

interface C { id: string; name: string; cr_no: string | null; tax_no: string | null }
export interface DupData { groups: Array<{ kind: 'number' | 'name'; a: C; b: C; reasons: string[] }>; log: Array<{ id: string; merged_at: string; winner_name: string; loser_name: string; undone_at: string | null; bookings: number; can_undo: boolean }> }
const fill = (s: string, v: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (_, k) => String(v[k] ?? ''));
const post = (path: string, body: unknown) => apiFetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

/** One pair at a time: a person picks the one to keep, then confirms. Nothing merges by itself. Every merge is in the log below, with Undo. */
export function MergeScreen({ data, t }: { data: DupData; t: Record<string, string> }) {
  const router = useRouter();
  const [keep, setKeep] = useState<Record<number, 'a' | 'b'>>({});
  const [confirm, setConfirm] = useState<number | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function run(fn: () => Promise<Response>) { setBusy(true); setErr(null); const r = await fn(); setBusy(false); if (!r.ok) return setErr(await errorText(r)); setConfirm(null); router.refresh(); }
  return (
    <>
      {err && <p className="form-error" role="alert">{err}</p>}
      {data.groups.length === 0 ? <p data-testid="no-dups">{t.cl_d_none}</p> : data.groups.map((g, i) => {
        const k = keep[i] ?? 'a', winner = g[k], loser = g[k === 'a' ? 'b' : 'a'];
        return (
          <Card as="section" key={`${g.a.id}-${g.b.id}`} style={{ padding: 20, marginBlockEnd: 16 }} data-testid="dup-pair" data-kind={g.kind}>
            <p className="small muted"><b>{g.kind === 'number' ? t.cl_d_number : t.cl_d_name}</b>: {g.reasons.join(', ')}</p>
            {(['a', 'b'] as const).map((side) => (
              <label key={side} className="row" style={{ display: 'flex', gap: 10, alignItems: 'center', marginBlock: 6 }}>
                <input type="radio" name={`keep-${i}`} checked={k === side} onChange={() => { setKeep({ ...keep, [i]: side }); setConfirm(null); }} />
                <span dir="auto"><b>{g[side].name}</b> {[g[side].cr_no && `CR ${g[side].cr_no}`, g[side].tax_no && `${t.cl_tax} ${g[side].tax_no}`].filter(Boolean).join(' · ')}</span>
                {k === side && <span className="pill ok">{t.cl_d_keep}</span>}
              </label>
            ))}
            {confirm === i ? (
              <div className="actions">
                <b dir="auto">{fill(t.cl_d_confirm, { loser: loser.name, winner: winner.name })}</b>
                <button className="button primary" data-testid="confirm-merge" disabled={busy} onClick={() => run(() => post('/clients/merge', { winner_id: winner.id, loser_id: loser.id }))}>{t.cl_d_merge}</button>
                <button className="button" onClick={() => setConfirm(null)}>{t.cl_d_cancel}</button>
              </div>
            ) : <button className="button" data-testid="merge" onClick={() => setConfirm(i)}>{t.cl_d_merge}</button>}
          </Card>
        );
      })}
      {data.log.length > 0 && (
        <Card as="section" style={{ padding: 20 }}>
          <h2>{t.cl_d_log}</h2>
          <ul data-testid="merge-log" style={{ listStyle: 'none', padding: 0 }}>
            {data.log.map((m) => (
              <li key={m.id} data-merge-id={m.id} style={{ display: 'flex', gap: 10, alignItems: 'center', marginBlock: 6 }}>
                <span dir="auto">{m.loser_name} → {m.winner_name} · {m.merged_at.slice(0, 10)} · {fill(t.cl_d_bookings, { n: m.bookings })}</span>
                {m.undone_at ? <span className="muted">{t.cl_d_undone}</span> : m.can_undo && <button className="button" data-testid="undo-merge" disabled={busy} onClick={() => run(() => post(`/clients/merge/${m.id}/undo`, {}))}>{t.cl_d_undo}</button>}
              </li>
            ))}
          </ul>
        </Card>
      )}
    </>
  );
}
