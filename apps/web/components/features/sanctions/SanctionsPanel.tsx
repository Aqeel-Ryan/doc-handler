'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';
import { Card } from '@/components/ui';

export interface Hit { id: string; subject_role: string; subject_name: string; list_name: string; list_version: string; list_date: string; entry_ref: string; entry_name: string; matched_on: string; matched_text: string; score: number; status: string; decided_by: string | null; decision_note: string | null }
export interface SanctionsState { blocked: boolean; reason: string | null; hits: Hit[]; last: { result: string; screened_at: string; lists: Array<{ list: string; version: string; list_date: string }> } | null; lists_configured: number; can_release: boolean }
export const fill = (s: string, v: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (_, k) => String(v[k] ?? ''));
const post = (path: string, body: unknown) => apiFetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

/** One hit with its decision controls (for the person who may decide). */
export function HitRow({ h, t, canDecide, onDone }: { h: Hit; t: Record<string, string>; canDecide: boolean; onDone: () => void }) {
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  async function decide(decision: 'false_positive' | 'released') {
    setBusy(true); setErr(null);
    const r = await post(`/sanctions/hits/${h.id}/decide`, { decision, note });
    setBusy(false);
    if (!r.ok) return setErr(await errorText(r));
    onDone();
  }
  return (
    <li data-testid="sanction-hit" data-status={h.status} style={{ border: '1px solid var(--hairline)', borderRadius: 'var(--r-button)', padding: 12, listStyle: 'none' }}>
      <p style={{ margin: 0 }} dir="auto"><b>{h.subject_name}</b> <span className="muted">({h.subject_role})</span> → <b>{h.entry_name}</b> <span className="muted">[{h.entry_ref}]</span></p>
      <p className="small muted" style={{ margin: '4px 0 0' }} dir="auto">{t.sx_list}: {h.list_name} {h.list_version} ({h.list_date}) · {t.sx_matched_on}: {t[`sx_mo_${h.matched_on}`]} “{h.matched_text}” · {t.sx_score}: {Math.round(h.score * 100)}% · {t[`sx_status_${h.status}`]}{h.decided_by ? ` · ${fill(t.sx_decided_by!, { who: h.decided_by })}` : ''}</p>
      {h.decision_note && <p className="small" style={{ margin: '4px 0 0' }} dir="auto">{h.decision_note}</p>}
      {h.status === 'open' && (canDecide ? (
        <div className="form-stack" style={{ marginBlockStart: 8 }}>
          <label className="field"><span>{t.sx_note}</span><input className="input" name={`note-${h.id}`} dir="auto" value={note} onChange={(e) => setNote(e.target.value)} /></label>
          <div className="actions">
            <button className="button" data-testid="hit-false-positive" disabled={busy} onClick={() => decide('false_positive')}>{t.sx_false_positive}</button>
            <button className="button danger" data-testid="hit-release" disabled={busy} onClick={() => decide('released')}>{t.sx_release}</button>
          </div>
          {err && <p className="form-error" role="alert">{err}</p>}
        </div>
      ) : <p className="small muted" style={{ margin: '6px 0 0' }}>{t.sx_only_officer}</p>)}
    </li>
  );
}

export function SanctionsPanel({ shipmentId, s, t, canScreen }: { shipmentId: string; s: SanctionsState; t: Record<string, string>; canScreen: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const status = s.blocked ? t.sx_blocked : !s.last ? t.sx_notscreened : s.last.result === 'no_lists' ? t.sx_nolists : s.hits.length ? t.sx_cleared : t.sx_clear;
  return (
    <Card className="card-pad" data-testid="sanctions-panel" data-blocked={s.blocked ? 'yes' : 'no'}>
      <div className="actions" style={{ justifyContent: 'space-between' }}>
        <h2 className="card-title" style={{ margin: 0 }}>{t.sx_title}</h2>
        {canScreen && <button className="button" data-testid="screen-now" disabled={busy} onClick={async () => { setBusy(true); await post(`/shipments/${shipmentId}/sanctions/screen`, {}); setBusy(false); router.refresh(); }}>{t.sx_screen_now}</button>}
      </div>
      <p className={s.blocked ? 'notice' : 'small'} role={s.blocked ? 'alert' : undefined} dir="auto" style={{ margin: '8px 0' }}>{status}</p>
      {s.last && s.last.result !== 'no_lists' && <p className="small muted" dir="auto" style={{ margin: 0 }}>{t.sx_against}: {s.last.lists.map((l) => `${l.list} ${l.version} (${l.list_date})`).join('; ')} {t.sx_on} {s.last.screened_at.slice(0, 10)}</p>}
      {s.hits.length > 0 && <ul style={{ padding: 0, display: 'grid', gap: 8, margin: '10px 0 0' }}>{s.hits.map((h) => <HitRow key={h.id} h={h} t={t} canDecide={s.can_release} onDone={() => router.refresh()} />)}</ul>}
    </Card>
  );
}
