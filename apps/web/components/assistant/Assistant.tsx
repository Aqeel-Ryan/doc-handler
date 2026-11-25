'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { apiFetch, errorText } from '@/lib/client';
import { Icon } from '@/components/ui';
import { T, TD, useTr, useTrD } from '@/components/T';
import { uiText } from '@/lib/tr';
import { Ship } from '@/components/assistant/Ship';
import { Markdown } from '@/components/assistant/Markdown';

export interface Cite { type: string; ref: string; href: string }
export interface Answer { tool: string; answer: string; citations: Cite[]; created: { kind: string; href: string } | null }
export interface Turn { q: string; a: Answer; at: string }
interface Ctx {
  /** Newest first (the full page lists them that way); the docked panel shows them oldest first. */
  turns: Turn[]; busy: boolean; error: string | null; open: boolean; draft: string; name: string;
  setDraft: (s: string) => void; ask: (q?: string) => Promise<void>; openDock: () => void; minimise: () => void; loadHistory: () => void; newChat: () => void;
}
const AssistantContext = createContext<Ctx | null>(null);
/** A chat is fresh again after this much quiet: the screen starts empty and the earlier conversation stays in the person's history on the server. */
const FRESH_AFTER_MS = 30 * 60_000;
export const useAssistant = (): Ctx => { const c = useContext(AssistantContext); if (!c) throw new Error('useAssistant outside AssistantProvider'); return c; };

/**
 * The assistant's conversation, kept above the pages (in the app layout), so it survives moving between pages and being minimised. The full page (/alex) and the docked chat read and write the same list.
 * What it can do is unchanged: it asks the same server route as the person, which uses the fixed tools as them; anything outbound still goes through the ApprovalGate.
 */
export function AssistantProvider({ children, name = '' }: { children: React.ReactNode; name?: string }) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState('');
  const loaded = useRef(false);
  const loadHistory = useCallback(() => {
    if (loaded.current) return;
    loaded.current = true;
    apiFetch('/alex/history').then((r) => (r.ok ? r.json() : [])).then((all: Array<{ question: string; tool: string; answer: string; citations: Cite[]; created_at?: string }>) => {
      // Only the current session: the newest messages with no gap of more than 30 minutes between them, and only if the newest is itself recent. Newest first, as the server sends them.
      const rows: typeof all = [];
      let prev = Date.now();
      for (const x of all) { const t = x.created_at ? new Date(x.created_at).getTime() : prev; if (prev - t > FRESH_AFTER_MS) break; rows.push(x); prev = t; }
      // what was already asked in this session wins over what was stored (it is newer): history only fills the gap before it
      setTurns((now) => (now.length ? now : rows.map((x) => ({ q: x.question, a: { tool: x.tool, answer: x.answer, citations: x.citations ?? [], created: null }, at: x.created_at ?? new Date().toISOString() }))));
    }).catch(() => undefined);
  }, []);
  const ask = useCallback(async (question?: string) => {
    const q = (question ?? draft).trim();
    if (q.length < 2) return;
    setBusy(true); setError(null);
    // After a long quiet the conversation starts fresh.
    if (turns[0] && Date.now() - new Date(turns[0].at).getTime() > FRESH_AFTER_MS) setTurns([]);
    const r = await apiFetch('/alex/ask', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ question: q }) });
    setBusy(false);
    if (!r.ok) { setError(await errorText(r)); return; }
    const a = (await r.json()) as Answer;
    setTurns((t) => [{ q, a, at: new Date().toISOString() }, ...t]);
    setDraft('');
  }, [draft, turns]);
  // A new chat starts empty on screen; what was asked before stays in the person's history on the server.
  const newChat = useCallback(() => { loaded.current = true; setTurns([]); setError(null); setDraft(''); }, []);
  const value: Ctx = { turns, busy, error, open, draft, name, newChat, setDraft, ask, openDock: () => { loadHistory(); if (turns[0] && Date.now() - new Date(turns[0].at).getTime() > FRESH_AFTER_MS) setTurns([]); setOpen(true); }, minimise: () => setOpen(false), loadHistory };
  return <AssistantContext.Provider value={value}>{children}</AssistantContext.Provider>;
}

/** Starter questions for the page the person is on (the assistant answers them like any question: same tools, same permissions). */
export const starters = (path: string): string[] => {
  if (/^\/jobs\/[0-9a-f-]{36}/.test(path)) return [uiText("What's missing on this job?"), uiText('Draft a delay update'), uiText('Where is this shipment?')];
  if (path.startsWith('/tasks')) return [uiText('What should I do first?'), uiText('Which jobs are at risk?')];
  if (path.startsWith('/inbox')) return [uiText('Which mails are waiting for me?'), uiText('Which enquiries are not allocated?')];
  if (path.startsWith('/modules/quotes') || path.startsWith('/quotes')) return [uiText('Which quotes are waiting for the customer?'), uiText('Which enquiries need a quote?')];
  return [uiText('What needs me now?'), uiText('Which jobs are at risk?')];
};

