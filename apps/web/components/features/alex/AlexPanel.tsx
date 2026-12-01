'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';
import { Card } from '@/components/ui';
import { useAssistant, starters } from '@/components/assistant/Assistant';
import { Ship } from '@/components/assistant/Ship';
import { Markdown } from '@/components/assistant/Markdown';
import { T, TD, useTrD } from '@/components/T';

interface Change { id: string; kind: string; request: string; preview: Record<string, unknown>; impact: { note: string; current: number; after: number; included: number | null }; status: string; requested_by: string }
const post = (path: string, body: unknown) => apiFetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

export function AlexPanel({ t, changes, requests, canApprove }: { t: Record<string, string>; changes: Change[]; requests: Array<{ id: string; request: string; why_code: string }>; canApprove: boolean }) {
  const router = useRouter();
  const trd = useTrD();
  // The conversation is shared with the docked chat: asking here or there is the same conversation.
  const { turns, busy: asking, error: askError, draft: q, setDraft: setQ, ask, loadHistory } = useAssistant();
  useEffect(() => { loadHistory(); }, [loadHistory]);
  const [b, setB] = useState('');
  const [built, setBuilt] = useState<any>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function send() { await ask(); router.refresh(); }
  return (
    <>
      <section className="chat-page" data-testid="chat-page">
        <div className="chat-scroll">
          {turns.length === 0 && (
            <div className="assist-empty chat-empty">
              <Ship size={96} className="ship-calm" />
              <p dir="auto"><T>Hello! Ask me about your jobs, quotes and shipments.</T></p>
              <div className="assist-starters">{starters('/').map((x) => <button key={x} type="button" className="chip-btn" onClick={() => void ask(trd(x))}><TD>{x}</TD></button>)}</div>
            </div>
          )}
          {[...turns].reverse().map((x, i) => (
            <div key={i} data-testid="alex-turn" className="assist-turn chat-turn">
              <p className="assist-q" dir="auto">{x.q}</p>
              <div className="assist-a" data-testid="alex-answer"><Markdown text={x.a.answer} /></div>
              {x.a.citations.length > 0 && <p className="small" style={{ margin: 0 }}>{t.ax_used}: {x.a.citations.map((c, j) => <span key={j}>{j ? ' · ' : ''}<Link href={c.href} dir="auto">{c.ref}</Link></span>)}</p>}
              {x.a.created && <p className="small" style={{ margin: 0 }}>{t.ax_made}: <Link href={x.a.created.href}>{x.a.created.kind}</Link></p>}
            </div>
          ))}
        </div>
        <div className="chat-bar actions">
          <input className="input" name="alex-question" data-testid="alex-question" dir="auto" placeholder={t.ax_placeholder} value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') send(); }} style={{ flex: 1 }} />
          <button className="button primary" data-testid="alex-send" disabled={asking || q.trim().length < 2} onClick={send}>{t.ax_send}</button>
        </div>
      </section>
      <Card className="card-pad" style={{ marginBlockEnd: 16 }}>
        <h2 className="card-title">{t.ax_build}</h2>
        <p className="small muted" dir="auto">{t.ax_build_intro}</p>
        <div className="actions"><input className="input" name="alex-build" data-testid="alex-build" dir="auto" placeholder={t.ax_build_placeholder} value={b} onChange={(e) => setB(e.target.value)} style={{ flex: 1 }} /><button className="button" data-testid="alex-propose" disabled={busy || b.trim().length < 3} onClick={async () => { setBusy(true); setErr(null); const r = await post('/alex/build', { request: b }); setBusy(false); if (!r.ok) return setErr(await errorText(r)); setBuilt(await r.json()); router.refresh(); }}>{t.ax_propose}</button></div>
        {built && (
          <div data-testid="build-outcome" data-outcome={built.outcome} style={{ marginBlockStart: 10 }}>
            {built.outcome === 'proposed' ? (<>
              <p style={{ margin: 0 }}><b>{t.ax_preview}:</b> <span dir="auto">{String(built.preview.summary)}</span></p>
              {built.preview.subject != null && <p className="small" dir="auto" style={{ margin: '2px 0' }}>{String(built.preview.subject)}<br />{String(built.preview.body)}</p>}
              <p className="small" style={{ margin: '4px 0 0' }}><b>{t.ax_impact}:</b> {built.impact.note}</p>
              <p className="small muted" style={{ margin: 0 }}>{built.needs}</p>
            </>) : <p dir="auto" style={{ margin: 0 }}>{built.message}</p>}
          </div>
        )}
      </Card>
      {changes.length > 0 && (
        <Card className="card-pad" style={{ marginBlockEnd: 16 }}>
          <h2 className="card-title">{t.ax_changes}</h2>
          <ul style={{ listStyle: 'none', padding: 0, margin: 0, display: 'grid', gap: 10 }}>{changes.map((c) => (
            <li key={c.id} data-testid="config-change" data-status={c.status}>
              <b dir="auto">{String(c.preview.summary ?? c.kind)}</b> <span className="small muted">{c.status === 'proposed' ? t.ax_waiting : c.status === 'applied' ? t.ax_applied : t.ax_rejected}</span>
              <div className="small muted" dir="auto">{c.impact.note}</div>
              {c.status === 'proposed' && canApprove && <div className="actions"><button className="button primary" data-testid="approve-change" onClick={async () => { const r = await post(`/alex/changes/${c.id}/approve`, {}); if (!r.ok) setErr(await errorText(r)); router.refresh(); }}>{t.ax_approve}</button><button className="button" onClick={async () => { await post(`/alex/changes/${c.id}/reject`, {}); router.refresh(); }}>{t.ax_reject}</button></div>}
            </li>))}</ul>
        </Card>
      )}
      {requests.length > 0 && <Card className="card-pad"><h2 className="card-title">{t.ax_requests}</h2><ul style={{ margin: 0 }}>{requests.map((r) => <li key={r.id} data-testid="change-request" dir="auto">{r.request} <span className="small muted">({r.why_code})</span></li>)}</ul></Card>}
      {(err || askError) && <p className="form-error" role="alert">{err ?? askError}</p>}
    </>
  );
}
