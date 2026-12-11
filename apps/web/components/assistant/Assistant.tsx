'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { apiFetch, errorText, json } from '@/lib/client';
import { NOT_KEPT, type AqeelAnswer, type AqeelDraft, type AqeelStatus, type CardEntry, type CardView, type StoredMessage, type Turn } from '@/lib/aqeel';
import { safeFrom } from '@/lib/words';
import { paneHref, paneLink } from '@/lib/pane';
import { Icon } from '@/components/ui';
import { T, useTr } from '@/components/T';
import { Ship } from './Ship';
import { Plane, Truck } from './Transport';
import { Markdown } from './Markdown';
import { ConfirmCard } from './ConfirmCard';
import { DraftBlock } from './DraftBlock';

interface Ctx {
  status: AqeelStatus | null; turns: Turn[]; busy: boolean; error: string | null; open: boolean; draft: string;
  setDraft: (s: string) => void; ask: (input: { question: string } | { starter: string; label: string }) => Promise<void>; openDock: () => void; minimise: () => void; newChat: (close?: boolean) => Promise<void>;
  confirm: (e: CardEntry) => Promise<void>; showAgain: (e: CardEntry) => Promise<void>; dismiss: (e: CardEntry) => Promise<void>; useTyped: (messageId: string) => Promise<string | null>;
}
const AqeelContext = createContext<Ctx | null>(null);
export const useAqeel = (): Ctx => { const c = useContext(AqeelContext); if (!c) throw new Error('useAqeel outside AssistantProvider'); return c; };

async function fetchCard(id: string): Promise<CardView | null> {
  const r = await apiFetch(`/aqeel/cards/${encodeURIComponent(id)}`);
  return r.ok ? ((await r.json()) as { card: CardView }).card : null;
}
/** A card from an earlier visit, as it stands now: a superseded one is followed to the card that replaced it. */
async function latestCard(id: string): Promise<CardView | null> {
  let card = await fetchCard(id);
  for (let i = 0; card?.state === 'superseded' && card.supersededBy && i < 5; i++) card = (await fetchCard(card.supersededBy)) ?? card;
  return card;
}

async function history(messages: StoredMessage[]): Promise<Turn[]> {
  const turns: Turn[] = [];
  for (const m of messages) {
    if (m.role === 'user') { turns.push({ key: m.id, at: m.createdAt, question: m.text, answer: null, records: [], cards: [], drafts: [] }); continue; }
    const last = turns[turns.length - 1];
    const turn = last && last.answer === null ? last : (turns.push({ key: m.id, at: m.createdAt, question: null, answer: null, records: [], cards: [], drafts: [] }), turns[turns.length - 1]!);
    turn.answer = m.text;
    turn.notKept = m.tainted && m.text === NOT_KEPT;
    turn.records = m.links.map((l) => ({ type: 'rfq', id: l.id, reference: l.reference, label: l.reference, href: l.href }));
    const cards = await Promise.all(m.cardIds.map(latestCard));
    turn.cards = [...new Map(cards.filter((c): c is CardView => !!c).map((c) => [c.id, { view: c }])).values()];
  }
  return turns;
}

/**
 * Aqeel's conversation, kept above the pages (in the app layout), so it survives moving between pages and being minimised.
 * Nothing here acts by itself: a card's button calls the normal route the card names, with the person's own session.
 */
