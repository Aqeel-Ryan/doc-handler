'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';
import { Icon } from '@/components/ui';
import { T, useTr } from '@/components/T';

export interface Cite { type: string; ref: string; href: string }
export interface Answer { tool: string; answer: string; citations: Cite[]; created: { kind: string; href: string } | null }
export interface Turn { q: string; a: Answer }
interface Ctx {
  /** Newest first (the full page lists them that way); the docked panel shows them oldest first. */
  turns: Turn[]; busy: boolean; error: string | null; open: boolean; draft: string;
  setDraft: (s: string) => void; ask: (q?: string) => Promise<void>; openDock: () => void; minimise: () => void; loadHistory: () => void;
}
const AssistantContext = createContext<Ctx | null>(null);
export const useAssistant = (): Ctx => { const c = useContext(AssistantContext); if (!c) throw new Error('useAssistant outside AssistantProvider'); return c; };

/**
 * The assistant's conversation, kept above the pages (in the app layout), so it survives moving between pages and being minimised. The full page (/alex) and the docked chat read and write the same list.
 * What it can do is unchanged: it asks the same server route as the person, which uses the fixed tools as them; anything outbound still goes through the ApprovalGate.
 */
export function AssistantProvider({ children }: { children: React.ReactNode }) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState('');
  const loaded = useRef(false);
  const loadHistory = useCallback(() => {
    if (loaded.current) return;
    loaded.current = true;
    apiFetch('/alex/history').then((r) => (r.ok ? r.json() : [])).then((rows: Array<{ question: string; tool: string; answer: string; citations: Cite[] }>) => {
      // what was already asked in this session wins over what was stored (it is newer): history only fills the gap before it
      setTurns((now) => (now.length ? now : rows.map((x) => ({ q: x.question, a: { tool: x.tool, answer: x.answer, citations: x.citations ?? [], created: null } }))));
    }).catch(() => undefined);
  }, []);
  const ask = useCallback(async (question?: string) => {
    const q = (question ?? draft).trim();
    if (q.length < 2) return;
    setBusy(true); setError(null);
    const r = await apiFetch('/alex/ask', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ question: q }) });
    setBusy(false);
    if (!r.ok) { setError(await errorText(r)); return; }
    const a = (await r.json()) as Answer;
    setTurns((t) => [{ q, a }, ...t]);
    setDraft('');
  }, [draft]);
  const value: Ctx = { turns, busy, error, open, draft, setDraft, ask, openDock: () => { loadHistory(); setOpen(true); }, minimise: () => setOpen(false), loadHistory };
  return <AssistantContext.Provider value={value}>{children}</AssistantContext.Provider>;
}

/**
 * The launcher and the docked chat. Bottom right (bottom left in Arabic: the panel is placed with logical properties); a full-height sheet on phones. Opening puts the cursor in the input; Escape minimises
 * and returns to the launcher; Expand opens the full page with the same conversation. It sits above every page and map and below a modal dialog.
 */
export function AssistantDock() {
  const tr = useTr();
  const path = usePathname();
  const a = useAssistant();
  const fab = useRef<HTMLAnchorElement | HTMLButtonElement | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const wasOpen = useRef(false);
  const onFullPage = path.startsWith('/alex');
  useEffect(() => { if (a.open) input.current?.focus(); else if (wasOpen.current) fab.current?.focus(); wasOpen.current = a.open; }, [a.open]);
  useEffect(() => { if (a.open) list.current?.scrollTo({ top: list.current.scrollHeight }); }, [a.open, a.turns.length, a.busy]);
  if (onFullPage) return null;
  const chrono = [...a.turns].reverse();
  if (!a.open) {
    return (
      <button type="button" ref={(el) => { fab.current = el; }} className="aqeel-fab" aria-label={tr('Ask Aqeel')} title={tr('Ask Aqeel')} aria-haspopup="dialog" aria-expanded="false" data-testid="aqeel-open" onClick={a.openDock}>
        <Icon name="sparkles" size={26} />{a.turns.length > 0 && <span className="aqeel-dot" aria-hidden />}
      </button>
    );
  }
  return (
    <section className="assist-dock" role="dialog" aria-modal="false" aria-label={tr('Aqeel, the assistant')} data-testid="assistant-dock" onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); a.minimise(); } }}>
      <header className="assist-head">
        <b><T>Aqeel</T></b>
        <span className="assist-tools">
          <Link href="/alex" className="icon-btn" aria-label={tr('Expand to the full page')} title={tr('Expand to the full page')} data-testid="assistant-expand"><Icon name="expand" size={18} /></Link>
          <button type="button" className="icon-btn" aria-label={tr('Minimise')} title={tr('Minimise')} data-testid="assistant-minimise" onClick={a.minimise}><Icon name="minus" size={18} /></button>
        </span>
      </header>
      <div className="assist-list" ref={list} role="log" aria-live="polite" aria-label={tr('Conversation')}>
        {chrono.length === 0 && !a.busy && <p className="muted small" dir="auto"><T>Ask about your shipments, jobs, quotations, invoices and tasks. Aqeel looks things up as you and shows which records it used.</T></p>}
        {chrono.map((x, i) => (
          <div key={i} className="assist-turn" data-testid="assistant-turn">
            <p className="assist-q" dir="auto">{x.q}</p>
            <p className="assist-a" dir="auto">{x.a.answer}</p>
            {x.a.citations.length > 0 && <p className="small" style={{ margin: 0 }}><T>Records used</T>: {x.a.citations.map((c, j) => <span key={j}>{j ? ' · ' : ''}<Link href={c.href} dir="auto">{c.ref}</Link></span>)}</p>}
            {x.a.created && <p className="small" style={{ margin: 0 }}><T>Made for you</T>: <Link href={x.a.created.href}>{x.a.created.kind}</Link></p>}
          </div>
        ))}
        {a.busy && <p className="muted small" role="status"><T>Looking it up…</T></p>}
        {a.error && <p className="form-error" role="alert">{a.error}</p>}
      </div>
      <form className="assist-foot" onSubmit={(e) => { e.preventDefault(); void a.ask(); }}>
        <input ref={input} className="input" name="assistant-question" data-testid="assistant-input" dir="auto" autoComplete="off" value={a.draft} onChange={(e) => a.setDraft(e.target.value)} placeholder={tr('For example: where is J-26-00042?')} aria-label={tr('Your question')} />
        <button className="button primary" type="submit" disabled={a.busy || a.draft.trim().length < 2} data-testid="assistant-send"><T>Ask</T></button>
      </form>
    </section>
  );
}