/**
 * The launcher and the docked chat. Bottom right (bottom left in Arabic: placed with logical properties); a full-height sheet on phones. Opening puts the cursor in the input; Escape minimises and
 * returns to the launcher; Expand opens the full page with the same conversation; New chat clears the screen. A small ship bobs on the launcher (hover only) and sails across the header while the
 * assistant works. It sits above every page and map and below a modal dialog.
 */
export function AssistantDock() {
  const tr = useTr();
  const trd = useTrD();
  const path = usePathname();
  const a0 = useAssistant();
  // The company's own name for the assistant; empty means the default, which is shown in the person's language.
  const a = { ...a0, name: a0.name || tr('MARSA Assistant') };
  const fab = useRef<HTMLAnchorElement | HTMLButtonElement | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const wasOpen = useRef(false);
  const onFullPage = path.startsWith('/alex');
  useEffect(() => { if (a.open) input.current?.focus(); else if (wasOpen.current) fab.current?.focus(); wasOpen.current = a.open; }, [a.open]);
  useEffect(() => { if (a.open) list.current?.scrollTo({ top: list.current.scrollHeight }); }, [a.open, a.turns.length, a.busy]);
  if (onFullPage) return null;
  const chrono = [...a.turns].reverse();
  const at = (iso: string) => { try { return new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }); } catch { return ''; } };
  if (!a.open) {
    return (
      <button type="button" ref={(el) => { fab.current = el; }} className="aqeel-fab" aria-label={tr('Ask {name}', { name: a.name })} title={tr('Ask {name}', { name: a.name })} aria-haspopup="dialog" aria-expanded="false" data-testid="aqeel-open" onClick={a.openDock}>
        <Ship size={34} className="ship-bob" />{a.turns.length > 0 && <span className="aqeel-dot" aria-hidden />}
      </button>
    );
  }
  return (
    <section className="assist-dock" role="dialog" aria-modal="false" aria-label={tr('{name}, the assistant', { name: a.name })} data-testid="assistant-dock" onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); a.minimise(); } }}>
      <header className="assist-head">
        <span className="assist-title"><b dir="auto" data-testid="assistant-name">{a.name}</b><small data-testid="assistant-status" data-busy={a.busy ? '' : undefined}>{a.busy ? tr('Working on it…') : tr('Ready')}</small></span>
        <span className="assist-tools">
          <button type="button" className="icon-btn" aria-label={tr('New chat')} title={tr('New chat')} data-testid="assistant-new" onClick={a.newChat}><Icon name="plus" size={18} /></button>
          <Link href="/alex" className="icon-btn" aria-label={tr('Expand to the full page')} title={tr('Expand to the full page')} data-testid="assistant-expand"><Icon name="expand" size={18} /></Link>
          <button type="button" className="icon-btn" aria-label={tr('Minimise')} title={tr('Minimise')} data-testid="assistant-minimise" onClick={a.minimise}><Icon name="minus" size={18} /></button>
        </span>
      </header>
      <div className="assist-sea" aria-hidden data-busy={a.busy ? '' : undefined}><Ship size={26} className="ship-sail" /></div>
      <div className="assist-list" ref={list} role="log" aria-live="polite" aria-label={tr('Conversation')}>
        {chrono.length === 0 && !a.busy && (
          <div className="assist-empty" data-testid="assistant-empty">
            <Ship size={64} className="ship-calm" />
            <p dir="auto"><T>Hello! Ask me about your jobs, quotes and shipments.</T></p>
            <div className="assist-starters" data-testid="assistant-starters">
              {starters(path).map((q) => <button key={q} type="button" className="chip-btn" onClick={() => void a.ask(trd(q))}><TD>{q}</TD></button>)}
            </div>
          </div>
        )}
        {chrono.map((x, i) => (
          <div key={i} className="assist-turn" data-testid="assistant-turn">
            <p className="assist-q" dir="auto" title={at(x.at)}>{x.q}</p>
            <div className="assist-a" title={at(x.at)} data-testid="assistant-answer"><Markdown text={x.a.answer} /></div>
            {x.a.citations.length > 0 && <p className="small" style={{ margin: 0 }}><T>Records used</T>: {x.a.citations.map((c, j) => <span key={j}>{j ? ' · ' : ''}<Link href={c.href} dir="auto">{c.ref}</Link></span>)}</p>}
            {x.a.created && <p className="small" style={{ margin: 0 }}><T>Made for you</T>: <Link href={x.a.created.href}>{x.a.created.kind}</Link></p>}
          </div>
        ))}
        {a.error && <p className="form-error" role="alert">{a.error}</p>}
      </div>
      <form className="assist-foot" onSubmit={(e) => { e.preventDefault(); void a.ask(); }}>
        <input ref={input} className="input" name="assistant-question" data-testid="assistant-input" dir="auto" autoComplete="off" value={a.draft} onChange={(e) => a.setDraft(e.target.value)} placeholder={tr('For example: where is J-26-00042?')} aria-label={tr('Your question')} />
        <button className="button primary" type="submit" disabled={a.busy || a.draft.trim().length < 2} data-testid="assistant-send"><T>Ask</T></button>
      </form>
    </section>
  );
}