export function AssistantProvider({ children, initial }: { children: React.ReactNode; initial: AqeelStatus | null }) {
  const router = useRouter();
  const tr = useTr();
  const [status, setStatus] = useState(initial);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState('');
  const loaded = useRef(false);
  const conversationVersion = useRef(0);
  // the layout reads the status again when a page asks for a refresh (the Owner saved the settings)
  useEffect(() => { setStatus(initial); if (initial && !initial.enabled) setOpen(false); }, [initial]);

  const refreshStatus = useCallback(async () => {
    const r = await apiFetch('/aqeel/status').catch(() => null);
    if (r?.ok) setStatus((await r.json()) as AqeelStatus);
  }, []);

  const loadHistory = useCallback(async () => {
    if (loaded.current) return;
    loaded.current = true;
    const version = conversationVersion.current;
    const r = await apiFetch('/aqeel/conversation').catch(() => null);
    if (version !== conversationVersion.current) return;
    if (!r?.ok) { loaded.current = false; return; }
    const before = await history(((await r.json()) as { messages: StoredMessage[] }).messages);
    if (version === conversationVersion.current) setTurns((now) => (now.length ? now : before));
  }, []);

  const patchCard = useCallback((id: string, patch: Partial<CardEntry>) => {
    setTurns((all) => all.map((t) => ({ ...t, cards: t.cards.map((c) => (c.view.id === id ? { ...c, ...patch } : c)) })));
  }, []);

  const ask: Ctx['ask'] = async (input) => {
    if (busy) return;
    const question = 'question' in input ? input.question.trim() : input.label;
    if (!question) return;
    const key = `local-${Date.now()}`;
    loaded.current = true;
    setBusy(true); setError(null);
    setTurns((t) => [...t, { key, at: new Date().toISOString(), question, answer: null, records: [], cards: [], drafts: [] }]);
    try {
      const r = await apiFetch('/aqeel/ask', json('POST', 'question' in input ? { question } : { starter: input.starter }));
      if (!r.ok) {
        setError(await errorText(r));
        setTurns((t) => t.filter((x) => x.key !== key));
        await refreshStatus();
        return;
      }
      const a = (await r.json()) as AqeelAnswer;
      const cards: CardEntry[] = a.cards.map((view) => ({ view, body: view.route?.body, fresh: true }));
      setTurns((t) => t.map((x) => (x.key === key ? { ...x, answer: a.answer, records: a.records, cards, drafts: a.drafts } : x)));
      setStatus((s) => (s ? { ...s, cap: a.cap } : s));
      if ('question' in input) setDraft('');
      if (a.drafts.length) router.refresh();
    } catch {
      setTurns((t) => t.filter((x) => x.key !== key));
      setError(tr('Aqeel did not answer. Try again in a moment.'));
    } finally {
      setBusy(false);
    }
  };

  const confirm: Ctx['confirm'] = async (entry) => {
    const { route, id, action } = entry.view;
    if (!route || entry.busy) return;
    patchCard(id, { busy: true, note: null });
    let note: string | null = null, createdHref: string | undefined;
    try {
      const r = await apiFetch(route.path, { method: route.method, headers: { 'content-type': 'application/json', ...route.headers }, body: JSON.stringify(route.body) });
      if (!r.ok) note = await errorText(r);
      else if (action === 'create_rfq') {
        const made = (await r.json().catch(() => null)) as { id?: string } | null;
        if (made?.id) createdHref = paneHref(made.id, 'check_request');
      }
      const now = await fetchCard(id);
      // 409 because it changed: the server answers with a NEW card, which takes this one's place, with the reason above it
      patchCard(id, { busy: false, note, createdHref, ...(now ? { view: now, fresh: false } : {}) });
      router.refresh();
    } catch {
      patchCard(id, { busy: false, note: tr('No answer came back. Check the RFQ before trying again.') });
    }
  };

  const showAgain: Ctx['showAgain'] = async (entry) => {
    const id = entry.view.id;
    patchCard(id, { busy: true, note: null });
    const r = await apiFetch(`/aqeel/cards/${id}/show-again`, { method: 'POST' });
    if (!r.ok) { patchCard(id, { busy: false, note: await errorText(r) }); return; }
    patchCard(id, { busy: false, view: ((await r.json()) as { card: CardView }).card, fresh: true });
  };

  const dismiss: Ctx['dismiss'] = async (entry) => {
    const id = entry.view.id;
    patchCard(id, { busy: true });
    const r = await apiFetch(`/aqeel/cards/${id}/dismiss`, { method: 'POST' });
    if (!r.ok) { patchCard(id, { busy: false, note: await errorText(r) }); return; }
    const now = await fetchCard(id);
    patchCard(id, { busy: false, note: null, ...(now ? { view: now } : {}) });
  };

  const useTyped: Ctx['useTyped'] = async (messageId) => {
    const r = await apiFetch(`/aqeel/drafts/${messageId}/use-typed`, { method: 'POST' });
    if (!r.ok) return errorText(r);
    const { draft: back } = (await r.json()) as { draft: AqeelDraft };
    setTurns((all) => all.map((t) => ({ ...t, drafts: t.drafts.map((d) => (d.messageId === messageId ? back : d)) })));
    router.refresh();
    return null;
  };

  const newChat = async (close = false) => {
    setBusy(true);
    const r = await apiFetch('/aqeel/conversation', { method: 'DELETE' }).catch(() => null);
    setBusy(false);
    if (!r?.ok) { setError(r ? await errorText(r) : tr('The service is not answering. Try again in a moment.')); return; }
    conversationVersion.current += 1;
    loaded.current = true;
    setTurns([]); setError(null); setDraft('');
    if (close) setOpen(false);
  };

  const value: Ctx = {
    status, turns, busy, error, open, draft, setDraft, ask, newChat, confirm, showAgain, dismiss, useTyped,
    openDock: () => { setOpen(true); void loadHistory(); void refreshStatus(); }, minimise: () => setOpen(false),
  };
  return <AqeelContext.Provider value={value}>{children}</AqeelContext.Provider>;
}

