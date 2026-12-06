'use client';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { apiFetch, errorInfo, errorText, json } from '@/lib/client';
import type { FooterData } from '@/lib/footer';
import { NOTICE_FOOTER, NOTICE_MANAGE, type ComposeDraft, type ComposeHints, type ComposeKind, type NoticesAnswer, type StartAnswer } from '@/lib/compose';
import {
  buildRows, FOLDER_WORDS, listWhen, mayPoll, mergePage, newOnes, nextHref, NEXT_WORDS, POLL_MS, prependNew, RFQ_STATE_WORDS, ROLE_WORDS, senderName, shouldMarkRead, TODO_WORDS,
  type InboxChange, type InboxChanges, type InboxFolder, type InboxMailbox, type InboxMessage, type InboxMessageSummary, type InboxPage, type InboxRow, type InboxTodo,
} from '@/lib/inbox';
import { EmptyState, Icon } from '@/components/ui';
import { T, TD, useLang, useTr, useTrD, useZone } from '@/components/T';
import { Dialog } from '@/components/ui/Dialog';
import { ConsentPanel } from '@/components/features/mailboxes/ConsentPanel';
import { AskOnce } from '@/components/features/choices/AskOnce';
import { ASK_ON_COMMON_REPLY, ASK_ON_REPLY, type PendingAnswer, type PendingChoice } from '@/lib/choices';
import { Conversation } from './Conversation';
import { ComposeEditor, type ComposeResult, type ComposeTitle } from './ComposeEditor';
import { RfqMailEditor } from './RfqMailEditor';
import { RfqPanel } from './RfqPanel';

/** What is open in the conversation: one mail (its thread), or an RFQ bunch (the merged conversation of that RFQ; `latest` is the list row it was opened from, none from "To do"). */
type Selected = { kind: 'mail'; m: InboxMessageSummary } | { kind: 'bunch'; rfqId: string; reference: string; latest: InboxMessageSummary | null };
/** What is being written: an ordinary mail in the provider's draft (the plain editor), or a mail of an RFQ (the RFQ's own draft editor). */
type Compose =
  | { kind: 'plain'; title: ComposeTitle; draft: ComposeDraft; fromCommon: boolean; hints: ComposeHints }
  | { kind: 'rfq'; rfqId: string; reference: string; messageId: string };
const selKey = (s: Selected | null) => (s ? (s.kind === 'mail' ? s.m.id : `rfq:${s.rfqId}`) : null);

/**
 * The inbox: a person's own mailbox and the common mailbox, live from the provider (decisions 13, 30, 31, 35). Folders, the list, the conversation and, only for RFQ mail and a Possible RFQ, a
 * right-hand panel ("What Aqeel found"): for any other mail there is no panel and no empty column.
 *
 * RFQ mail is BUNCHED: one row per RFQ (the newest mail's sender, subject and preview, a count, the RFQ chip); ordinary mail is never grouped and keeps the mailbox's own order. A bunch row stands where
 * its newest mail stands, so bunch rows and ordinary rows interleave by time. "To do" lists only RFQ work waiting on this person; Possible RFQs are a filter of the list, not a group.
 *
 * The mail lives ONLY in this component's memory: no localStorage, IndexedDB, service worker, cookie or URL holds a subject, a sender or a body, and nothing is logged. A reload starts empty.
 *
 * NEW MAIL (the owner's ruling, 5 Dec 2026): every 60 s while the page is visible, and once when the window gets focus, the screen asks the provider's cheapest "what changed" call.
 *  - the list is scrolled to the TOP: the new mail is inserted at the top, unread (as the provider holds it), with NO pill. The selected mail stays selected and open: the conversation component is
 *    keyed by the mail's id, so it is not reloaded and not scrolled;
 *  - the person has scrolled DOWN (or is on the "To do" tab): nothing moves; their place stays exactly where it is (no row is inserted above the view) and a "N new mails" pill appears. Pressing it, or
 *    scrolling back to the top, puts the mails on top.
 * The folder's unread count updates at once. The check only reads: it never marks anything read.
 *
 * THE READ-STATE RULE (decision 31): this screen never marks a mail read by showing it. The one call that does is `change(id, 'read')`, made from onBodyShown, once per mail per visit, after the
 * person chose the mail (a click or Enter) and its body was drawn (see shouldMarkRead in lib/inbox.ts). Loading the page, a refresh, a poll, a search, a folder or mailbox switch, scrolling, hovering and
 * keyboard focus (arrow keys, j and k only MOVE focus) mark nothing.
 */
