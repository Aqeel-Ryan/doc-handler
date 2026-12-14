'use client';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { apiFetch, errorInfo, errorText, json } from '@/lib/client';
import type { FooterData } from '@/lib/footer';
import { NOTICE_FOOTER, NOTICE_MANAGE, type ComposeDraft, type ComposeHints, type ComposeKind, type NoticesAnswer, type StartAnswer } from '@/lib/compose';
import {
  buildRows, FOLDER_WORDS, listWhen, mayPoll, mergePage, newOnes, POLL_MS, prependNew, RFQ_STATE_WORDS, ROLE_WORDS, senderName, shouldMarkRead,
  mergeSmart, missingWorkIds, noMail, parseWork, rfqsQuery, SMART_WORDS, tagText, tagTone, workIdsOf, type RfqWork, type SmartFolder, type SmartPage, type SmartRfqRow, type WorkStep,
  chunk, DEFAULT_FAVORITES, DENSITY_WORDS, extendTo, favoriteFolders, favToken, FILTER_WORDS, idsOfRows, isSearching, LIST_FILTERS, listQuery, MOVES, newestFirst, nextAfterRemoval, NO_SEARCH_FILTERS,
  patchFor, rangeKeys, READING_WORDS, removesFromList, rowMenuItems, shortcutOf, SORT_KEYS, SORT_WORDS, toggleFavorite, toggleKey, typingIn, undoGroups,
  type BulkResult, type Density, type InboxChange, type InboxChanges, type InboxFolder, type InboxLayout, type InboxMailbox, type InboxMessage, type InboxMessageSummary, type InboxPage, type InboxRow,
  type ListFilter, type MailAction, type ReadingPane, type RowMenuItem, type SearchFilters, type SortDir, type SortKey,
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
import { FolderPane, MAIL_DRAG_TYPE } from './FolderPane';
import { FolderDeleteDialog, FolderNameDialog, MoveToDialog, ShortcutsDialog } from './InboxDialogs';
import { Menu, MenuButton, type MenuEntry } from './Menu';
import { PaneSplitter } from './PaneSplitter';
import { SearchBox } from './SearchBox';
import { useFavorites, useInboxLayout } from './inboxPrefs';
import { useMakeRfq } from './useMakeRfq';
import { isPopOutNotice, openReadWindow } from '@/lib/mail-window';
import { placeChats, type ChatRow, type ChatsAnswer } from '@/lib/whatsapp';
import { WhatsAppChat } from './WhatsAppChat';

/**
 * What is open in the conversation: one mail (its thread), or an RFQ bunch (the merged conversation of that RFQ; `latest` is the list row it was opened from; none from a smart folder or a deep link,
 * so nothing is marked read there). `paneOnly`: the RFQ has no mail (a smart-folder row without one): the reading area shows the RFQ pane alone.
 */
type Selected = { kind: 'mail'; m: InboxMessageSummary } | { kind: 'bunch'; rfqId: string; reference: string; latest: InboxMessageSummary | null; paneOnly?: boolean }
  /** Round 4.3: a WhatsApp chat (an RFQ chat opens the RFQ's pane beside it, like RFQ mail; an ordinary chat has no pane). */
  | { kind: 'chat'; row: Pick<ChatRow, 'key' | 'partyId' | 'rfq' | 'name'> };
/** What is being written: an ordinary mail in the provider's draft (the plain editor), or a mail of an RFQ (the RFQ's own draft editor). */
type Compose =
  | { kind: 'plain'; title: ComposeTitle; draft: ComposeDraft; fromCommon: boolean; hints: ComposeHints }
  | { kind: 'rfq'; rfqId: string; reference: string; messageId: string };
const selKey = (s: Selected | null) => (s ? (s.kind === 'mail' ? s.m.id : s.kind === 'chat' ? `wa:${s.row.key}` : `rfq:${s.rfqId}`) : null);

/**
 * The inbox: a person's own mailbox and the common mailbox, live from the provider (decisions 13, 30, 31, 35). Folders, the list, the conversation and, only for RFQ mail and a Possible RFQ, a
 * right-hand panel ("What Aqeel found"): for any other mail there is no panel and no empty column.
 *
 * RFQ mail is BUNCHED: one row per RFQ (the newest mail's sender, subject and preview, a count, the RFQ chip); ordinary mail is never grouped and keeps the mailbox's own order. A bunch row stands where
 * its newest mail stands, so bunch rows and ordinary rows interleave by time. Possible RFQs are a filter of the list, not a group.
 *
 * ROUND 3.2 (decisions 61 to 63): every RFQ bunch row carries ONE status tag (whose turn and what next) from the server's work state (GET /inbox/work), never from the read state: the tags are asked
 * for when the set of loaded RFQs changes, on Refresh, on the 60 s check and when the pane says the work moved (WORK_MOVED_EVENT); never because a mail was opened, read or looked at. "Needs you"
 * tags have their own look, an icon and the words. Ordinary mail has no tag. "Needs me" (the Filter menu, the chip near the list head, the first smart folder) and the other smart folders list
 * RFQ rows from GET /inbox/rfqs, so work with no mail (no partner replied in time, the manager answered, a quotation about to lapse, an unassigned RFQ) is there too. A deep link
 * /inbox?rfq=<id>&step=<step> selects that RFQ and opens the pane on that step, marking nothing read. The "To do" tab is gone (the pane and "Needs me" replace it).
 *
 * The mail lives ONLY in this component's memory: no localStorage, IndexedDB, service worker, cookie or URL holds a subject, a sender or a body, and nothing is logged. A reload starts empty.
 *
 * NEW MAIL (the owner's ruling, 5 Dec 2026): every 60 s while the page is visible, and once when the window gets focus, the screen asks the provider's cheapest "what changed" call.
 *  - the list is scrolled to the TOP: the new mail is inserted at the top, unread (as the provider holds it), with NO pill. The selected mail stays selected and open: the conversation component is
 *    keyed by the mail's id, so it is not reloaded and not scrolled;
 *  - the person has scrolled DOWN (or a smart folder is in view): nothing moves; their place stays exactly where it is (no row is inserted above the view) and a "N new mails" pill appears. Pressing it, or
 *    scrolling back to the top, puts the mails on top.
 * The folder's unread count updates at once. The check only reads: it never marks anything read.
 *
 * THE READ-STATE RULE (decision 31): this screen never marks a mail read by showing it. The one call that does is `change(id, 'read')`, made from onBodyShown, once per mail per visit, after the
 * person chose the mail (a click or Enter) and its body was drawn (see shouldMarkRead in lib/inbox.ts). Loading the page, a refresh, a poll, a search, a folder or mailbox switch, scrolling, hovering and
 * keyboard focus (arrow keys, j and k only MOVE focus) mark nothing.
 *
 * ROUND 3.1 (decision 59: behave like Outlook on the web, in MARSA's own look): panes resized by dragging their borders (or the arrow keys on them), the folder pane hidden or shown, the reading pane on
 * the right or at the bottom, three densities, a Filter and a Sort menu, multi-select (a checkbox, Ctrl/Cmd+click, Shift+click, Shift+arrows) with a bulk bar, a right-click menu on a row, hover
 * actions, dragging rows onto a folder, Undo after archive / delete / move, folder create / rename / delete, Favorites, search filters, and the Outlook keyboard set. The layout choices are the only
 * thing kept in the browser (inboxPrefs.ts). Decision 31 holds: selecting, moving, filtering, sorting, searching and moving mail mark nothing read; after mail leaves the list the NEXT ROW IS FOCUSED,
 * NOT OPENED (a known difference from Outlook's "open the next item", which would mark that mail read).
 */
/** `initialPossible`: opened from the board's banner or an alert, so the "Possible RFQs" filter is on. `deepLink`: /inbox?rfq=<id>&step=<step> (lib/inbox.ts parseDeepLink). */
export function InboxView({ registeredEmail, initialPossible = false, deepLink = null, smartFolder = null }: { registeredEmail: string; initialPossible?: boolean; deepLink?: { rfqId: string; step: WorkStep | null } | null; smartFolder?: SmartFolder | null }) {
  const tr = useTr();
  const trd = useTrD();
  const lang = useLang();
  const zone = useZone();
  const [mailboxes, setMailboxes] = useState<InboxMailbox[] | null>(null);
  const [mailboxId, setMailboxId] = useState<string | null>(null);
  const [folders, setFolders] = useState<InboxFolder[]>([]);
  const [folderId, setFolderId] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [search, setSearch] = useState<SearchFilters>(NO_SEARCH_FILTERS);
  const [filter, setFilter] = useState<ListFilter>('all');
  const [sort, setSort] = useState<SortKey>('date');
  const [dir, setDir] = useState<SortDir>('desc');
  const [sortedBy, setSortedBy] = useState<'server' | 'page'>('server');
  const [scope, setScope] = useState<'folder' | 'all' | null>(null);
  const [checked, setChecked] = useState<Set<string>>(new Set());   // the multi-selection: row keys (never opens, never marks)
  const smartRefs = useRef<Array<HTMLButtonElement | null>>([]);   // round 5.4: the smart folder's rows are ONE Tab stop (the current row); the arrows move
  const [smartRove, setSmartRove] = useState(0);
  const anchor = useRef<string | null>(null);   // where a Shift+click or Shift+arrow range starts
  const [rowMenu, setRowMenu] = useState<{ x: number; y: number; keys: string[]; back: HTMLElement | null } | null>(null);
  const [moving, setMoving] = useState<string[] | null>(null);   // the mail ids "Move to…" is choosing a folder for
  const [folderDlg, setFolderDlg] = useState<{ mode: 'new'; parent: InboxFolder | null } | { mode: 'rename'; f: InboxFolder } | null>(null);
  const [folderDel, setFolderDel] = useState<InboxFolder | null>(null);
  const [folderBusy, setFolderBusy] = useState(false);
  const [folderErr, setFolderErr] = useState<string | null>(null);
  const [keysOpen, setKeysOpen] = useState(false);
  const [layout, setLayout] = useInboxLayout();
  const [live, setLive] = useState<Partial<InboxLayout>>({});   // a border being dragged: shown at once, kept when the drag ends
  const L: InboxLayout = { ...layout, ...live };
  const [favs, setFavs] = useFavorites();
  const [items, setItems] = useState<InboxMessageSummary[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [err, setErr] = useState<{ text: string; reconnect: boolean } | null>(null);
  const [more, setMore] = useState(false);
  const [selected, setSelected] = useState<Selected | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [said, setSaid] = useState('');
  const [possibleOnly, setPossibleOnly] = useState(initialPossible);
  const [pending, setPending] = useState<InboxMessageSummary[]>([]);
  const [panelGone, setPanelGone] = useState(false);
  const [undo, setUndo] = useState<{ text: string; undo: (() => Promise<void>) | null; testId?: string } | null>(null);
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
  const requestedCursor = useRef<string | null>(null);
  const itemsRef = useRef<InboxMessageSummary[] | null>(null);
  const pendingRef = useRef<InboxMessageSummary[]>([]);
  const token = useRef<string | null>(null);   // the change check's own token: in memory only
  const lastPoll = useRef<number | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [rove, setRove] = useState(0);
  // round 3.2: the smart folder in view (null: the mail of a folder), its RFQ rows, and the work (tag and step) of every RFQ shown, by id
  const [smart, setSmart] = useState<SmartFolder | null>(smartFolder);
  const [smartRows, setSmartRows] = useState<SmartRfqRow[] | null>(null);
  const [smartCursor, setSmartCursor] = useState<string | null>(null);
  const [smartErr, setSmartErr] = useState<string | null>(null);
  const [smartMore, setSmartMore] = useState(false);
  const [smartCounts, setSmartCounts] = useState<Partial<Record<SmartFolder, number>>>({});
  /** The Possible RFQs waiting for this person (accepted detail: counted, never listed): shown on the Possible RFQs chip. */
  const [work, setWork] = useState<Map<string, RfqWork>>(new Map());
  // round 4.3: the WhatsApp customer line's chats, in the same list (null: not asked yet; an empty list when the line is off)
  const [chats, setChats] = useState<ChatRow[]>([]);
  const [deep, setDeep] = useState<{ rfqId: string; step: WorkStep | null } | null>(null);
  const deepDone = useRef('');   // the deep link already applied: a soft router.push to a NEW ?rfq=…&step=… while the inbox is open is applied; a page refresh does not re-select
  const smartSeq = useRef(0);
  const mailboxSeen = useRef(false);   // the first mailbox shown is not a "switch": an address's ?folder= stays open
  const smartRef = useRef<SmartFolder | null>(null);
  const smartRowsRef = useRef<SmartRfqRow[] | null>(null);
  const workRef = useRef(work);
  workRef.current = work;
  const paneRfqRef = useRef<string | null>(null);   // the RFQ whose pane is open (set below, each render)
  itemsRef.current = items; pendingRef.current = pending; smartRef.current = smart; smartRowsRef.current = smartRows;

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
    setFolders([]); setFolderId(null); setItems(null); setSelected(null); setErr(null); setNote(null); setQ(''); setSearch(NO_SEARCH_FILTERS); setChecked(new Set()); setPending([]); if (mailboxSeen.current) setSmart(null); if (mailboxId) mailboxSeen.current = true; token.current = null; lastPoll.current = null;
    if (mailboxId) void loadFolders(mailboxId, true);
  }, [mailboxId, loadFolders]);

  // 3. the list of the folder (a plain GET: newest first, the mailbox's own order; ?q is the provider's own search)
  const loadList = useCallback(async (more_: boolean) => {
    if (!mailboxId || !folderId) return;
    if (more_ && (!cursor || cursor === requestedCursor.current)) return;
    requestedCursor.current = more_ ? cursor : null;
    const mine = ++listSeq.current;
    if (!more_) setItems(null);
    setErr(null);
    setMore(more_);
    const qs = listQuery({ folder: folderId, q, filter, sort, dir, search, cursor: more_ ? cursor : null });
    const r = await apiFetch(`/inbox/${mailboxId}/messages?${qs}`).catch(() => null);
    if (mine !== listSeq.current) return;
    setMore(false);
    if (!r || !r.ok) { requestedCursor.current = null; setErr({ text: r ? await errorText(r) : down, reconnect: r?.status === 409 }); if (!more_) setItems([]); return; }
    const page = (await r.json()) as InboxPage;
    if (mine !== listSeq.current) return;
    setItems((cur) => (more_ && cur ? mergePage(cur, page.items) : page.items));
    setCursor(page.nextCursor);
    setSortedBy(page.sortedBy ?? 'server'); setScope(page.scope ?? null);
    if (!more_) { setRove(0); setPending([]); setChecked(new Set()); anchor.current = null; }
  }, [mailboxId, folderId, q, filter, sort, dir, search, cursor, down]);
  useEffect(() => { setCursor(null); setSelected(null); token.current = null; lastPoll.current = null; void loadList(false); }, [mailboxId, folderId, q, filter, sort, dir, search]);
  const searching = isSearching(q, search);

  // ── ROUND 3.2: THE STATUS TAGS, "NEEDS ME" AND THE SMART FOLDERS (reads only: GET /inbox/work and GET /inbox/rfqs; decision 61: never asked because a mail was opened, read or looked at) ──
  /** The work of these RFQs (a batch per 50): the tags of the rows and the step the pane opens on. */
  const askWork = useCallback(async (ids: string[]) => {
    for (const part of chunk(ids, 50)) {
      const r = await apiFetch(`/inbox/work?ids=${part.map(encodeURIComponent).join(',')}`).catch(() => null);
      if (!r || !r.ok) return;   // quiet: the rows keep the tags they had
      const got = parseWork(await r.json().catch(() => null));
      if (got.size) setWork((cur) => { const n = new Map(cur); for (const [k, w] of got) n.set(k, w); return n; });
    }
  }, []);
  /** A page of a smart folder: its rows' work (the same source as the tags) and the folder's number. */
  const notePage = useCallback((f: SmartFolder, page: SmartPage) => {
    setWork((cur) => { const n = new Map(cur); for (const it of page.items) if (it.work) n.set(it.rfqId, it.work); return n; });
    // the server's true counts when it gives them (every page carries them); only without them is a count worked out here (a total, or the rows of a folder shown in full)
    setSmartCounts((c) => ({ ...c, ...(page.counts ? page.counts : typeof page.total === 'number' ? { [f]: page.total } : !page.nextCursor ? { [f]: page.items.length } : {}) }));
  }, []);
  const loadSmart = useCallback(async (f: SmartFolder, more_: boolean) => {
    const mine = ++smartSeq.current;
    if (!more_) { setSmartRows(null); setSmartErr(null); setSmartCursor(null); setSmartRove(0); }
    setSmartMore(more_);
    const r = await apiFetch(`/inbox/rfqs?${rfqsQuery(f, more_ ? smartCursor : null)}`).catch(() => null);
    if (mine !== smartSeq.current) return;
    setSmartMore(false);
    if (!r || !r.ok) { setSmartErr(r ? await errorText(r) : down); if (!more_) setSmartRows([]); return; }
    const page = (await r.json()) as SmartPage;
    if (mine !== smartSeq.current) return;
    setSmartRows((have) => (more_ && have ? mergeSmart(have, page.items) : page.items));
    setSmartCursor(page.nextCursor);
    notePage(f, page);
  }, [smartCursor, down, notePage]);
  /** The "Needs me" number (the chip and the first smart folder): the first page of that folder; its rows are shown only when the folder is in view. */
  const countNeedsMe = useCallback(async () => {
    const r = await apiFetch(`/inbox/rfqs?${rfqsQuery('needs_me')}`).catch(() => null);
    if (!r || !r.ok) return;
    notePage('needs_me', (await r.json()) as SmartPage);
  }, [notePage]);
  useEffect(() => { void countNeedsMe(); }, [countNeedsMe]);
  useEffect(() => { if (smart) void loadSmart(smart, false); }, [smart]);
  // an address with ?folder=<smart folder>, also when it changes while the inbox is open
  useEffect(() => { if (smartFolder) setSmart(smartFolder); }, [smartFolder]);
  // the RFQs of the loaded list whose tag is not known yet. A mail opened or marked read changes no RFQ id, so it asks nothing.
  const missingKey = missingWorkIds(items ?? [], work).join(',');
  useEffect(() => { if (missingKey) void askWork(missingKey.split(',')); }, [missingKey, askWork]);
  /** The work moved, or time passed (the 60 s check): every RFQ on screen is asked again, and the "Needs me" number. The rows stay where they are (a tag changes in place). */
  const refreshTags = useCallback(() => {
    // the RFQ open in the pane is asked too (a deep link's RFQ may have no row on screen): its pane follows when its work moved (a partner's reply, the customer's answer)
    const ids = [...new Set([...workIdsOf(itemsRef.current ?? []), ...(smartRowsRef.current ?? []).map((x) => x.rfqId), ...(paneRfqRef.current ? [paneRfqRef.current] : [])])];
    if (ids.length) void askWork(ids);
    void countNeedsMe();
  }, [askWork, countNeedsMe]);
  useEffect(() => {
    const timer = setInterval(() => { if (!document.hidden) refreshTags(); }, POLL_MS);
    return () => clearInterval(timer);
  }, [refreshTags]);
  /** The pane read the RFQ's work (the same source): its row's tag follows at once. Only when the work CHANGED (a step was done) is the "Needs me" number asked again: opening the pane changes nothing. */
  const onPaneWork = (rfqId: string, w: RfqWork) => {
    const was = workRef.current.get(rfqId);
    if (was && was.tag.code === w.tag.code && was.tag.whose === w.tag.whose && was.step === w.step && JSON.stringify(was.tag.params ?? {}) === JSON.stringify(w.tag.params ?? {})) return;
    setWork((cur) => new Map(cur).set(rfqId, w));
    if (was) void countNeedsMe();
  };
  /** Round 4.3: the chats of the customer line (GET /inbox/whatsapp/chats): asked with the list, on Refresh and on the 60 s check. Reading them changes nothing (decision 31); a line that is off gives none. */
  const loadChats = useCallback(async () => {
    const r = await apiFetch('/inbox/whatsapp/chats').catch(() => null);
    if (!r || !r.ok) return;
    const a = (await r.json().catch(() => null)) as ChatsAnswer | null;
    setChats(a?.enabled ? a.items : []);
  }, []);
  useEffect(() => { void loadChats(); }, [loadChats]);
  useEffect(() => { const t = setInterval(() => { if (!document.hidden) void loadChats(); }, POLL_MS); return () => clearInterval(t); }, [loadChats]);
  // an RFQ chat carries its RFQ's tag exactly like RFQ mail (the same work source, decision 61)
  const chatRfqKey = [...new Set(chats.map((c) => c.rfq?.id).filter((x): x is string => !!x && !work.has(x)))].join(',');
  useEffect(() => { if (chatRfqKey) void askWork(chatRfqKey.split(',')); }, [chatRfqKey, askWork]);
  /** Choose a smart folder (the "Needs me" filter and chip choose the first): its RFQ rows take the place of the mail list. Nothing is opened or marked. */
  const pickSmart = (f: SmartFolder | null) => { setSmart(f); setChecked(new Set()); };

  // the unread count of the folder in view, spoken when it changes
  const unreadHere = folder?.unread ?? null;
  const prevUnread = useRef<number | null>(null);
  useEffect(() => {
    if (unreadHere === null) return;
    if (prevUnread.current !== unreadHere) setSaid(tr('{n} unread in {folder}', { n: unreadHere, folder: folder ? folderName(folder) : '' }));
    prevUnread.current = unreadHere;
  }, [unreadHere, folderId, lang]);

  /** The list is in view from its first row: the list pane's own scroll is at the top (or, when the page itself scrolls on a narrow screen, its head is on screen), and the mail (not a smart folder) is showing. */
  const atTop = (): boolean => {
    const el = listBox.current;
    if (!el || smartRef.current) return false;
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
  useEffect(() => { flushIfTop(); }, [smart, pending.length]);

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
    // new mail goes on top only in the mailbox's own order and outside a search (the same filter as the list in view)
    if (c.newCount > 0 && itemsRef.current && !isSearching(q, search) && newestFirst(sort, dir)) {
      const first = await apiFetch(`/inbox/${mailboxId}/messages?${listQuery({ folder: folderId, filter })}`).catch(() => null);
      if (!first || !first.ok || seq !== listSeq.current) return;
      const page = (await first.json()) as InboxPage;
      const fresh = newOnes(itemsRef.current ?? [], page.items, pendingRef.current);
      if (fresh.length) {
        if (atTop()) insertAtTop(fresh);   // at the top: straight in, no pill
        else setPending((p) => [...fresh, ...p]);   // scrolled down: keep the place, show the pill
      }
      refreshTags();   // new mail may move the work (a partner's reply, the customer's answer): the tags are asked again (reads only)
    }
  }, [mailboxId, folderId, q, search, filter, sort, dir, refreshTags, loadFolders]);
  useEffect(() => {
    if (!mailboxId || !folderId || items === null) return;
    void pollNow();   // the first answer is only the baseline (0 new)
    const timer = setInterval(() => { void pollNow(); }, POLL_MS);
    const onFocus = () => { void pollNow(); refreshTags(); };   // back at the window: new mail, and the work of the RFQs on screen (reads only; nothing is marked)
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

  /** The person's own change: one POST, then the list and the folder counts follow without a reload. Archive and delete go through `act` (Undo, and the next row is focused). */
  async function change(id: string, op: InboxChange, byButton = false) {
    if (!mailboxId) return;
    if (op === 'archive' || op === 'delete') { void act(op, [id]); return; }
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
    setNote(null); setPanelGone(false); setSelected(s); setDeep(null);
    if (typeof window !== 'undefined' && window.matchMedia('(max-width: 760px)').matches) setTimeout(() => document.getElementById('convo-pane')?.focus(), 0);
  };
  /** Round 5.4, KEYBOARD: a row opened with Enter or Space puts the focus in that RFQ's pane (the next Tab is its first control), not after the 100 rows of the list. A click does not move the focus. */
  const focusPaneOf = (rfqId: string) => {
    let tries = 0;
    const timer = setInterval(() => {
      const el = document.querySelector<HTMLElement>(`[data-testid="rfq-pane"][data-rfq-id="${rfqId}"]`);
      if (el) { clearInterval(timer); el.focus({ preventScroll: true }); } else if (++tries > 80) clearInterval(timer);
    }, 50);
  };
  /** The arrows, Home and End move the focus along the smart folder's rows (nothing is opened or marked: Enter opens). */
  const smartKeys = (e: React.KeyboardEvent<HTMLUListElement>) => {
    const n = smartRows?.length ?? 0;
    const at = smartRefs.current.findIndex((b) => b === document.activeElement);
    if (!n || at < 0) return;
    const to = e.key === 'ArrowDown' ? at + 1 : e.key === 'ArrowUp' ? at - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? n - 1 : null;
    if (to === null) return;
    e.preventDefault();
    const i = Math.max(0, Math.min(n - 1, to));
    setSmartRove(i); smartRefs.current[i]?.focus();
  };
  const back = () => { setSelected(null); setTimeout(() => rows.current[rove]?.focus(), 0); };
  /** An RFQ's reference, when a row on screen has it. */
  const refOf = (rfqId: string): string => (itemsRef.current ?? []).find((m) => m.rfq?.id === rfqId)?.rfq?.reference ?? smartRowsRef.current?.find((x) => x.rfqId === rfqId)?.reference ?? '';

  // THE DEEP LINK (/inbox?rfq=<id>&step=<step>, from an alert, a notice or Aqeel): once the list is there, that RFQ is selected (its bunch row, or its smart-folder row) and the pane opens on that step.
  // It is opened as a bunch with no "opened" mail, so the conversation marks nothing read (decision 31); the address is not changed.
  const deepKey = deepLink ? `${deepLink.rfqId}:${deepLink.step ?? ''}` : '';
  // It waits for the mail list (choosing a mailbox or a folder clears the selection), or for the list's failure: a mailbox whose folders or mail cannot be read still opens the RFQ's pane.
  useEffect(() => {
    if (!deepLink || (items === null && !err) || deepDone.current === deepKey || compose) return;
    deepDone.current = deepKey;
    setNote(null); setPanelGone(false);
    setSelected({ kind: 'bunch', rfqId: deepLink.rfqId, reference: refOf(deepLink.rfqId), latest: null });
    setDeep(deepLink);
  }, [deepKey, items === null, !!err]);
  useEffect(() => {
    if (selected?.kind !== 'bunch' || selected.reference) return;
    const ref = refOf(selected.rfqId);
    if (ref) setSelected({ ...selected, reference: ref });
  }, [items, smartRows]);

  // "Not for us" took the mark off; Undo brings it back (for 10 seconds)
  const offerUndo = (id: string, was: InboxMessageSummary['possible'], undoCall: () => Promise<void>) => {
    if (toastTimer.current) clearTimeout(toastTimer.current);
    patch(id, { possible: undefined }); setPanelGone(true);
    setUndo({ text: tr('Marked as not for us.'), undo: async () => { await undoCall(); patch(id, { possible: was }); setPanelGone(false); setUndo({ text: tr('The mail is back in the list.'), undo: null }); toastTimer.current = setTimeout(() => setUndo(null), 4_000); } });
    toastTimer.current = setTimeout(() => setUndo(null), 10_000);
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
  /** `messageId`: a row's mail (a shortcut or the row's menu) when it is not the one open. Starting a reply does not open the mail, so it marks nothing read. */
  function startReply(kind: Exclude<ComposeKind, 'new'>, messageId?: string, sourceMailboxId?: string) {
    if (starting) return;
    if (compose) { flash(tr('Finish or close the mail you are writing first.')); return; }
    void askFirst(mailbox?.kind === 'common' ? ASK_ON_COMMON_REPLY : ASK_ON_REPLY, () => void startReplyNow(kind, messageId, sourceMailboxId));
  }
  async function startReplyNow(kind: Exclude<ComposeKind, 'new'>, messageId?: string, sourceMailboxId?: string) {
    const id = messageId ?? (selected?.kind === 'mail' ? selected.m.id : selected?.kind === 'bunch' ? selected.latest?.id : undefined);
    const source = sourceMailboxId ?? mailboxId;
    if (!source || !id || starting) return;
    setStarting(true); setComposeNote(null);
    const path = kind === 'reply' ? 'reply' : kind === 'replyAll' ? 'reply-all' : 'forward';
    const r = await apiFetch(`/inbox/${source}/messages/${encodeURIComponent(id)}/${path}`, json('POST', {})).catch(() => null);
    if (!r || !r.ok) { setStarting(false); return startFailed(r, 'convo'); }
    await openAnswer((await r.json()) as StartAnswer, kind, mailbox?.kind === 'common');
    setStarting(false);
  }
  async function startNew() {
    if (starting) return;
    if (compose) { flash(tr('Finish or close the mail you are writing first.')); return; }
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
    else if (how === 'popped') flash(tr('The draft opened in a new window.'));
    if (how === 'drafts' && own) { wantFolder.current = 'drafts'; if (mailboxId === own.id) { const d = folders.find((f) => f.kind === 'drafts'); if (d) setFolderId(d.id); } else setMailboxId(own.id); }
    else if (mailboxId) { void loadFolders(mailboxId, false); if (c?.kind === 'plain' && (folder?.kind === 'sent' || folder?.kind === 'drafts')) void loadList(false); }
    setTimeout(() => (document.getElementById('convo-pane') ?? rows.current[rove])?.focus(), 0);
  }
  const footerOfferSeen = () => { void apiFetch(`/inbox/notices/${NOTICE_FOOTER}/seen`, json('POST')).catch(() => null); };

  const shownRows: InboxRow[] = buildRows(items ?? [], { possibleOnly });
  const rowKeys = shownRows.map((r) => r.key);
  // the row to FOCUS (never open: decision 31) once the list without the mail that left is on screen. An effect, not a timer: React 19 may run a timer before it has drawn the new list.
  const focusAfter = useRef<string | null>(null);
  useEffect(() => {
    const k = focusAfter.current;
    if (!k) return;
    focusAfter.current = null;
    const i = rowKeys.indexOf(k);
    if (i >= 0) rows.current[i]?.focus();
  }, [items]);

  // ── MOVING ALONG THE LIST AND SELECTING (decision 31: none of this opens a mail or marks anything) ──
  /** Arrows, j / k, Home / End: the focus moves to that row. With `extend` (Shift) the selection grows from the anchor; without it a multi-selection is let go (as in Outlook). */
  function moveTo(i: number, extend: boolean) {
    if (!rowKeys.length) return;
    const n = Math.max(0, Math.min(rowKeys.length - 1, i));
    if (extend) { if (!checked.size || !anchor.current) anchor.current = rowKeys[rove] ?? rowKeys[n]!; setChecked(extendTo(rowKeys, anchor.current, rowKeys[n]!)); }
    else { if (checked.size) setChecked(new Set()); anchor.current = rowKeys[n]!; }
    setRove(n); rows.current[n]?.focus();
  }
  /** The rows an action is for: the selection; else the row the keyboard is on (when the focus is in the list); else the mail that is open (when its row is in the list). Never a row by default. */
  function targetKeys(inList: boolean): string[] {
    if (checked.size) return rowKeys.filter((k) => checked.has(k));
    if (inList && rowKeys[rove]) return [rowKeys[rove]!];
    const open = selKey(selected);
    return open && rowKeys.includes(open) ? [open] : [];
  }
  const rowsOf = (keys: string[]) => shownRows.filter((r) => keys.includes(r.key));
  const mailOf = (r: InboxRow) => (r.kind === 'mail' ? r.m : r.latest);

  // ── THE PERSON'S OWN MAIL ACTIONS: POST /inbox/:mb/bulk (each mail done separately). Only an explicit click, menu item or key gets here. ──
  async function act(action: MailAction, ids: string[], o: { folder?: InboxFolder } = {}) {
    if (!mailboxId || !ids.length || (action === 'move' && !o.folder)) return;
    if (!mailbox?.canManage) { flash(tr('This mailbox is connected read-only.')); return; }
    setBusy(true); setListNote(null);
    const results: BulkResult[] = [];
    let failed: string | null = null;
    // the folder being viewed, as a hint for Gmail (a mail only under a user label: Undo needs it); never when the results come from all folders
    const viewed = folderId && (search as { scope?: string } | null)?.scope !== 'all' ? { from: folderId } : {};
    const body = action === 'move' ? { folderId: o.folder!.id, ...viewed } : action === 'delete' ? viewed : {};
    if (ids.length === 1) {
      // one mail: its own route (the same as the conversation's buttons), answering { ok, from, to }
      const r = await apiFetch(`/inbox/${mailboxId}/messages/${encodeURIComponent(ids[0]!)}/${action}`, json('POST', body)).catch(() => null);
      if (!r || !r.ok) failed = r ? await errorText(r) : down;
      else { const a = (await r.json().catch(() => ({}))) as { from?: string; to?: string; newId?: string | null }; results.push({ id: ids[0]!, ok: true, from: a.from, to: a.to, newId: a.newId ?? null }); }
    } else for (const part of chunk(ids)) {
      const r = await apiFetch(`/inbox/${mailboxId}/bulk`, json('POST', { ids: part, action, ...body })).catch(() => null);
      if (!r || !r.ok) { failed = r ? await errorText(r) : down; break; }
      results.push(...((await r.json()) as { results: BulkResult[] }).results);
    }
    setBusy(false);
    const done = new Set(results.filter((x) => x.ok).map((x) => x.id));
    const bad = ids.length - done.size;
    if (failed) setListNote({ text: failed, code: null });
    else if (bad > 0) setListNote({ text: tr('{n|mail} could not be changed.', { n: bad }), code: null });
    const p = patchFor(action);
    if (p) for (const id of done) patch(id, p);
    if (removesFromList(action) && done.size) {
      // the rows that leave, and the row that takes the place of the first one: FOCUSED, never opened (decision 31)
      const gone = new Set(shownRows.filter((r) => (r.kind === 'mail' ? done.has(r.m.id) : (items ?? []).filter((m) => m.rfq?.id === r.rfq.id).every((m) => done.has(m.id)))).map((r) => r.key));
      const nextKey = nextAfterRemoval(rowKeys, gone, rowKeys[rove] ?? null);
      const after = (items ?? []).filter((m) => !done.has(m.id));
      setItems(after);
      setChecked(new Set()); anchor.current = nextKey;
      const openKey = selKey(selected);
      if (openKey && (gone.has(openKey) || (selected?.kind === 'mail' && done.has(selected.m.id)))) setSelected(null);
      const idx = nextKey ? buildRows(after, { possibleOnly }).findIndex((r) => r.key === nextKey) : -1;
      setRove(Math.max(0, idx));
      if (!compose && idx >= 0) focusAfter.current = nextKey;
      const n = done.size;
      const text = action === 'archive' ? (n === 1 ? tr('Archived.') : tr('{n|mail} archived.', { n }))
        : action === 'delete' ? (n === 1 ? tr('Deleted.') : tr('{n|mail} deleted.', { n }))
        : (n === 1 ? tr('Moved to {folder}.', { folder: o.folder ? folderName(o.folder) : '' }) : tr('{n|mail} moved to {folder}.', { n, folder: o.folder ? folderName(o.folder) : '' }));
      offerMoveUndo(text, results);
    }
    void loadFolders(mailboxId, false);
  }
  /** Undo (about 10 seconds): every mail goes back to the folder the answer said it left. */
  function offerMoveUndo(text: string, results: BulkResult[]) {
    if (toastTimer.current) clearTimeout(toastTimer.current);
    const groups = undoGroups(results);
    const mb = mailboxId;
    setSaid(text);
    setUndo({ text, testId: 'undo-move', undo: groups.length && mb ? async () => {
      let ok = true;
      for (const g of groups) for (const part of chunk(g.ids)) {
        const r = await apiFetch(`/inbox/${mb}/bulk`, json('POST', { ids: part, action: 'move', folderId: g.folderId, ...(g.from ? { from: g.from } : {}) })).catch(() => null);
        if (!r || !r.ok) ok = false;
      }
      setUndo({ text: ok ? tr('The mail is back in the list.') : tr('Some mail could not be put back.'), undo: null });
      toastTimer.current = setTimeout(() => setUndo(null), 4_000);
      if (mb === mailboxId) { void loadList(false); void loadFolders(mb, false); }
    } : null });
    toastTimer.current = setTimeout(() => setUndo(null), 10_000);
  }
  /** An action on rows (a menu, the bulk bar, a key, a hover button): their mail ids. Flag on a mix of flagged and unflagged flags them all. */
  function actOnRows(action: MailAction | 'flagToggle', keys: string[], folder?: InboxFolder) {
    const rs = rowsOf(keys);
    const ids = idsOfRows(rs, new Set(keys), items ?? []);
    const a: MailAction = action === 'flagToggle' ? (rs.every((r) => mailOf(r).flagged) ? 'unflag' : 'flag') : action;
    if (a === 'move' && !folder) { setMoving(ids); return; }
    void act(a, ids, { folder });
  }

  // ── THE RIGHT-CLICK MENU OF A ROW (also Shift+F10 and the menu key) ──
  const makeRfq = useMakeRfq(down);
  function openRowMenu(i: number, el: HTMLElement, x?: number, y?: number) {
    const key = rowKeys[i]!;
    let keys = [key];
    if (checked.has(key)) keys = rowKeys.filter((k) => checked.has(k));
    else { if (checked.size) setChecked(new Set()); setRove(i); anchor.current = key; }
    const r = el.getBoundingClientRect();
    setRowMenu({ x: x && y ? x : r.left + 24, y: x && y ? y : r.top + r.height / 2, keys, back: el });
  }
  const ROW_MENU_WORDS: Record<RowMenuItem, string> = {
    reply: tr('Reply'), replyAll: tr('Reply all'), forward: tr('Forward'), read: tr('Mark as read'), unread: tr('Mark unread'), flag: tr('Flag'), unflag: tr('Unflag'),
    archive: tr('Archive'), delete: tr('Delete'), move: tr('Move to…'), makeRfq: tr('Make an RFQ from it'),
  };
  const ROW_MENU_ICONS = { reply: 'arrowLeft', replyAll: 'arrowLeft', forward: 'arrow', read: 'mail', unread: 'mail', flag: 'flag', unflag: 'flag', archive: 'archive', delete: 'trash', move: 'folder', makeRfq: 'plus' } as const;
  function rowMenuEntries(keys: string[]): MenuEntry[] {
    const rs = rowsOf(keys);
    const single = rs.length === 1 ? rs[0]! : null;
    const m1 = single ? mailOf(single) : null;
    const list = rowMenuItems({
      count: rs.length, anyUnread: rs.some((r) => (r.kind === 'mail' ? !r.m.read : r.unread)), anyRead: rs.some((r) => (r.kind === 'mail' ? r.m.read : !r.unread)),
      allFlagged: rs.length > 0 && rs.every((r) => mailOf(r).flagged), canManage: !!mailbox?.canManage,
      canMakeRfq: !!single && single.kind === 'mail' && single.m.canMakeRfq === true && !single.m.rfq, draft: folder?.kind === 'drafts',
    });
    return list.map((it, n) => ({
      id: it, label: ROW_MENU_WORDS[it], testId: `rm-${it}`, icon: ROW_MENU_ICONS[it], sep: n > 0 && (it === 'read' || it === 'unread') && ['reply', 'replyAll', 'forward'].includes(list[n - 1]!) || (it === 'makeRfq' && n > 0),
      onSelect: () => {
        if (it === 'reply' || it === 'replyAll' || it === 'forward') { if (m1) startReply(it, m1.id); return; }
        if (it === 'makeRfq') { if (m1 && mailboxId) void makeRfq(mailboxId, m1.id).then((e) => { if (e) setListNote({ text: e, code: null }); }); return; }
        actOnRows(it, keys);
      },
    }));
  }

  // ── DRAGGING ROWS ONTO A FOLDER: only the mail ids travel (never a subject or an address) ──
  function onDragRow(e: React.DragEvent, i: number) {
    if (!mailbox?.canManage) { e.preventDefault(); return; }
    const key = rowKeys[i]!;
    const keys = checked.has(key) ? rowKeys.filter((k) => checked.has(k)) : [key];
    const ids = idsOfRows(rowsOf(keys), new Set(keys), items ?? []);
    e.dataTransfer.setData(MAIL_DRAG_TYPE, JSON.stringify(ids));
    e.dataTransfer.effectAllowed = 'move';
  }

  // ── FOLDERS: create, rename, delete (the person's own only), favorites ──
  async function saveFolder(name: string) {
    if (!mailboxId || !folderDlg) return;
    setFolderBusy(true); setFolderErr(null);
    const r = folderDlg.mode === 'new'
      ? await apiFetch(`/inbox/${mailboxId}/folders`, json('POST', { name, ...(folderDlg.parent ? { parentId: folderDlg.parent.id } : {}) })).catch(() => null)
      : await apiFetch(`/inbox/${mailboxId}/folders/${encodeURIComponent(folderDlg.f.id)}`, json('PATCH', { name })).catch(() => null);
    setFolderBusy(false);
    if (!r || !r.ok) { setFolderErr(r ? await errorText(r) : down); return; }
    setFolderDlg(null);
    flash(folderDlg.mode === 'new' ? tr('Folder made.') : tr('Folder renamed.'));
    void loadFolders(mailboxId, false);
  }
  async function deleteFolder() {
    if (!mailboxId || !folderDel) return;
    setFolderBusy(true); setFolderErr(null);
    const r = await apiFetch(`/inbox/${mailboxId}/folders/${encodeURIComponent(folderDel.id)}`, json('DELETE')).catch(() => null);
    setFolderBusy(false);
    if (!r || !r.ok) { setFolderErr(r ? await errorText(r) : down); return; }
    const was = folderDel.id;
    setFolderDel(null);
    flash(tr('Folder deleted.'));
    const list = await loadFolders(mailboxId, false);
    if (was === folderId) setFolderId((list ?? folders).find((f) => f.kind === 'inbox')?.id ?? null);
  }
  const favTokens = mailboxId ? (favs[mailboxId] ?? [...DEFAULT_FAVORITES]) : [];
  const favoriteList = favoriteFolders(folders, favTokens);
  const pickFolder = (id: string) => { if (id !== folderId || smart) { setFolderId(id); setSmart(null); setChecked(new Set()); } };

  // ── LAYOUT ──
  const setPane = (k: 'folderW' | 'listW' | 'listH') => ({ onMove: (px: number) => setLive((l) => ({ ...l, [k]: px })), onDone: (px: number) => { setLive({}); setLayout({ [k]: px }); } });

  // ── THE KEYBOARD (the Outlook set): only when the focus is not in a text field, the editor or a dialog; off from the View menu (arrows, Enter and Esc always work) ──
  function onShortcut(e: KeyboardEvent) {
    if (e.defaultPrevented) return;
    const el = document.activeElement as HTMLElement | null;
    const id = shortcutOf(e, L.shortcuts);
    if (!id) return;
    const typing = typingIn(el);
    if (typing && !(id === 'search' && !el?.closest('.compose, [role="dialog"], [role="alertdialog"]'))) return;
    if (asking || consentOpen || keysOpen || moving || folderDlg || folderDel || rowMenu) return;
    const inList = !smart && !!el?.closest('[data-testid="mail-list"]');
    if (MOVES.has(id)) {
      if (!inList) return;
      const li = el?.closest<HTMLElement>('li[data-row-key]');
      const at = li ? rowKeys.indexOf(li.dataset.rowKey!) : rove;
      const i = at >= 0 ? at : rove;
      if (id === 'next' || id === 'prev') { e.preventDefault(); moveTo(i + (id === 'next' ? 1 : -1), false); }
      else if (id === 'extendNext' || id === 'extendPrev') { e.preventDefault(); if (i !== rove) setRove(i); moveTo(i + (id === 'extendNext' ? 1 : -1), true); }
      else if (id === 'first' || id === 'last') { e.preventDefault(); moveTo(id === 'first' ? 0 : rowKeys.length - 1, false); }
      else if (id === 'popout') { e.preventDefault(); const r = shownRows[i]; if (r && mailboxId) openReadWindow(mailboxId, mailOf(r).id); }   // the window itself follows the read-state rule; nothing is selected or marked here
      else if (id === 'menu' && rows.current[i]) { e.preventDefault(); openRowMenu(i, rows.current[i]!); }
      return;   // 'open' is the row button's own Enter (a click)
    }
    if (id === 'escape') {
      if (checked.size) { setChecked(new Set()); return; }
      if (selected && !compose) { e.preventDefault(); back(); }
      else if (searching) { e.preventDefault(); leaveSearch(); }
      return;
    }
    if (id === 'search') {
      e.preventDefault();
      if (selected && !compose) { setSelected(null); requestAnimationFrame(() => document.getElementById('mail-search-input')?.focus()); }
      else document.getElementById('mail-search-input')?.focus();
      return;
    }
    if (id === 'help') { e.preventDefault(); setKeysOpen(true); return; }
    if (id === 'new') { e.preventDefault(); void startNew(); return; }
    const keys = !smart ? targetKeys(inList) : [];
    if (id === 'reply' || id === 'replyAll' || id === 'forward') {
      const open = selKey(selected);
      if (open && (!inList || keys[0] === open) && !checked.size) { e.preventDefault(); startReply(id); return; }
      const rs = rowsOf(keys);
      if (rs.length === 1 && folder?.kind !== 'drafts') { e.preventDefault(); startReply(id, mailOf(rs[0]!).id); }
      return;
    }
    if (!keys.length) return;
    e.preventDefault();
    if (id === 'archive') actOnRows('archive', keys);
    else if (id === 'delete') actOnRows('delete', keys);
    else if (id === 'flag') actOnRows('flagToggle', keys);
    else if (id === 'read' || id === 'unread') actOnRows(id, keys);   // the person's explicit Q / U (decision 31 allows exactly this)
  }
  // a pop-out window (lib/mail-window.ts) tells this page what happened there: a mail it showed was marked read there (only the row's mark follows here: no call), or a draft it held was closed
  const popRef = useRef<(e: MessageEvent) => void>(() => {});
  popRef.current = (e: MessageEvent) => {
    if (e.origin !== window.location.origin || !isPopOutNotice(e.data)) return;
    const n = e.data;
    if (n.mailboxId !== mailboxId) return;
    if (n.kind === 'read') patch(n.messageId, { read: true });
    else { void loadFolders(n.mailboxId, false); if (folder?.kind === 'sent' || folder?.kind === 'drafts') void loadList(false); }
  };
  useEffect(() => {
    const h = (e: MessageEvent) => popRef.current(e);
    window.addEventListener('message', h);
    return () => window.removeEventListener('message', h);
  }, []);
  const shortcutRef = useRef(onShortcut);
  shortcutRef.current = onShortcut;
  useEffect(() => {
    const h = (e: KeyboardEvent) => shortcutRef.current(e);
    document.addEventListener('keydown', h);
    return () => document.removeEventListener('keydown', h);
  }, []);
  const leaveSearch = () => { setQ(''); setSearch(NO_SEARCH_FILTERS); setTimeout(() => rows.current[rove]?.focus(), 0); };

  if (mailboxes === null) return <p className="muted" role="status"><T>Loading your mail…</T></p>;
  if (mailboxes.length === 0) {
    return (
      <section className="card no-mailbox" data-testid="no-mailbox" aria-labelledby="no-mailbox-h">
        <span className="no-mailbox-icon" aria-hidden><Icon name="mail" size={28} /></span>
        <h2 id="no-mailbox-h"><T>No mailbox is connected yet.</T></h2>
        <p><T>Connect your mailbox and your mail shows here, exactly as it is in your mailbox.</T></p>
        <Link className="button primary" href="/mailboxes" data-testid="connect-mailbox"><T>Connect a mailbox</T></Link>
      </section>
    );
  }

  // the panel exists only for RFQ mail and a Possible RFQ: the list's marks say so before anything is asked
  const m0 = selected?.kind === 'mail' ? selected.m : selected?.kind === 'bunch' ? selected.latest : null;
  const firstMail = shownRows[0];
  const previewMail = !selected && !compose && !smart && !narrow && folder?.kind === 'inbox' && firstMail ? mailOf(firstMail) : null;
  const readingMail = m0 ?? previewMail;
  // round 4.3: an RFQ chat opens its RFQ's pane, like RFQ mail; an ordinary chat has none (decision 13: shown as it is)
  const chatRfq = selected?.kind === 'chat' ? selected.row.rfq?.id ?? null : null;
  const hasPanel = !compose && !!selected && !panelGone && (selected.kind === 'chat' ? !!chatRfq : (selected.kind === 'bunch' || !!selected.m.rfq || !!selected.m.possible || !!selected.m.partnerReply));
  const panelTarget = selected?.kind === 'chat' ? (chatRfq ? { rfqId: chatRfq } : null) : selected?.kind === 'bunch' ? (selected.latest && mailboxId ? { mailboxId, messageId: selected.latest.id } : { rfqId: selected.rfqId }) : m0 && mailboxId ? { mailboxId, messageId: m0.id } : null;
  // an RFQ with no mail (a smart-folder row without one): the pane takes the reading area, alone
  const paneOnly = hasPanel && selected?.kind === 'bunch' && !!selected.paneOnly;
  // the step the pane opens on: the deep link's, for that RFQ only; otherwise the pane opens on the RFQ's next step itself
  const paneStep: WorkStep | null = selected?.kind === 'bunch' && deep?.rfqId === selected.rfqId ? deep.step : null;
  const paneRfq = selected?.kind === 'bunch' ? selected.rfqId : selected?.kind === 'chat' ? chatRfq : m0?.rfq?.id ?? null;
  paneRfqRef.current = hasPanel ? paneRfq : null;
  const pane = hasPanel && panelTarget ? (
    <RfqPanel key={'rfqId' in panelTarget ? panelTarget.rfqId : `${panelTarget.mailboxId}:${panelTarget.messageId}`} target={panelTarget} step={paneStep} listWork={paneRfq ? work.get(paneRfq) : undefined} onGone={() => setPanelGone(true)}
      onWork={onPaneWork} onOpenRfq={(id, st) => { open({ kind: 'bunch', rfqId: id, reference: refOf(id), latest: null }); if (st) { setDeep({ rfqId: id, step: st }); if (smart) void loadSmart(smart, false); else void loadList(false); void loadChats(); } /* round 5.4 (P4): an RFQ was just made from a Possible RFQ: the list is read again, so the mail loses its mark and the count follows */ }}
      onNotForUs={(_mb, messageId, undoCall) => offerUndo(messageId, m0?.id === messageId ? m0.possible : undefined, undoCall)} />
  ) : null;

  /** Undo a "Not for us" in the common mailbox (any coordinator, within 12 hours): the row's possible mark comes back with the next list. */
  async function undoDismissed(id: string) {
    if (!mailboxId) return;
    const r = await apiFetch(`/inbox/${mailboxId}/messages/${encodeURIComponent(id)}/not-for-us/undo`, json('POST')).catch(() => null);
    if (r && r.ok) void loadList(false); else if (r) setListNote({ text: await errorText(r), code: null });
  }

  // the View, Filter and Sort menus (layout and list choices only: none of them opens or marks a mail)
  const allChecked = shownRows.length > 0 && rowKeys.every((k) => checked.has(k));
  const someChecked = checked.size > 0;
  const viewEntries: MenuEntry[] = [
    ...(['roomy', 'cozy', 'compact'] as Density[]).map((d, n): MenuEntry => ({ id: `d-${d}`, label: trd(DENSITY_WORDS[d]), testId: `density-${d}`, role: 'menuitemradio', checked: L.density === d, group: n === 0 ? tr('Density') : undefined, onSelect: () => setLayout({ density: d }) })),
    ...(['right', 'bottom'] as ReadingPane[]).map((p, n): MenuEntry => ({ id: `r-${p}`, label: trd(READING_WORDS[p]), testId: `reading-${p}`, role: 'menuitemradio', checked: L.reading === p, group: n === 0 ? tr('Reading pane') : undefined, sep: n === 0, onSelect: () => setLayout({ reading: p }) })),
    { id: 'folders', label: tr('Folder pane'), testId: 'view-folders', role: 'menuitemcheckbox', checked: L.folders, sep: true, onSelect: () => setLayout({ folders: !L.folders }) },
    { id: 'keys', label: tr('Keyboard shortcuts on'), testId: 'view-shortcuts', role: 'menuitemcheckbox', checked: L.shortcuts, onSelect: () => setLayout({ shortcuts: !L.shortcuts }) },
    { id: 'keylist', label: tr('Show the keyboard shortcuts'), testId: 'view-shortcut-list', icon: 'help', onSelect: () => setKeysOpen(true) },
  ];
  // "Needs me" sits beside Unread and Flagged (decision 62): it shows the RFQ rows tagged "Needs you" (the first smart folder). Any other choice goes back to the mail.
  const filterEntries: MenuEntry[] = LIST_FILTERS.flatMap((f): MenuEntry[] => {
    const e: MenuEntry = { id: f, label: trd(FILTER_WORDS[f]), testId: `list-filter-${f}`, role: 'menuitemradio', checked: !smart && filter === f, onSelect: () => { setFilter(f); pickSmart(null); } };
    return f === 'flagged' ? [e, { id: 'needs_me', label: trd(SMART_WORDS.needs_me), testId: 'filter-needs-me', role: 'menuitemradio', checked: smart === 'needs_me', onSelect: () => pickSmart('needs_me') }] : [e];
  });
  const needsMeN = smartCounts.needs_me;
  const DIR_WORDS: Record<SortKey, [string, string]> = { date: [tr('Newest on top'), tr('Oldest on top')], from: [tr('Z to A'), tr('A to Z')], subject: [tr('Z to A'), tr('A to Z')], size: [tr('Largest on top'), tr('Smallest on top')] };
  const sortEntries: MenuEntry[] = [
    ...SORT_KEYS.map((k, n): MenuEntry => ({ id: k, label: trd(SORT_WORDS[k]), testId: `list-sort-${k}`, role: 'menuitemradio', checked: sort === k, group: n === 0 ? tr('Sort by') : undefined, onSelect: () => { setSort(k); setDir(k === 'date' || k === 'size' ? 'desc' : 'asc'); } })),
    ...(['desc', 'asc'] as SortDir[]).map((d, n): MenuEntry => ({ id: d, label: DIR_WORDS[sort][d === 'desc' ? 0 : 1], testId: `list-sort-dir-${d}`, role: 'menuitemradio', checked: dir === d, group: n === 0 ? tr('Order') : undefined, sep: n === 0, onSelect: () => setDir(d) })),
  ];

  /** The status tag of an RFQ row (decision 61): whose turn and what next. "Needs you" has its own look, an icon and the words (never colour alone). Ordinary mail never gets here. */
  const rowTag = (w: RfqWork | undefined) => {
    if (!w) return null;
    const tone = tagTone(w.tag.whose);
    return (
      <span className={`row-tag ${tone}`} data-testid="row-tag" data-whose={w.tag.whose} data-code={w.tag.code} data-needs-me={w.needsMe ? '' : undefined}>
        {tone === 'need' && <Icon name="alert" size={14} />}{tone === 'done' && <Icon name="check" size={14} />}{tone === 'wait' && <Icon name="clock" size={14} />}
        <span>{tagText(w, lang, zone)}</span>
      </span>
    );
  };
  /** A row of a smart folder: an RFQ (its newest mail's sender and subject when it has mail), its tag. Choosing it opens the pane on the RFQ: its mail is never marked read from here. */
  const smartRow = (x: SmartRfqRow, i: number) => {
    const isSel = selKey(selected) === `rfq:${x.rfqId}`;
    const alone = noMail(x);
    const when = x.latestMail?.receivedAt ?? x.since ?? null;
    return (
      <li key={x.rfqId} className="mail-li" data-row-key={`rfq:${x.rfqId}`}>
        <button type="button" className="mail-row" data-testid="smart-row" data-rfq={x.reference} data-rfq-id={x.rfqId} data-kind="rfq" aria-current={isSel ? 'true' : undefined}
          ref={(el) => { smartRefs.current[i] = el; }} tabIndex={i === smartRove ? 0 : -1} onFocus={() => setSmartRove(i)}
          onClick={(e) => { if (e.detail === 0) focusPaneOf(x.rfqId); return (alone && x.chatPartyId ? open({ kind: 'chat', row: { key: `${x.chatPartyId}:${x.rfqId}`, partyId: x.chatPartyId, rfq: { id: x.rfqId, reference: x.reference, status: 'open' }, name: x.customer ?? x.reference } }) : open({ kind: 'bunch', rfqId: x.rfqId, reference: x.reference, latest: null, paneOnly: alone })); }}>
          <span className="dot" aria-hidden="true" />
          <span className="row-top">
            <b className="row-from" dir="auto"><bdi dir="ltr">{x.reference}</bdi>{x.customer ? <> · <bdi>{x.customer}</bdi></> : null}</b>
            {when && <time className="row-time small" dateTime={when}>{listWhen(when, lang, zone)}</time>}
          </span>
          <span className="row-subject" dir="auto"><span className="subj">{alone ? (x.chatPartyId ? <span className="muted"><T>WhatsApp chat</T></span> : <span className="muted"><T>No mail yet</T></span>) : x.subject || tr('(no subject)')}</span></span>
          <span className="row-tags">
            {!!x.mails && <span className="bunch-count small muted">{tr('{n|mail}', { n: x.mails })}</span>}
            {rowTag(work.get(x.rfqId) ?? x.work)}
          </span>
        </button>
      </li>
    );
  };

  /** Round 4.3: a WhatsApp chat in the same list (decision 30). An RFQ chat carries the RFQ chip and its tag (decision 61) and opens the RFQ's pane; an ordinary chat is shown as it is (no tag, no card). */
  const chatRow = (c: ChatRow) => {
    const isSel = selKey(selected) === `wa:${c.key}`;
    const w = c.rfq ? work.get(c.rfq.id) : undefined;
    return (
      <li key={`wa:${c.key}`} className="mail-li" data-row-key={`wa:${c.key}`}>
        <button type="button" className="mail-row" data-testid="chat-row" data-kind="chat" data-rfq={c.rfq?.reference ?? undefined} data-party={c.partyId} aria-current={isSel ? 'true' : undefined}
          onClick={() => open({ kind: 'chat', row: c })}>
          <span className="dot" aria-hidden="true" />
          <span className="row-top">
            <b className="row-from" dir="auto"><span className="wa-mark" data-testid="wa-mark"><T>WhatsApp</T></span> <bdi>{c.name}</bdi>{c.customer ? <span className="muted"> · <bdi>{c.customer}</bdi></span> : null}</b>
            <time className="row-time small" dateTime={c.at}>{listWhen(c.at, lang, zone)}</time>
          </span>
          <span className="row-preview small" dir="auto">{c.preview || (c.lastKind !== 'text' ? tr('(a file or a voice note)') : '')}</span>
          {(c.rfq || c.possible || c.stopped) && (
            <span className="row-tags">
              {c.rfq && <span className="rfq-chip" data-testid="rfq-chip"><bdi dir="ltr" className="rfq-ref">{c.rfq.reference}</bdi><span aria-hidden="true"> · </span><span className="visually-hidden">, </span><TD>{RFQ_STATE_WORDS[c.rfq.status] ?? RFQ_STATE_WORDS.open!}</TD></span>}
              {c.rfq && rowTag(w)}
              {c.possible && <span className="possible-mark" data-testid="possible-mark"><T>Possible RFQ</T></span>}
              {c.stopped && <span className="small muted" data-testid="wa-stopped-mark"><T>Asked to stop</T></span>}
            </span>
          )}
        </button>
      </li>
    );
  };
  // the chats go into the Inbox folder's list by time (not into another folder, a search or a filter of mail)
  const chatsHere = !smart && !searching && filter === 'all' && (folder?.kind === 'inbox' || (!folder && !folderId)) ? chats.filter((c) => !possibleOnly || c.possible || c.rfq) : [];
  const placed = placeChats(shownRows.map((r) => ({ receivedAt: r.kind === 'mail' ? r.m.receivedAt : r.latest.receivedAt })), chatsHere, !!cursor);

  const rowButton = (r: InboxRow, i: number) => {
    const m = r.kind === 'mail' ? r.m : r.latest;
    const unread = r.kind === 'mail' ? !r.m.read : r.unread;
    const isSel = selKey(selected) === (r.kind === 'mail' ? r.m.id : `rfq:${r.rfq.id}`);
    const isChecked = checked.has(r.key);
    const manage = !!mailbox?.canManage;
    return (
      <li key={r.key} data-row-key={r.key} className="mail-li">
        <input type="checkbox" className="row-check" tabIndex={-1} checked={isChecked} aria-label={tr('Select {subject}', { subject: m.subject || tr('(no subject)') })} data-testid="row-check"
          onChange={() => { setChecked((c) => { const n = new Set(c); if (n.has(r.key)) n.delete(r.key); else n.add(r.key); return n; }); anchor.current = r.key; setRove(i); }} />
        <button
          type="button" ref={(el) => { rows.current[i] = el; }} tabIndex={i === rove ? 0 : -1}
          className="mail-row" data-unread={unread ? '' : undefined} data-testid="mail-row" data-id={m.id} data-kind={r.kind} data-checked={isChecked ? '' : undefined}
          aria-current={isSel ? 'true' : undefined} aria-keyshortcuts="Shift+F10"
          draggable={manage} onDragStart={(e) => onDragRow(e, i)}
          onFocus={() => setRove(i)}
          onContextMenu={(e) => { e.preventDefault(); openRowMenu(i, e.currentTarget, e.clientX, e.clientY); }}
          onClick={(e) => {
            // Shift+click: a range; Ctrl/Cmd+click: one row in or out. Neither opens anything.
            if (e.shiftKey) { e.preventDefault(); setChecked(new Set(rangeKeys(rowKeys, anchor.current ?? rowKeys[rove] ?? r.key, r.key))); setRove(i); return; }
            if (e.ctrlKey || e.metaKey) { e.preventDefault(); { const o = selKey(selected); setChecked(toggleKey(checked, r.key, o && rowKeys.includes(o) ? o : null)); } anchor.current = r.key; setRove(i); return; }
            if (checked.size) setChecked(new Set());
            anchor.current = r.key;
            if (r.kind === 'mail' && folder?.kind === 'drafts' && mailbox?.kind === 'personal' && mailbox.canManage) void openDraft(r.m.id); else open(r.kind === 'mail' ? { kind: 'mail', m: r.m } : { kind: 'bunch', rfqId: r.rfq.id, reference: r.rfq.reference, latest: r.latest });
          }}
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
              {rowTag(work.get(r.rfq.id))}
              {!work.has(r.rfq.id) && r.rfq.colleague && (r.rfq.colleague.waiting > 0 || r.rfq.colleague.replied > 0) && <span className="chip" data-testid="colleague-chip">{r.rfq.colleague.replied > 0 ? <T>A colleague replied: enter the answer</T> : <T>Waiting on a colleague</T>}</span>}
              {r.rfq.mails && r.rfq.mails.here > 0 && (
                <span className="bunch-count small muted" data-testid="bunch-count">{tr('{n|mail}', { n: r.rfq.mails.here })}{r.rfq.mails.other > 0 ? <> · {tr('{n} more in other mailboxes', { n: r.rfq.mails.other })}</> : null}</span>
              )}
            </span>
          )}
          {r.kind === 'mail' && r.m.dismissed && (
            <span className="row-tags"><span className="small muted" data-testid="dismissed-by"><T vars={{ name: r.m.dismissed.by }}>{'Not for us: dismissed by {name}'}</T></span></span>
          )}
          {r.kind === 'mail' && r.m.partnerReply && (
            <span className="row-tags"><span className="possible-mark quiet" data-testid="partner-reply-mark"><T>Partner replied</T></span></span>
          )}
          {r.kind === 'mail' && r.m.possible && (
            <span className="row-tags">
              <span className={`possible-mark${r.m.possible.strong ? ' strong' : r.m.possible.probablyNot ? ' quiet' : ''}`} data-testid="possible-mark" data-strong={r.m.possible.strong ? '' : undefined}><T>Possible RFQ</T></span>
            </span>
          )}
        </button>
        {manage && (
          <span className="row-hover">
            <button type="button" className="row-act" tabIndex={-1} aria-label={m.flagged ? tr('Unflag') : tr('Flag')} title={m.flagged ? tr('Unflag') : tr('Flag')} data-testid="row-flag" onClick={() => actOnRows('flagToggle', [r.key])}><Icon name="flag" size={16} /></button>
            <button type="button" className="row-act" tabIndex={-1} aria-label={tr('Delete')} title={tr('Delete')} data-testid="row-delete" onClick={() => actOnRows('delete', [r.key])}><Icon name="trash" size={16} /></button>
          </span>
        )}
        {r.kind === 'mail' && r.m.dismissed?.canUndo && mailbox?.kind === 'common' && (
          <button type="button" className="link-btn small" data-testid="undo-dismissed" onClick={() => void undoDismissed(r.m.id)}><T>Undo "Not for us"</T></button>
        )}
      </li>
    );
  };

  return (
    <div className="inbox" data-focus={hasPanel && !compose && !checked.size ? '' : undefined} data-pane={selected || compose ? 'convo' : 'list'} data-composing={compose?.kind === 'plain' ? '' : undefined} data-panel={hasPanel && !paneOnly ? '' : undefined} data-pane-only={paneOnly ? '' : undefined} data-smart={smart ?? undefined} data-testid="inbox"
      data-density={L.density} data-reading={L.reading} data-folders={L.folders || narrow ? 'shown' : 'hidden'}
      style={{ '--fold-w': `${L.folderW}px`, '--list-w': `${L.listW}px`, '--list-h': `${L.listH}px` } as React.CSSProperties}>
      <p className="visually-hidden" role="status" aria-live="polite" data-testid="unread-said">{said}</p>

      <section className="inbox-folders" aria-label={tr('Mailboxes and folders')}>
        <div className="field">
          <span><T>Mailbox</T></span>
          <bdi className="mailbox-address small" dir="ltr" data-testid="registered-mailbox">{(mailbox ?? own)?.address ?? registeredEmail}</bdi>
        </div>
        <div className="folder-scroll">
          <FolderPane folders={folders} folderId={smart ? null : folderId} folderName={folderName} favorites={favoriteList} isFavorite={(f) => favTokens.includes(favToken(f))} canManage={!!mailbox?.canManage}
            onPick={pickFolder} onToggleFavorite={(f) => { if (mailboxId) setFavs(mailboxId, toggleFavorite(favTokens, f)); }}
            onNewFolder={(parent) => { setFolderErr(null); setFolderDlg({ mode: 'new', parent }); }} onRename={(f) => { setFolderErr(null); setFolderDlg({ mode: 'rename', f }); }}
            onDelete={(f) => { setFolderErr(null); setFolderDel(f); }} onDropMail={(f, ids) => void act('move', ids, { folder: f })}
            smart={smart} smartCounts={smartCounts} onPickSmart={pickSmart} />
        </div>
        {!narrow && <PaneSplitter which="folderW" value={L.folderW} label={tr('Resize the folder pane')} testId="split-folders" {...setPane('folderW')} />}
      </section>

      <section className="inbox-list" aria-label={tr('Mail list')}>
        {selected && !compose && <button type="button" className="button small focus-back" onClick={back} data-testid="leave-focused-mail"><Icon name="arrowLeft" size={16} /><T>Back to the list</T></button>}
        <div className="inbox-list-controls">
          {banner && own?.needsConsent && (
            <div className="note-box" role="status" data-testid="manage-notice"><Icon name="info" /><span><T>Until you allow MARSA to manage this mailbox, it does not mark mail as read, and you cannot write ordinary mail from here. Sending the mail of an RFQ does not need it.</T>{' '}
              <button type="button" className="link-btn" onClick={() => { manageSeen(); setConsentOpen(true); }} data-testid="manage-notice-allow"><T>Allow it</T></button></span>
              <button type="button" className="button small" onClick={() => { manageSeen(); setBanner(false); }} data-testid="manage-notice-dismiss"><T>Dismiss</T></button></div>
          )}
          <div className="row-wrap list-head">
            <button type="button" className="button small folders-toggle" aria-pressed={L.folders} aria-label={L.folders ? tr('Hide the folder pane') : tr('Show the folder pane')} title={L.folders ? tr('Hide the folder pane') : tr('Show the folder pane')}
              onClick={() => setLayout({ folders: !L.folders })} data-testid="folders-toggle"><Icon name="menu" size={16} /></button>
            <button type="button" className="button primary small" disabled={starting} onClick={() => void startNew()} data-testid="new-mail" aria-keyshortcuts="N" aria-describedby={own && !own.canManage ? 'new-mail-why' : undefined}><Icon name="edit" size={16} /><T>New mail</T></button>
            <MenuButton label={tr('View')} testId="view-menu" menuTestId="view-menu-list" className="button small view-btn" entries={viewEntries}><Icon name="eye" size={16} /><T>View</T></MenuButton>
            {own && !own.canManage && <span id="new-mail-why" className="small muted" data-testid="new-mail-why"><T>Allow MARSA to manage this mailbox to write mail from here.</T></span>}
          </div>
          {listNote && <p className="small danger-text" role="alert" data-testid="compose-list-error" data-code={listNote.code ?? ''}>{listNote.text}{listNote.code === 'need_own_mailbox' && <> <Link href="/mailboxes"><T>Open Mailboxes</T></Link></>}</p>}
          {mailbox && !mailbox.canManage && (
            <p className="note-box" data-testid="read-only-note"><Icon name="lock" /><span><T>This mailbox is connected read-only.</T> <T>You can read your mail here; marking, flagging and archiving are switched off.</T>
              {mailbox.needsConsent && <> <button type="button" className="link-btn" onClick={() => setConsentOpen(true)} data-testid="allow-manage-open"><T>Allow MARSA to manage this mailbox</T></button></>}</span></p>
          )}
          <SearchBox key={mailboxId ?? ''} applied={q} appliedFilters={search} onSearch={(nq, nf) => { setQ(nq); setSearch(nf); pickSmart(null); }} onLeave={leaveSearch} />
          <div className="list-refine">
            {needsMeN !== undefined && (
              <button type="button" className={`filter-chip needs-me-chip${needsMeN > 0 ? ' has' : ''}`} aria-pressed={smart === 'needs_me'} onClick={() => pickSmart(smart === 'needs_me' ? null : 'needs_me')} data-testid="needs-me-chip">
                <Icon name="alert" size={14} />{tr('Needs me ({n})', { n: needsMeN })}
              </button>
            )}

            {!smart && shownRows.length > 0 && (
              <label className="select-all" title={tr('Select all the mail shown')}>
                <input type="checkbox" checked={allChecked} ref={(el) => { if (el) el.indeterminate = someChecked && !allChecked; }} aria-label={tr('Select all the mail shown')} data-testid="select-all"
                  onChange={() => { setChecked(allChecked ? new Set() : new Set(rowKeys)); }} />
              </label>
            )}
            <MenuButton label={tr('Filter')} testId="list-filter" menuTestId="list-filter-menu" className={`filter-chip${(!smart && filter !== 'all') || smart === 'needs_me' ? ' on' : ''}`} entries={filterEntries}>
              <Icon name="filter" size={14} /><span className="visually-hidden"><T>Filter</T>: </span><TD>{smart ? SMART_WORDS[smart] : FILTER_WORDS[filter]}</TD>
            </MenuButton>
            {!smart && <><MenuButton label={tr('Sort')} testId="list-sort" menuTestId="list-sort-menu" className="filter-chip" entries={sortEntries}>
              <Icon name="sort" size={14} /><span className="visually-hidden"><T>Sort</T>: </span><TD>{SORT_WORDS[sort]}</TD>
            </MenuButton>
            <button type="button" className="filter-chip" aria-pressed={possibleOnly} onClick={() => setPossibleOnly((v) => !v)} data-testid="filter-possible"><Icon name="filter" size={14} /><T>RFQ mail</T></button></>}
            <button type="button" className="button small refresh" onClick={() => { if (smart) void loadSmart(smart, false); else void loadList(false); refreshTags(); void loadChats(); if (mailboxId) void loadFolders(mailboxId, false); }} data-testid="refresh"><T>Refresh</T></button>
          </div>
          {!smart && checked.size > 0 && (
            <div className="bulk-bar" role="toolbar" aria-label={tr('Actions for the selected mail')} data-testid="bulk-bar">
              <span className="bulk-count" data-testid="bulk-count">{tr('{n} selected', { n: checked.size })}</span>
              {mailbox?.canManage && ([
                ['read', tr('Mark as read'), 'mail'], ['unread', tr('Mark unread'), 'mail'], ['flag', tr('Flag'), 'flag'], ['unflag', tr('Unflag'), 'flag'],
                ['archive', tr('Archive'), 'archive'], ['delete', tr('Delete'), 'trash'], ['move', tr('Move to…'), 'folder'],
              ] as const).map(([a, label, icon]) => (
                <button key={a} type="button" className="button small" disabled={busy} onClick={() => actOnRows(a, rowKeys.filter((k) => checked.has(k)))} data-testid={`bulk-${a}`}><Icon name={icon} size={16} />{label}</button>
              ))}
              <button type="button" className="button small" onClick={() => setChecked(new Set())} data-testid="bulk-clear"><Icon name="x" size={16} /><T>Clear the selection</T></button>
            </div>
          )}

        </div>
        <div id="mail-panel" className="mail-panel" ref={listBox} data-testid="mail-panel" onScroll={(event) => {
          flushIfTop();
          const list = event.currentTarget;
          if (!smart && items && cursor && !more && !err && list.scrollHeight - list.scrollTop - list.clientHeight < 160) void loadList(true);
        }}>
          {smart && (
            <div data-testid="smart-view" data-smart={smart}>
              <h2 className="visually-hidden">{trd(SMART_WORDS[smart])}</h2>
              {smartErr && <div className="note-box error" role="alert" data-testid="smart-error"><Icon name="alert" /><span>{smartErr}</span><button type="button" className="button small" onClick={() => void loadSmart(smart, false)}><T>Try again</T></button></div>}
              {smartRows === null && !smartErr && <p className="muted pad" role="status" aria-busy="true"><T>Loading…</T></p>}
              {smartRows && smartRows.length === 0 && !smartErr && <EmptyState title={smart === 'needs_me' ? <T>Nothing needs you now.</T> : <T>No RFQs here.</T>} icon={smart === 'needs_me' ? 'check' : 'inbox'} />}
              {smartRows && smartRows.length > 0 && (
                <ul className="mail-list smart-list" aria-label={trd(SMART_WORDS[smart])} data-testid="smart-list" onKeyDown={smartKeys}>
                  {smartRows.map((x, i) => smartRow(x, i))}
                </ul>
              )}
              {smartCursor && smartRows && smartRows.length > 0 && (
                <div className="more"><button type="button" className="button" disabled={smartMore} onClick={() => void loadSmart(smart, true)} data-testid="smart-more"><T>Show more</T></button></div>
              )}
            </div>
          )}

          {!smart && (
            <>
              {pending.length > 0 && (
                <div className="new-pill-row">
                  <button type="button" className="new-pill" onClick={showNew} data-testid="new-pill"><Icon name="mail" size={14} />{pending.length === 1 ? tr('1 new mail') : tr('{n} new mails', { n: pending.length })}</button>
                </div>
              )}
              {searching && items && <p className="list-note" role="status" data-testid="search-scope" data-scope={scope ?? search.scope}>{(scope ?? search.scope) === 'all' ? tr('Search results from all folders') : tr('Search results from {folder}', { folder: folder ? folderName(folder) : '' })}</p>}
              {sortedBy === 'page' && items && items.length > 0 && <p className="list-note" data-testid="sorted-page-note"><T>Sorted within the mail loaded so far</T></p>}
              {items === null && !err && <p className="muted pad" role="status" aria-busy="true"><T>Loading your mail…</T></p>}
              {err && (
                <div className="note-box error" role="alert" data-testid="list-error"><Icon name="alert" /><span>{err.text}</span>
                  {err.reconnect ? <Link className="button small" href="/mailboxes"><T>Open Mailboxes</T></Link> : <button type="button" className="button small" onClick={() => { setErr(null); if (mailboxId && !folderId) void loadFolders(mailboxId, true); else void loadList(false); }}><T>Try again</T></button>}
                </div>
              )}
              {items && shownRows.length === 0 && placed.after.length === 0 && !err && (
                <EmptyState title={searching ? <T>No mail matches your search.</T> : possibleOnly ? <T>No RFQ mail in the messages shown.</T> : filter !== 'all' ? <T>No mail matches this filter.</T> : <T>Nothing here.</T>} icon={searching ? 'search' : 'inbox'} />
              )}
              {items && (shownRows.length > 0 || placed.after.length > 0) && (
                <ul className="mail-list" aria-label={newestFirst(sort, dir) ? tr('Messages, newest first') : tr('Messages')} data-testid="mail-list" data-selecting={checked.size ? '' : undefined} aria-multiselectable={undefined}>
                  {shownRows.map((r, i) => [...(placed.before.get(i) ?? []).map(chatRow), rowButton(r, i)])}
                  {placed.after.map(chatRow)}
                </ul>
              )}
              {cursor && items && items.length > 0 && (
                <div className="more"><button type="button" className="button" disabled={more} onClick={() => void loadList(true)} data-testid="older"><T>Show older mail</T></button></div>
              )}
            </>
          )}
        </div>
        {!narrow && <PaneSplitter which={L.reading === 'bottom' ? 'listH' : 'listW'} value={L.reading === 'bottom' ? L.listH : L.listW} label={tr('Resize the mail list')} testId="split-list" {...setPane(L.reading === 'bottom' ? 'listH' : 'listW')} />}
      </section>

      <div className="inbox-convo">
        {compose?.kind === 'plain' && own
          ? <ComposeEditor key={compose.draft.id} initial={compose.draft} title={compose.title} commonAddress={mailboxes?.find((m) => m.kind === 'common')?.address ?? null} fromCommon={compose.fromCommon}
              footerOffer={compose.hints.footerOffer} logoDataUrl={logo.current ?? null} narrow={narrow} onClose={composed} onFooterOfferSeen={footerOfferSeen} />
          : paneOnly
          ? <><button type="button" className="button small only-narrow" onClick={back} data-testid="back-to-list"><Icon name="arrowLeft" size={16} /><T>Back to the list</T></button>{pane}</>
          : selected?.kind === 'chat'
          ? <WhatsAppChat key={selected.row.key} row={selected.row} onBack={back} onChanged={() => { void loadChats(); refreshTags(); }} onOpenRfq={(id) => { open({ kind: 'bunch', rfqId: id, reference: refOf(id), latest: null, paneOnly: true }); }} />
          : mailbox && (selected || previewMail)
          ? <Conversation inJunk={folder?.kind === 'junk'} onTrustedMove={() => { setSelected(null); flash(tr('Moved to your Inbox.')); void loadList(false); void loadFolders(mailbox.id, false); }} key={`${mailbox.id}:${selected ? selKey(selected) : `preview:${previewMail?.id}`}`} mailbox={mailbox} item={readingMail} preview={!!previewMail} bunch={selected?.kind === 'bunch' ? { rfqId: selected.rfqId, reference: selected.reference } : undefined}
              own={own} onCompose={startReply} onAllow={() => setConsentOpen(true)} composeNote={composeNote} composeBusy={starting}
              onBack={back} onBodyShown={onBodyShown} busy={busy} note={note} onChange={(op) => { if (readingMail) void change(readingMail.id, op, true); }} />
          : <div className="convo-empty" data-testid="convo-empty"><Icon name="mail" size={28} /><p><T>Select a mail to read it.</T></p>{folder && folder.unread > 0 && <p className="small muted">{folderName(folder)}: <T vars={{ n: folder.unread }}>{'{n} unread'}</T></p>}</div>}
      </div>

      {/* the right-hand panel: only for RFQ mail and a Possible RFQ. Ordinary mail has none, so there is no empty column. */}
      {!paneOnly && pane}

      {compose?.kind === 'rfq' && <RfqMailEditor key={compose.messageId} rfqId={compose.rfqId} messageId={compose.messageId} reference={compose.reference} from={own?.address ?? null} onClose={(how) => composed(how === 'sent' ? 'rfq_sent' : 'rfq_kept')} />}
      {asking && <AskOnce choices={asking.choices} onDone={() => { const go = asking.go; setAsking(null); go(); }} />}
      {consentOpen && (own || mailbox) && (
        <Dialog labelledBy="consent-h" testId="consent-dialog" onEscape={() => setConsentOpen(false)}>
          <div className="compose-bar"><h2 id="consent-h" style={{ margin: 0 }}><T>Manage this mailbox</T></h2><button type="button" className="button small compose-close" onClick={() => setConsentOpen(false)} data-testid="consent-close"><Icon name="x" size={16} /><T>Close</T></button></div>
          <p className="small muted" style={{ margin: 0 }}><bdi dir="ltr">{(own ?? mailbox)!.address}</bdi></p>
          <ConsentPanel box={{ id: (own ?? mailbox)!.id, provider: (own ?? mailbox)!.provider, address: (own ?? mailbox)!.address, tier: (own ?? mailbox)!.tier }} onChanged={() => { setConsentOpen(false); setBanner(false); void loadMailboxes(true); }} />
        </Dialog>
      )}

      {rowMenu && <Menu label={tr('Mail menu')} entries={rowMenuEntries(rowMenu.keys)} at={{ x: rowMenu.x, y: rowMenu.y }} testId="row-menu" onClose={(refocus) => { const b = rowMenu.back; setRowMenu(null); if (refocus && b && document.contains(b)) b.focus(); }} />}
      {moving && <MoveToDialog folders={folders} currentId={folderId} folderName={folderName} count={moving.length} onClose={() => setMoving(null)} onMove={(f) => { const ids = moving; setMoving(null); void act('move', ids, { folder: f }); }} />}
      {folderDlg && (
        <FolderNameDialog title={folderDlg.mode === 'rename' ? tr('Rename the folder') : folderDlg.parent ? tr('New folder in {folder}', { folder: folderName(folderDlg.parent) }) : tr('New folder')}
          initial={folderDlg.mode === 'rename' ? folderDlg.f.name : ''} busy={folderBusy} error={folderErr} onSave={(n) => void saveFolder(n)} onClose={() => setFolderDlg(null)} />
      )}
      {folderDel && <FolderDeleteDialog name={folderName(folderDel)} busy={folderBusy} error={folderErr} onDelete={() => void deleteFolder()} onClose={() => setFolderDel(null)} />}
      {keysOpen && <ShortcutsDialog on={L.shortcuts} onClose={() => setKeysOpen(false)} />}

      {undo && (
        <div className="undo-toast" role="status" data-testid="undo-toast">
          <span>{undo.text}</span>
          {undo.undo && <button type="button" className="button" onClick={() => { const u = undo.undo!; if (toastTimer.current) clearTimeout(toastTimer.current); void u(); }} data-testid={undo.testId ?? 'undo-not-for-us'}><T>Undo</T></button>}
        </div>
      )}
    </div>
  );
}