/**
 * The launcher and the docked chat: bottom end (left in Arabic, by logical properties), a full-height sheet on phones. Opening puts the cursor in the box; Escape minimises and returns
 * to the launcher. The transport animation stays visible while the chat is open.
 */
export function AssistantDock() {
  const a = useAqeel();
  const tr = useTr();
  const fab = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const dock = useRef<HTMLElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const wasOpen = useRef(false);
  const reached = !!a.status?.cap.reached;
  useEffect(() => {
    if (a.open) (reached || window.matchMedia('(max-width: 600px)').matches ? dock.current : input.current)?.focus();
    else if (wasOpen.current) fab.current?.focus();
    wasOpen.current = a.open;
  }, [a.open]);
  useEffect(() => {
    if (a.open && list.current) list.current.scrollTop = a.turns.length || a.busy ? list.current.scrollHeight : 0;
  }, [a.open, a.turns.length, a.busy]);
  if (!a.status?.enabled) return null;
  const { cap, starters, modelAvailable } = a.status;
  if (!a.open) {
    return (
      <button type="button" ref={fab} className="aqeel-fab" aria-label={tr('Ask Aqeel')} title={tr('Ask Aqeel')} aria-haspopup="dialog" aria-expanded="false" data-testid="aqeel-open" onClick={a.openDock}>
        <Ship size={34} className="ship-bob" />{a.turns.length > 0 && <span className="aqeel-dot" aria-hidden />}
      </button>
    );
  }
  // on a phone the sheet covers the page: following a link puts it away
  const followed = () => { if (window.matchMedia('(max-width: 600px)').matches) a.minimise(); };
  const send = () => { if (!reached && !a.busy && a.draft.trim()) void a.ask({ question: a.draft }); };
  const chips = (
    <div className="assist-starters" data-testid="assistant-starters">
      {starters.map((s) => <button key={s.key} type="button" className="chip-btn" disabled={a.busy} data-starter={s.key} onClick={() => void a.ask({ starter: s.key, label: s.label })}>{s.label}<Icon name="arrow" size={16} /></button>)}
    </div>
  );
  return (
    <section ref={dock} tabIndex={-1} className="assist-dock" data-active={a.turns.length > 0 || a.busy ? '' : undefined} role="dialog" aria-modal="false" aria-label={tr('Aqeel, the assistant')} data-testid="assistant-dock" onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); a.minimise(); } }}>
      <header className="assist-head">
        <span className="assist-title"><b><T>Aqeel</T></b><small data-testid="assistant-status" data-busy={a.busy ? '' : undefined}>{a.busy ? tr('Working on it…') : tr('Ready')}</small></span>
        <span className="assist-tools">
          <button type="button" className="icon-btn" aria-label={tr('New chat (clears this conversation)')} title={tr('New chat (clears this conversation)')} disabled={a.busy} data-testid="assistant-new" onClick={() => void a.newChat()}><Icon name="plus" size={18} /></button>
          <button type="button" className="icon-btn" aria-label={tr('Minimise')} title={tr('Minimise')} data-testid="assistant-minimise" onClick={a.minimise}><Icon name="minus" size={18} /></button>
          <button type="button" className="icon-btn" aria-label={tr('Close and clear chat')} title={tr('Close and clear chat')} disabled={a.busy} data-testid="assistant-close" onClick={() => void a.newChat(true)}><Icon name="x" size={18} /></button>
        </span>
      </header>
      <div className="assist-orb" aria-hidden="true">
        <div className="assist-vehicle assist-vehicle-ship"><Ship size={72} /></div>
        <div className="assist-vehicle assist-vehicle-truck"><Truck /></div>
        <div className="assist-vehicle assist-vehicle-plane"><Plane /></div>
      </div>
      <div className="assist-list" ref={list} role="log" aria-live="polite" aria-label={tr('Conversation')} tabIndex={0}>
        {a.turns.length === 0 && !a.busy && (
          <div className="assist-empty" data-testid="assistant-empty">
            <p><T>Hello! Ask me about your RFQs, or how to do something in the app.</T></p>
            {chips}
          </div>
        )}
        {a.turns.map((t) => (
          <div key={t.key} className="assist-turn" data-testid="assistant-turn">
            {t.question !== null && <p className="assist-q" dir="auto">{t.question}</p>}
            {t.answer !== null && <div className="assist-a" data-testid="assistant-answer">{t.notKept ? <p><T>(a summary of mail, not kept)</T></p> : <Markdown text={t.answer} />}</div>}
            {t.records.length > 0 && (
              <p className="small assist-records" data-testid="assistant-records"><T>Records used</T>: {t.records.map((r, i) => <span key={`${r.type}:${r.id}`}>{i ? ' · ' : ''}<Link href={safeFrom(paneLink(r.href))} dir="auto" onClick={followed}>{r.label}</Link></span>)}</p>
            )}
            {t.drafts.map((d) => <DraftBlock key={d.messageId} draft={d} onFollow={followed} />)}
            {t.cards.map((c) => <ConfirmCard key={c.view.id} entry={c} onFollow={followed} />)}
          </div>
        ))}
        {a.error && <p className="form-error" role="alert">{a.error}</p>}
      </div>
      {a.turns.length > 0 && (reached || !modelAvailable) && <div className="assist-more">{chips}</div>}
      {cap.message && <p className="assist-note" role="status" data-testid="assistant-cap">{cap.message}</p>}
      {cap.warning && <p className="assist-note" role="status" data-testid="assistant-warning">{cap.warning}</p>}
      {!modelAvailable && !reached && <p className="assist-note" data-testid="assistant-nomodel"><T>Free questions are not available right now. The buttons and an RFQ reference still work.</T></p>}
      <form className="assist-foot" onSubmit={(e) => { e.preventDefault(); send(); }}>
        <textarea ref={input} className="input" rows={2} name="assistant-question" data-testid="assistant-input" dir="auto" maxLength={20000} value={a.draft} disabled={reached} placeholder={tr('Your question')} aria-label={tr('Your question')}
          onChange={(e) => a.setDraft(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); } }} />
        <button className="button primary" type="submit" disabled={reached || a.busy || !a.draft.trim()} data-testid="assistant-send" aria-label={tr('Ask')} title={tr('Ask')}><Icon name="send" size={18} /></button>
      </form>
    </section>
  );
}