/** `initialPossible`: opened from the board's banner or an alert, so the "Possible RFQs" filter is on. */
export function InboxView({ initialPossible = false }: { initialPossible?: boolean }) {
  const tr = useTr();
  const trd = useTrD();
  const lang = useLang();
  const zone = useZone();
  const [mailboxes, setMailboxes] = useState<InboxMailbox[] | null>(null);
  const [mailboxId, setMailboxId] = useState<string | null>(null);
  const [folders, setFolders] = useState<InboxFolder[]>([]);
  const [folderId, setFolderId] = useState<string | null>(null);
  const [input, setInput] = useState('');
  const [q, setQ] = useState('');
  const [items, setItems] = useState<InboxMessageSummary[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [err, setErr] = useState<{ text: string; reconnect: boolean } | null>(null);
  const [more, setMore] = useState(false);
  const [selected, setSelected] = useState<Selected | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [said, setSaid] = useState('');
  const [tab, setTab] = useState<'todo' | 'all'>('all');
  const [possibleOnly, setPossibleOnly] = useState(initialPossible);
  const [todo, setTodo] = useState<InboxTodo | null>(null);
  const [todoErr, setTodoErr] = useState<string | null>(null);
  const [pending, setPending] = useState<InboxMessageSummary[]>([]);
  const [panelGone, setPanelGone] = useState(false);
  const [undo, setUndo] = useState<{ text: string; undo: (() => Promise<void>) | null } | null>(null);
  const [compose, setCompose] = useState<Compose | null>(null);
  const [composeNote, setComposeNote] = useState<{ text: string; code: string | null } | null>(null);
  const [listNote, setListNote] = useState<{ text: string; code: string | null } | null>(null);
  const [starting, setStarting] = useState(false);
  const [consentOpen, setConsentOpen] = useState(false);
  const [banner, setBanner] = useState(false);
  const [narrow, setNarrow] = useState(false);
  const logo = useRef<string | null | undefined>(undefined);
  const wantFolder = useRef<InboxFolder['kind'] | null>(null);
  const marked = useRef<Set<string>>(new Set());   // "mailbox:message" already marked read in this visit
  const listSeq = useRef(0);
  const rows = useRef<Array<HTMLButtonElement | null>>([]);
  const listBox = useRef<HTMLDivElement>(null);
  const itemsRef = useRef<InboxMessageSummary[] | null>(null);
  const pendingRef = useRef<InboxMessageSummary[]>([]);
  const token = useRef<string | null>(null);   // the change check's own token: in memory only
  const lastPoll = useRef<number | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [rove, setRove] = useState(0);
  const tabRef = useRef<'todo' | 'all'>('all');
  itemsRef.current = items; pendingRef.current = pending; tabRef.current = tab;

  const mailbox = mailboxes?.find((m) => m.id === mailboxId) ?? null;
  const folder = folders.find((f) => f.id === folderId) ?? null;
  const folderName = (f: InboxFolder) => (FOLDER_WORDS[f.kind] ? trd(FOLDER_WORDS[f.kind]!) : f.name);
  const down = tr('The service is not answering. Try again in a moment.');

  // 1. the mailboxes (a plain GET). `again`: after the person allowed or stopped managing mail: the same mailboxes with their new tier, nothing else moves.
  const loadMailboxes = useCallback(async (again: boolean) => {
    const r = await apiFetch('/inbox/mailboxes').catch(() => null);
    if (!r || !r.ok) { if (again) return; setMailboxes([]); return setErr({ text: r ? await errorText(r) : down, reconnect: false }); }
    const list = ((await r.json()) as { items: InboxMailbox[] }).items;
    setMailboxes(list);
    if (!again) setMailboxId((list.find((m) => m.kind === 'personal') ?? list[0])?.id ?? null);
  }, [down]);
  useEffect(() => { void loadMailboxes(false); }, [loadMailboxes]);
  const own = mailboxes?.find((m) => m.kind === 'personal') ?? null;

  // the narrow screen: the compose pane is a dialog there
  useEffect(() => {
    const q = window.matchMedia('(max-width: 760px)');
    const on = () => setNarrow(q.matches);
    on(); q.addEventListener('change', on);
    return () => q.removeEventListener('change', on);
  }, []);

  // THE ONCE-ONLY NOTICE: a person whose own mailbox cannot be managed yet is told, once, why opening a mail leaves it unread. It is marked seen only when the person dismisses it or starts to grant the consent (owner's answer 12, 5 Dec 2026): a reload before that shows it again.
  const noticeAsked = useRef(false);
  const manageSeen = () => { void apiFetch(`/inbox/notices/${NOTICE_MANAGE}/seen`, json('POST')).catch(() => null); };
  useEffect(() => {
    if (!own?.needsConsent || noticeAsked.current) return;
    noticeAsked.current = true;
    void (async () => {
      const r = await apiFetch('/inbox/notices').catch(() => null);
      if (!r || !r.ok) return;
      const n = (await r.json()) as NoticesAnswer;
      if (n.notices[NOTICE_MANAGE]?.seen) return;
      setBanner(true);
    })();
  }, [own?.needsConsent]);

  // 2. the folders of that mailbox, with the mailbox's own unread counts (a plain GET)
  const loadFolders = useCallback(async (mb: string, pick: boolean) => {
    const r = await apiFetch(`/inbox/${mb}/folders`).catch(() => null);
    if (!r || !r.ok) { if (pick) setErr({ text: r ? await errorText(r) : down, reconnect: r?.status === 409 }); return null; }
    const list = ((await r.json()) as { folders: InboxFolder[] }).folders;
    setFolders(list);
    if (pick) { const want = wantFolder.current ?? 'inbox'; wantFolder.current = null; setFolderId((list.find((f) => f.kind === want) ?? list.find((f) => f.kind === 'inbox') ?? list[0])?.id ?? null); }
    return list;
  }, [down]);
  useEffect(() => {
    setFolders([]); setFolderId(null); setItems(null); setSelected(null); setErr(null); setNote(null); setInput(''); setQ(''); setPending([]); token.current = null; lastPoll.current = null;
    if (mailboxId) void loadFolders(mailboxId, true);
  }, [mailboxId, loadFolders]);

  // 3. the list of the folder (a plain GET: newest first, the mailbox's own order; ?q is the provider's own search)
  const loadList = useCallback(async (more_: boolean) => {
    if (!mailboxId || !folderId) return;
    const mine = ++listSeq.current;
    if (!more_) { setItems(null); setErr(null); }
    setMore(more_);
    const qs = new URLSearchParams({ folder: folderId });
    if (q) qs.set('q', q);
    if (more_ && cursor) qs.set('cursor', cursor);
    const r = await apiFetch(`/inbox/${mailboxId}/messages?${qs}`).catch(() => null);
    if (mine !== listSeq.current) return;
    setMore(false);
    if (!r || !r.ok) { setErr({ text: r ? await errorText(r) : down, reconnect: r?.status === 409 }); if (!more_) setItems([]); return; }
    const page = (await r.json()) as InboxPage;
    if (mine !== listSeq.current) return;
    setItems((cur) => (more_ && cur ? mergePage(cur, page.items) : page.items));
    setCursor(page.nextCursor);
    if (!more_) { setRove(0); setPending([]); }
  }, [mailboxId, folderId, q, cursor, down]);
  useEffect(() => { setCursor(null); setSelected(null); token.current = null; lastPoll.current = null; void loadList(false); }, [mailboxId, folderId, q]);

  // "To do": only RFQ work waiting on this person (counts for the tab and the "possible RFQs" line)
  const loadTodo = useCallback(async () => {
    const r = await apiFetch('/inbox/todo').catch(() => null);
    if (!r || !r.ok) { setTodoErr(r ? await errorText(r) : down); return; }
    setTodo((await r.json()) as InboxTodo); setTodoErr(null);
  }, [down]);
  // "Show more": the next page of what waits (the count is the true total from the first answer; the new page is added below, no RFQ twice)
  const [moreBusy, setMoreBusy] = useState(false);
  const todoMore = useCallback(async (cursor: string) => {
    setMoreBusy(true);
    const r = await apiFetch(`/inbox/todo?cursor=${encodeURIComponent(cursor)}`).catch(() => null);
    setMoreBusy(false);
    if (!r || !r.ok) { setTodoErr(r ? await errorText(r) : down); return; }
    const next = (await r.json()) as InboxTodo;
    setTodo((cur) => cur ? { ...cur, counts: next.counts, nextCursor: next.nextCursor, items: [...cur.items, ...next.items.filter((n) => !cur.items.some((x) => x.rfqId === n.rfqId))] } : next);
    setTodoErr(null);
  }, [down]);
  useEffect(() => { void loadTodo(); }, [loadTodo]);

  // the unread count of the folder in view, spoken when it changes
  const unreadHere = folder?.unread ?? null;
  const prevUnread = useRef<number | null>(null);
  useEffect(() => {
    if (unreadHere === null) return;
    if (prevUnread.current !== unreadHere) setSaid(tr('{n} unread in {folder}', { n: unreadHere, folder: folder ? folderName(folder) : '' }));
    prevUnread.current = unreadHere;
  }, [unreadHere, folderId, lang]);

  /** The list is in view from its first row: the list pane's own scroll is at the top (or, when the page itself scrolls on a narrow screen, its head is on screen), and the "All" tab is the one showing. */
  const atTop = (): boolean => {
    const el = listBox.current;
    if (!el || tabRef.current !== 'all') return false;
    return el.scrollTop <= 2 && el.getBoundingClientRect().top >= -2;
  };
  /** Puts mails on top without any pill. Nothing else changes: not the selection, not the conversation, not a read flag. */
  const insertAtTop = (fresh: InboxMessageSummary[]) => {
    setItems((cur) => prependNew(cur ?? [], fresh));
    setRove((r) => (r === 0 ? 0 : r + fresh.length));
    setSaid(fresh.length === 1 ? tr('1 new mail added at the top.') : tr('{n} new mails added at the top.', { n: fresh.length }));
  };
  /** Back at the top with mails waiting behind the pill: they go in and the pill goes. */
  const flushIfTop = () => { if (pendingRef.current.length && atTop()) { const p = pendingRef.current; setPending([]); insertAtTop(p); } };
  useEffect(() => { flushIfTop(); }, [tab, pending.length]);

  // ── NEW MAIL: the change check (reads only) every 60 s while visible, and once when the window gets focus ──
  const pollCount = useRef(0);
  const pollNow = useCallback(async () => {
    if (!mailboxId || !folderId || typeof document === 'undefined') return;
    if (!mayPoll({ hidden: document.hidden || document.visibilityState === 'hidden', now: Date.now(), last: lastPoll.current })) return;
    lastPoll.current = Date.now();
    const seq = listSeq.current;
    const qs = new URLSearchParams({ folder: folderId });
    if (token.current) qs.set('since', token.current);
    const r = await apiFetch(`/inbox/${mailboxId}/changes?${qs}`).catch(() => null);
    if (!r || !r.ok) return;   // quiet: the Refresh button is always there
    const c = (await r.json()) as InboxChanges;
    token.current = c.token;
    setFolders((fs) => fs.map((f) => (f.id === folderId ? { ...f, unread: c.unread } : f)));
    // every third check (about three minutes) the whole folder list is read again, so mail that a rule of the person's filed into ANOTHER folder shows in that folder's unread count (the provider's own count; nothing is stored)
    if (++pollCount.current % 3 === 0) void loadFolders(mailboxId, false);
    if (c.newCount > 0 && itemsRef.current && !q) {
      const first = await apiFetch(`/inbox/${mailboxId}/messages?${new URLSearchParams({ folder: folderId })}`).catch(() => null);
      if (!first || !first.ok || seq !== listSeq.current) return;
      const page = (await first.json()) as InboxPage;
      const fresh = newOnes(itemsRef.current ?? [], page.items, pendingRef.current);
      if (fresh.length) {
        if (atTop()) insertAtTop(fresh);   // at the top: straight in, no pill
        else setPending((p) => [...fresh, ...p]);   // scrolled down: keep the place, show the pill
      }
      void loadTodo();
    }
  }, [mailboxId, folderId, q, loadTodo, loadFolders]);
  useEffect(() => {
    if (!mailboxId || !folderId || items === null) return;
    void pollNow();   // the first answer is only the baseline (0 new)
    const timer = setInterval(() => { void pollNow(); }, POLL_MS);
    const onFocus = () => { void pollNow(); };
    const onVisible = () => { if (!document.hidden) void pollNow(); };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisible);
    return () => { clearInterval(timer); window.removeEventListener('focus', onFocus); document.removeEventListener('visibilitychange', onVisible); };
  }, [mailboxId, folderId, items === null, pollNow]);

  /** The pill: put the new mails on top and go there. Nothing moves until the person presses it. */
  const showNew = () => {
    const n = pending.length;
    setItems((cur) => prependNew(cur ?? [], pending));
    setPending([]); setRove(0); setSaid(n === 1 ? tr('1 new mail added at the top.') : tr('{n} new mails added at the top.', { n }));
    if (listBox.current) listBox.current.scrollTop = 0;
    setTimeout(() => rows.current[0]?.focus(), 0);
  };

  const patch = (id: string, p: Partial<InboxMessageSummary>) => {
    setItems((cur) => cur && cur.map((m) => (m.id === id ? { ...m, ...p } : m)));
    setSelected((s) => (s?.kind === 'mail' && s.m.id === id ? { ...s, m: { ...s.m, ...p } } : s?.kind === 'bunch' && s.latest?.id === id ? { ...s, latest: { ...s.latest, ...p } } : s));
  };

  /** The person's own change: one POST, then the list and the folder counts follow without a reload. */
  async function change(id: string, op: InboxChange, byButton = false) {
    if (!mailboxId) return;
    setBusy(true); if (byButton) setNote(null);
    const r = await apiFetch(`/inbox/${mailboxId}/messages/${encodeURIComponent(id)}/${op}`, json('POST')).catch(() => null);
    setBusy(false);
    if (!r || !r.ok) {
      // opening a mail marks it read quietly: if that is refused (a read-only mailbox, a provider that did not answer) nothing is said; a button the person pressed does say
      if (byButton) setNote(r ? await errorText(r) : down);
      return;
    }
    if (op === 'read') patch(id, { read: true });
    else if (op === 'unread') patch(id, { read: false });
    else if (op === 'flag') patch(id, { flagged: true });
    else if (op === 'unflag') patch(id, { flagged: false });
    else { setItems((cur) => cur && cur.filter((m) => m.id !== id)); setSelected(null); setSaid(tr('Archived.')); }
    void loadFolders(mailboxId, false);
  }

  /** The body was drawn: the only place a mail can be marked read. */
  const onBodyShown = (m: InboxMessage, openedByPerson: boolean, inMailbox: string) => {
    if (!mailbox || inMailbox !== mailbox.id) return;
    const key = `${mailbox.id}:${m.id}`;
    if (!shouldMarkRead({ openedByPerson, bodyShown: true, unread: !m.read, alreadyMarked: marked.current.has(key), canManage: mailbox.canManage })) return;
    marked.current.add(key);
    void change(m.id, 'read');
  };

  const open = (s: Selected) => {
    if (compose) { flash(tr('Finish or close the mail you are writing first.')); return; }
    setNote(null); setPanelGone(false); setSelected(s);
    if (typeof window !== 'undefined' && window.matchMedia('(max-width: 760px)').matches) setTimeout(() => document.getElementById('convo-pane')?.focus(), 0);
  };
  const back = () => { setSelected(null); setTimeout(() => rows.current[rove]?.focus(), 0); };

  // "Not for us" took the mark off; Undo brings it back (for 10 seconds)
  const offerUndo = (id: string, was: InboxMessageSummary['possible'], undoCall: () => Promise<void>) => {
    if (toastTimer.current) clearTimeout(toastTimer.current);
    patch(id, { possible: undefined }); setPanelGone(true);
    setUndo({ text: tr('Marked as not for us.'), undo: async () => { await undoCall(); patch(id, { possible: was }); setPanelGone(false); setUndo({ text: tr('The mail is back in the list.'), undo: null }); toastTimer.current = setTimeout(() => setUndo(null), 4_000); } });
    toastTimer.current = setTimeout(() => setUndo(null), 10_000);
    void loadTodo();
  };
  useEffect(() => () => { if (toastTimer.current) clearTimeout(toastTimer.current); }, []);

  // ── WRITING MAIL (every path starts with a person's click; nothing is sent until they press Send) ──
  const flash = (text: string) => {
    if (toastTimer.current) clearTimeout(toastTimer.current);
    setUndo({ text, undo: null });
    toastTimer.current = setTimeout(() => setUndo(null), 4_000);
  };
  const getLogo = async (): Promise<string | null> => {
    if (logo.current !== undefined) return logo.current;
    const r = await apiFetch('/me/footer').catch(() => null);
    logo.current = r?.ok ? (((await r.json()) as FooterData).logo?.dataUrl ?? null) : null;
    return logo.current;
  };
  const hintsNow = async (): Promise<ComposeHints> => {
    const r = await apiFetch('/inbox/compose-hints').catch(() => null);
    return r?.ok ? ((await r.json()) as ComposeHints) : { footerOffer: false };
  };
  const startFailed = async (r: Response | null, where: 'convo' | 'list') => {
    const note = r ? await errorInfo(r) : { text: down, code: null as string | null };
    (where === 'convo' ? setComposeNote : setListNote)({ text: note.text, code: note.code });
  };
  /** The answer of the server decides the path: an ordinary mail opens the provider-draft editor, a mail of an RFQ opens that RFQ's draft editor. */
  const openAnswer = async (a: StartAnswer, title: ComposeTitle, fromCommon: boolean) => {
    if (a.mode === 'rfq') { setCompose({ kind: 'rfq', rfqId: a.rfqId, reference: a.reference, messageId: a.messageId }); return; }
    const [hints] = await Promise.all([hintsNow(), getLogo()]);
    setCompose({ kind: 'plain', title, draft: a.draft, fromCommon, hints });
  };
  /** The ask-once questions (decision 18) that apply to what the person just clicked and are not answered yet: asked first, then the click goes on. A question that cannot be loaded is not asked (the product's own default applies). */
  const [asking, setAsking] = useState<{ choices: PendingChoice[]; go: () => void } | null>(null);
  async function askFirst(keys: readonly string[], go: () => void) {
    const r = await apiFetch(`/me/choices/pending?keys=${keys.join(',')}`).catch(() => null);
    const p = r?.ok ? ((await r.json()) as PendingAnswer) : null;
    if (!p || !p.choices.length) return go();
    setAsking({ choices: p.choices, go });
  }
  function startReply(kind: Exclude<ComposeKind, 'new'>) {
    if (starting) return;
    void askFirst(mailbox?.kind === 'common' ? ASK_ON_COMMON_REPLY : ASK_ON_REPLY, () => void startReplyNow(kind));
  }
  async function startReplyNow(kind: Exclude<ComposeKind, 'new'>) {
    const id = selected?.kind === 'mail' ? selected.m.id : selected?.latest?.id;
    if (!mailboxId || !id || starting) return;
    setStarting(true); setComposeNote(null);
    const path = kind === 'reply' ? 'reply' : kind === 'replyAll' ? 'reply-all' : 'forward';
    const r = await apiFetch(`/inbox/${mailboxId}/messages/${encodeURIComponent(id)}/${path}`, json('POST', {})).catch(() => null);
    if (!r || !r.ok) { setStarting(false); return startFailed(r, 'convo'); }
    await openAnswer((await r.json()) as StartAnswer, kind, mailbox?.kind === 'common');
    setStarting(false);
  }
  async function startNew() {
    if (starting) return;
    setListNote(null);
    if (!own) return setListNote({ text: tr('Connect your own mailbox to write mail.'), code: 'need_own_mailbox' });
    if (!own.canManage) return setConsentOpen(true);
    setStarting(true);
    const r = await apiFetch(`/inbox/${own.id}/drafts`, json('POST', { kind: 'new' })).catch(() => null);
    if (!r || !r.ok) { setStarting(false); return startFailed(r, 'list'); }
    await openAnswer((await r.json()) as StartAnswer, 'new', false);
    setStarting(false);
  }
  /** A draft of the person's own Drafts folder, opened to be written on. */
  async function openDraft(id: string) {
    if (compose) { flash(tr('Finish or close the mail you are writing first.')); return; }
    if (!mailboxId || starting) return;
    setStarting(true); setListNote(null);
    const r = await apiFetch(`/inbox/${mailboxId}/drafts/${encodeURIComponent(id)}`).catch(() => null);
    if (!r || !r.ok) { setStarting(false); return startFailed(r, 'list'); }
    const draft = (await r.json()) as ComposeDraft;
    const [hints] = await Promise.all([Promise.resolve({ footerOffer: false } as ComposeHints), getLogo()]);
    setCompose({ kind: 'plain', title: 'draft', draft, fromCommon: false, hints });
    setStarting(false);
  }
  /** The editor closed: back to the list, and what happened said once. */
  function composed(how: ComposeResult | 'rfq_sent' | 'rfq_kept') {
    const c = compose;
    setCompose(null);
    if (how === 'sent' || how === 'rfq_sent') flash(tr('Sent'));
    else if (how === 'kept' || how === 'rfq_kept') flash(tr('The draft is kept.'));
    else if (how === 'discarded') flash(tr('The draft was discarded.'));
    if (how === 'drafts' && own) { wantFolder.current = 'drafts'; if (mailboxId === own.id) { const d = folders.find((f) => f.kind === 'drafts'); if (d) setFolderId(d.id); } else setMailboxId(own.id); }
    else if (mailboxId) { void loadFolders(mailboxId, false); if (c?.kind === 'plain' && (folder?.kind === 'sent' || folder?.kind === 'drafts')) void loadList(false); }
    setTimeout(() => (document.getElementById('convo-pane') ?? rows.current[rove])?.focus(), 0);
  }
  const footerOfferSeen = () => { void apiFetch(`/inbox/notices/${NOTICE_FOOTER}/seen`, json('POST')).catch(() => null); };

  const shownRows: InboxRow[] = buildRows(items ?? [], { possibleOnly });
  // arrow keys and j / k move the focus along the rows; they never open or mark anything (Enter or a click opens)
  function onKey(e: React.KeyboardEvent, i: number, count: number) {
    const next = e.key === 'ArrowDown' || e.key === 'j' ? i + 1 : e.key === 'ArrowUp' || e.key === 'k' ? i - 1 : null;
    if (next === null || next < 0 || next >= count || e.ctrlKey || e.metaKey || e.altKey) return;
    e.preventDefault(); setRove(next); rows.current[next]?.focus();
  }

  if (mailboxes === null) return <p className="muted" role="status"><T>Loading your mail…</T></p>;
  if (mailboxes.length === 0) {
    return (
      <EmptyState title={<T>No mailbox is connected yet.</T>} icon="mail">
        <p style={{ margin: 0 }}><T>Connect your mailbox and your mail shows here, exactly as it is in your mailbox.</T></p>
        <Link className="button" href="/mailboxes"><T>Connect a mailbox</T></Link>
      </EmptyState>
    );
  }

  const possibleN = (todo?.counts.possibleStrong ?? 0) + (todo?.counts.possibleOther ?? 0);
  // the panel exists only for RFQ mail and a Possible RFQ: the list's marks say so before anything is asked
  const m0 = selected?.kind === 'mail' ? selected.m : selected?.kind === 'bunch' ? selected.latest : null;
  const hasPanel = !compose && !!selected && !panelGone && (selected.kind === 'bunch' || !!selected.m.rfq || !!selected.m.possible || !!selected.m.partnerReply);
  const panelTarget = selected?.kind === 'bunch' ? (selected.latest && mailboxId ? { mailboxId, messageId: selected.latest.id } : { rfqId: selected.rfqId }) : m0 && mailboxId ? { mailboxId, messageId: m0.id } : null;

  /** Undo a "Not for us" in the common mailbox (any coordinator, within 12 hours): the row's possible mark comes back with the next list. */
  async function undoDismissed(id: string) {
    if (!mailboxId) return;
    const r = await apiFetch(`/inbox/${mailboxId}/messages/${encodeURIComponent(id)}/not-for-us/undo`, json('POST')).catch(() => null);
    if (r && r.ok) void loadList(false); else if (r) setListNote({ text: await errorText(r), code: null });
  }

  const rowButton = (r: InboxRow, i: number) => {
    const m = r.kind === 'mail' ? r.m : r.latest;
    const unread = r.kind === 'mail' ? !r.m.read : r.unread;
    const isSel = selKey(selected) === (r.kind === 'mail' ? r.m.id : `rfq:${r.rfq.id}`);
    return (
      <li key={r.key}>
        <button
          type="button" ref={(el) => { rows.current[i] = el; }} tabIndex={i === rove ? 0 : -1}
          className="mail-row" data-unread={unread ? '' : undefined} data-testid="mail-row" data-id={m.id} data-kind={r.kind}
          aria-current={isSel ? 'true' : undefined}
          onFocus={() => setRove(i)} onKeyDown={(e) => onKey(e, i, shownRows.length)}
          onClick={() => { if (r.kind === 'mail' && folder?.kind === 'drafts' && mailbox?.kind === 'personal' && mailbox.canManage) void openDraft(r.m.id); else open(r.kind === 'mail' ? { kind: 'mail', m: r.m } : { kind: 'bunch', rfqId: r.rfq.id, reference: r.rfq.reference, latest: r.latest }); }}
        >
          <span className="dot" aria-hidden="true" />
          <span className="row-top">
            <b className="row-from" dir="auto" title={m.from?.address ?? ''}>{senderName(m.from)}</b>
            <time className="row-time small" dateTime={m.receivedAt ?? undefined}>{listWhen(m.receivedAt, lang, zone)}</time>
          </span>
          <span className="row-subject" dir="auto">
            {unread && <span className="visually-hidden"><T>Unread.</T> </span>}
            <span className="subj">{m.subject || tr('(no subject)')}</span>
            {m.flagged && <span className="mark flag" title={tr('Flagged')}><Icon name="flag" size={14} label={tr('Flagged')} /></span>}
            {m.hasAttachments && <span className="mark" title={tr('Has attachments')}><Icon name="paperclip" size={14} label={tr('Has attachments')} /></span>}
          </span>
          <span className="row-preview small" dir="auto">{m.preview}</span>
          {r.kind === 'bunch' && (
            <span className="row-tags">
              <span className="rfq-chip" data-testid="rfq-chip"><bdi dir="ltr" className="rfq-ref">{r.rfq.reference}</bdi><span aria-hidden="true"> · </span><span className="visually-hidden">, </span><TD>{ROLE_WORDS[r.rfq.role]}</TD><span aria-hidden="true"> · </span><span className="visually-hidden">, </span><TD>{RFQ_STATE_WORDS[r.rfq.state] ?? RFQ_STATE_WORDS.open!}</TD></span>
              {r.rfq.colleague && (r.rfq.colleague.waiting > 0 || r.rfq.colleague.replied > 0) && <span className="chip" data-testid="colleague-chip">{r.rfq.colleague.replied > 0 ? <T>A colleague replied: enter the answer</T> : <T>Waiting on a colleague</T>}</span>}
              {r.rfq.mails && r.rfq.mails.here > 0 && (
                <span className="bunch-count small muted" data-testid="bunch-count">{tr('{n|mail}', { n: r.rfq.mails.here })}{r.rfq.mails.other > 0 ? <> · {tr('{n} more in other mailboxes', { n: r.rfq.mails.other })}</> : null}</span>
              )}
            </span>
          )}
          {r.kind === 'mail' && r.m.dismissed && (
            <span className="row-tags"><span className="small muted" data-testid="dismissed-by"><T vars={{ name: r.m.dismissed.by }}>{'Not for us: dismissed by {name}'}</T></span></span>
          )}
          {r.kind === 'mail' && r.m.partnerReply && (
            <span className="row-tags"><span className="possible-mark quiet" data-testid="partner-reply-mark"><T>Partner reply, not linked</T></span></span>
          )}
          {r.kind === 'mail' && r.m.possible && (
            <span className="row-tags">
              <span className={`possible-mark${r.m.possible.strong ? ' strong' : r.m.possible.probablyNot ? ' quiet' : ''}`} data-testid="possible-mark" data-strong={r.m.possible.strong ? '' : undefined}><T>Possible RFQ</T></span>
            </span>
          )}
        </button>
        {r.kind === 'mail' && r.m.dismissed?.canUndo && mailbox?.kind === 'common' && (
          <button type="button" className="link-btn small" data-testid="undo-dismissed" onClick={() => void undoDismissed(r.m.id)}><T>Undo "Not for us"</T></button>
        )}
      </li>
    );
  };

  return (
    <div className="inbox" data-pane={selected || compose ? 'convo' : 'list'} data-composing={compose?.kind === 'plain' ? '' : undefined} data-panel={hasPanel ? '' : undefined} data-testid="inbox">
      <p className="visually-hidden" role="status" aria-live="polite" data-testid="unread-said">{said}</p>

      <section className="inbox-folders" aria-label={tr('Mailboxes and folders')}>
        <label className="field">
          <span><T>Mailbox</T></span>
          <select value={mailboxId ?? ''} onChange={(e) => setMailboxId(e.target.value)} data-testid="mailbox-switch">
            {mailboxes.map((m) => <option key={m.id} value={m.id}>{m.kind === 'common' ? tr('{address} (common mailbox)', { address: m.address }) : m.address}</option>)}
          </select>
        </label>
        <nav aria-label={tr('Folders')}>
          <ul className="folder-list" data-testid="folders">
            {folders.map((f) => (
              <li key={f.id}>
                <button type="button" className="folder-btn" aria-current={f.id === folderId ? 'true' : undefined} onClick={() => { if (f.id !== folderId) { setFolderId(f.id); setTab('all'); } }} data-testid={`folder-${f.kind}`}>
                  <span>{folderName(f)}</span>
                  {f.unread > 0 && <span className="badge quiet" data-testid={`unread-${f.kind}`} aria-label={tr('{n} unread', { n: f.unread })}>{f.unread}</span>}
                </button>
              </li>
            ))}
          </ul>
        </nav>
      </section>

      <section className="inbox-list" aria-label={tr('Mail list')}>
        {banner && own?.needsConsent && (
          <div className="note-box" role="status" data-testid="manage-notice"><Icon name="info" /><span><T>Until you allow MARSA to manage this mailbox, it does not mark mail as read, and you cannot write ordinary mail from here. Sending the mail of an RFQ does not need it.</T>{' '}
            <button type="button" className="link-btn" onClick={() => { manageSeen(); setConsentOpen(true); }} data-testid="manage-notice-allow"><T>Allow it</T></button></span>
            <button type="button" className="button small" onClick={() => { manageSeen(); setBanner(false); }} data-testid="manage-notice-dismiss"><T>Dismiss</T></button></div>
        )}
        <div className="row-wrap">
          <button type="button" className="button primary small" disabled={starting} onClick={() => void startNew()} data-testid="new-mail" aria-describedby={own && !own.canManage ? 'new-mail-why' : undefined}><Icon name="edit" size={16} /><T>New mail</T></button>
          {own && !own.canManage && <span id="new-mail-why" className="small muted" data-testid="new-mail-why"><T>Allow MARSA to manage this mailbox to write mail from here.</T></span>}
        </div>
        {listNote && <p className="small danger-text" role="alert" data-testid="compose-list-error" data-code={listNote.code ?? ''}>{listNote.text}{listNote.code === 'need_own_mailbox' && <> <Link href="/mailboxes"><T>Open Mailboxes</T></Link></>}</p>}
        {mailbox && !mailbox.canManage && (
          <p className="note-box" data-testid="read-only-note"><Icon name="lock" /><span><T>This mailbox is connected read-only.</T> <T>You can read your mail here; marking, flagging and archiving are switched off.</T>
            {mailbox.needsConsent && <> <button type="button" className="link-btn" onClick={() => setConsentOpen(true)} data-testid="allow-manage-open"><T>Allow MARSA to manage this mailbox</T></button></>}</span></p>
        )}
        <form className="mail-search" role="search" onSubmit={(e) => { e.preventDefault(); setQ(input.trim()); setTab('all'); }}>
          <div className="search">
            <Icon name="search" />
            <input type="search" value={input} onChange={(e) => setInput(e.target.value)} placeholder={tr('Search this mailbox')} aria-label={tr('Search this mailbox')} maxLength={100} data-testid="mail-search" />
          </div>
          {q && <button type="button" className="button small" onClick={() => { setInput(''); setQ(''); }}><T>Clear search</T></button>}
        </form>
        <div className="mail-tabs">
          <div role="tablist" aria-label={tr('Which mail')} className="mail-tablist">
            <button type="button" role="tab" aria-selected={tab === 'todo'} tabIndex={tab === 'todo' ? 0 : -1} className="seg-btn" id="tab-todo" aria-controls="mail-panel" data-testid="tab-todo" onClick={() => { setTab('todo'); void loadTodo(); }}
              onKeyDown={(e) => { if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { e.preventDefault(); setTab('all'); document.getElementById('tab-all')?.focus(); } }}>
              <T>To do</T>{todo && <span className="badge quiet tab-count" data-testid="todo-count" aria-label={tr('{n} to do', { n: todo.counts.total })}>{todo.counts.total}</span>}
            </button>
            <button type="button" role="tab" aria-selected={tab === 'all'} tabIndex={tab === 'all' ? 0 : -1} className="seg-btn" id="tab-all" aria-controls="mail-panel" data-testid="tab-all" onClick={() => setTab('all')}
              onKeyDown={(e) => { if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { e.preventDefault(); setTab('todo'); document.getElementById('tab-todo')?.focus(); } }}>
              <T>All</T>{folder && folder.unread > 0 && <span className="badge quiet tab-count" data-testid="all-count" aria-label={tr('{n} unread', { n: folder.unread })}>{folder.unread}</span>}
            </button>
          </div>
          <button type="button" className="button small refresh" onClick={() => { void loadList(false); void loadTodo(); if (mailboxId) void loadFolders(mailboxId, false); }} data-testid="refresh"><T>Refresh</T></button>
        </div>

        {tab === 'all' && (
          <div className="mail-filters">
            <button type="button" className="filter-chip" aria-pressed={possibleOnly} onClick={() => setPossibleOnly((v) => !v)} data-testid="filter-possible"><Icon name="filter" size={14} /><T>Possible RFQs</T></button>
          </div>
        )}

        <div id="mail-panel" role="tabpanel" aria-labelledby={tab === 'todo' ? 'tab-todo' : 'tab-all'} className="mail-panel" ref={listBox} data-testid="mail-panel" onScroll={flushIfTop}>
          {tab === 'todo' && (
            <div data-testid="todo">
              {todoErr && <div className="note-box error" role="alert"><Icon name="alert" /><span>{todoErr}</span><button type="button" className="button small" onClick={() => void loadTodo()}><T>Try again</T></button></div>}
              {!todo && !todoErr && <p className="muted pad" role="status" aria-busy="true"><T>Loading…</T></p>}
              {todo && possibleN > 0 && (
                <p className="possible-line" data-testid="possible-line">
                  <button type="button" className="link-btn" data-testid="possible-link" onClick={() => { setTab('all'); setPossibleOnly(true); }}>{possibleN === 1 ? tr('1 possible RFQ') : tr('{n} possible RFQs', { n: possibleN })}</button>
                </p>
              )}
              {todo && todo.items.length === 0 && <EmptyState title={<T>Nothing is waiting for you.</T>} icon="check" />}
              {todo && todo.items.length > 0 && (
                <ul className="mail-list todo-list" aria-label={tr('RFQ work waiting for you')} data-testid="todo-list">
                  {todo.items.map((it) => (
                    <li key={it.rfqId} className="todo-item" data-testid="todo-item" data-rfq={it.reference}>
                      <button type="button" className="mail-row" aria-current={selected?.kind === 'bunch' && selected.rfqId === it.rfqId ? 'true' : undefined} onClick={() => open({ kind: 'bunch', rfqId: it.rfqId, reference: it.reference, latest: null })}>
                        <span className="row-top"><b className="row-from" dir="auto"><bdi dir="ltr">{it.reference}</bdi>{it.customer ? <> · <bdi>{it.customer}</bdi></> : null}</b><time className="row-time small" dateTime={it.since}>{listWhen(it.since, lang, zone)}</time></span>
                        <span className="row-tags">{it.reasons.map((x) => <span key={x} className="chip" data-reason={x}><TD>{TODO_WORDS[x]}</TD></span>)}</span>
                        <span className="small muted">{it.mails === 1 ? tr('1 mail') : tr('{n|mail}', { n: it.mails })}</span>
                      </button>
                      <Link className="button small todo-next" href={nextHref(it.next)} data-testid="todo-next" data-key={it.next.key}><TD>{NEXT_WORDS[it.next.key]}</TD></Link>
                    </li>
                  ))}
                </ul>
              )}
              {todo && todo.nextCursor && (
                <p className="pad" data-testid="todo-more-row">
                  <button type="button" className="button" data-testid="todo-more" disabled={moreBusy} onClick={() => void todoMore(todo.nextCursor!)}>{tr('Show more ({n} more)', { n: Math.max(0, todo.counts.total - todo.items.length) })}</button>
                </p>
              )}
            </div>
          )}

          {tab === 'all' && (
            <>
              {pending.length > 0 && (
                <div className="new-pill-row">
                  <button type="button" className="new-pill" onClick={showNew} data-testid="new-pill"><Icon name="mail" size={14} />{pending.length === 1 ? tr('1 new mail') : tr('{n} new mails', { n: pending.length })}</button>
                </div>
              )}
              {items === null && !err && <p className="muted pad" role="status" aria-busy="true"><T>Loading your mail…</T></p>}
              {err && (
                <div className="note-box error" role="alert" data-testid="list-error"><Icon name="alert" /><span>{err.text}</span>
                  {err.reconnect ? <Link className="button small" href="/mailboxes"><T>Open Mailboxes</T></Link> : <button type="button" className="button small" onClick={() => { setErr(null); if (mailboxId && !folderId) void loadFolders(mailboxId, true); else void loadList(false); }}><T>Try again</T></button>}
                </div>
              )}
              {items && shownRows.length === 0 && !err && (
                <EmptyState title={q ? <T>No mail matches your search.</T> : possibleOnly ? <T>No possible RFQs in the mail shown.</T> : <T>Nothing here.</T>} icon={q ? 'search' : 'inbox'} />
              )}
              {items && shownRows.length > 0 && (
                <ul className="mail-list" aria-label={tr('Messages, newest first')} data-testid="mail-list">
                  {shownRows.map((r, i) => rowButton(r, i))}
                </ul>
              )}
              {cursor && items && items.length > 0 && (
                <div className="more"><button type="button" className="button" disabled={more} onClick={() => void loadList(true)} data-testid="older"><T>Show older mail</T></button></div>
              )}
            </>
          )}
        </div>
      </section>

      <div className="inbox-convo">
        {compose?.kind === 'plain' && own
          ? <ComposeEditor key={compose.draft.id} initial={compose.draft} title={compose.title} commonAddress={mailboxes?.find((m) => m.kind === 'common')?.address ?? null} fromCommon={compose.fromCommon}
              footerOffer={compose.hints.footerOffer} logoDataUrl={logo.current ?? null} narrow={narrow} onClose={composed} onFooterOfferSeen={footerOfferSeen} />
          : mailbox && selected
          ? <Conversation key={`${mailbox.id}:${selKey(selected)}`} mailbox={mailbox} item={selected.kind === 'mail' ? selected.m : selected.latest} bunch={selected.kind === 'bunch' ? { rfqId: selected.rfqId, reference: selected.reference } : undefined}
              own={own} onCompose={(k) => startReply(k)} onAllow={() => setConsentOpen(true)} composeNote={composeNote} composeBusy={starting}
              onBack={back} onBodyShown={onBodyShown} busy={busy} note={note} onChange={(op) => { const id = selected.kind === 'mail' ? selected.m.id : selected.latest?.id; if (id) void change(id, op, true); }} />
          : <div className="convo-empty" data-testid="convo-empty"><Icon name="mail" size={28} /><p><T>Select a mail to read it.</T></p>{folder && folder.unread > 0 && <p className="small muted">{folderName(folder)}: <T vars={{ n: folder.unread }}>{'{n} unread'}</T></p>}</div>}
      </div>

      {/* the right-hand panel: only for RFQ mail and a Possible RFQ. Ordinary mail has none, so there is no empty column. */}
      {hasPanel && panelTarget && (
        <RfqPanel key={'rfqId' in panelTarget ? panelTarget.rfqId : `${panelTarget.mailboxId}:${panelTarget.messageId}`} target={panelTarget} onGone={() => setPanelGone(true)}
          onNotForUs={(_mb, messageId, undoCall) => offerUndo(messageId, m0?.id === messageId ? m0.possible : undefined, undoCall)} />
      )}

      {compose?.kind === 'rfq' && <RfqMailEditor key={compose.messageId} rfqId={compose.rfqId} messageId={compose.messageId} reference={compose.reference} from={own?.address ?? null} onClose={(how) => composed(how === 'sent' ? 'rfq_sent' : 'rfq_kept')} />}
      {asking && <AskOnce choices={asking.choices} onDone={() => { const go = asking.go; setAsking(null); go(); }} />}
      {consentOpen && (own || mailbox) && (
        <Dialog labelledBy="consent-h" testId="consent-dialog" onEscape={() => setConsentOpen(false)}>
          <div className="compose-bar"><h2 id="consent-h" style={{ margin: 0 }}><T>Manage this mailbox</T></h2><button type="button" className="button small compose-close" onClick={() => setConsentOpen(false)} data-testid="consent-close"><Icon name="x" size={16} /><T>Close</T></button></div>
          <p className="small muted" style={{ margin: 0 }}><bdi dir="ltr">{(own ?? mailbox)!.address}</bdi></p>
          <ConsentPanel box={{ id: (own ?? mailbox)!.id, provider: (own ?? mailbox)!.provider, address: (own ?? mailbox)!.address, tier: (own ?? mailbox)!.tier }} onChanged={() => { setConsentOpen(false); setBanner(false); void loadMailboxes(true); }} />
        </Dialog>
      )}

      {undo && (
        <div className="undo-toast" role="status" data-testid="undo-toast">
          <span>{undo.text}</span>
          {undo.undo && <button type="button" className="button" onClick={() => { const u = undo.undo!; if (toastTimer.current) clearTimeout(toastTimer.current); void u(); }} data-testid="undo-not-for-us"><T>Undo</T></button>}
        </div>
      )}
    </div>
  );
}
