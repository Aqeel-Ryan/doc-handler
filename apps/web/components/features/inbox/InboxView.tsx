'use client';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { apiFetch, errorText, json } from '@/lib/client';
import { FOLDER_WORDS, listWhen, mergePage, senderName, shouldMarkRead, type InboxChange, type InboxFolder, type InboxMailbox, type InboxMessage, type InboxMessageSummary, type InboxPage } from '@/lib/inbox';
import { EmptyState, Icon } from '@/components/ui';
import { T, useLang, useTr, useTrD, useZone } from '@/components/T';
import { Conversation } from './Conversation';

/**
 * The inbox: a person's own mailbox and the common mailbox, live from the provider (decisions 13, 30, 31, 35). Three areas: folders, the list, the conversation. A right-hand panel
 * ("What Aqeel found") comes in a later step: the grid has its place (.inbox[data-panel]) and it is absent, not blank, until then.
 *
 * The mail lives ONLY in this component's memory: no localStorage, IndexedDB, service worker, cookie or URL holds a subject, a sender or a body, and nothing is logged. A reload starts empty.
 *
 * THE READ-STATE RULE (decision 31): this screen never marks a mail read by showing it. The one call that does is `change(id, 'read')`, made from onBodyShown, once per mail per visit, after the
 * person chose the mail (a click or Enter) and its body was drawn (see shouldMarkRead in lib/inbox.ts). Loading the page, a refresh, a search, a folder or mailbox switch, scrolling, hovering and
 * keyboard focus (arrow keys, j and k only MOVE focus) mark nothing.
 */
export function InboxView() {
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
  const [selected, setSelected] = useState<InboxMessageSummary | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [said, setSaid] = useState('');
  const marked = useRef<Set<string>>(new Set());   // "mailbox:message" already marked read in this visit
  const listSeq = useRef(0);
  const rows = useRef<Array<HTMLButtonElement | null>>([]);
  const [rove, setRove] = useState(0);

  const mailbox = mailboxes?.find((m) => m.id === mailboxId) ?? null;
  const folder = folders.find((f) => f.id === folderId) ?? null;
  const folderName = (f: InboxFolder) => (FOLDER_WORDS[f.kind] ? trd(FOLDER_WORDS[f.kind]!) : f.name);
  const down = tr('The service is not answering. Try again in a moment.');

  // 1. the mailboxes (a plain GET)
  useEffect(() => {
    void (async () => {
      const r = await apiFetch('/inbox/mailboxes').catch(() => null);
      if (!r || !r.ok) { setMailboxes([]); return setErr({ text: r ? await errorText(r) : down, reconnect: false }); }
      const list = ((await r.json()) as { items: InboxMailbox[] }).items;
      setMailboxes(list);
      setMailboxId((list.find((m) => m.kind === 'personal') ?? list[0])?.id ?? null);
    })();
  }, []);

  // 2. the folders of that mailbox, with the mailbox's own unread counts (a plain GET)
  const loadFolders = useCallback(async (mb: string, pick: boolean) => {
    const r = await apiFetch(`/inbox/${mb}/folders`).catch(() => null);
    if (!r || !r.ok) { if (pick) setErr({ text: r ? await errorText(r) : down, reconnect: r?.status === 409 }); return null; }
    const list = ((await r.json()) as { folders: InboxFolder[] }).folders;
    setFolders(list);
    if (pick) setFolderId((list.find((f) => f.kind === 'inbox') ?? list[0])?.id ?? null);
    return list;
  }, [down]);
  useEffect(() => {
    setFolders([]); setFolderId(null); setItems(null); setSelected(null); setErr(null); setNote(null); setInput(''); setQ('');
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
    if (!more_) setRove(0);
  }, [mailboxId, folderId, q, cursor, down]);
  useEffect(() => { setCursor(null); setSelected(null); void loadList(false); }, [mailboxId, folderId, q]);

  // the unread count of the folder in view, spoken when it changes
  const unreadHere = folder?.unread ?? null;
  const prevUnread = useRef<number | null>(null);
  useEffect(() => {
    if (unreadHere === null) return;
    if (prevUnread.current !== unreadHere) setSaid(tr('{n} unread in {folder}', { n: unreadHere, folder: folder ? folderName(folder) : '' }));
    prevUnread.current = unreadHere;
  }, [unreadHere, folderId, lang]);

  const patch = (id: string, p: Partial<InboxMessageSummary>) => {
    setItems((cur) => cur && cur.map((m) => (m.id === id ? { ...m, ...p } : m)));
    setSelected((s) => (s && s.id === id ? { ...s, ...p } : s));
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
  const onBodyShown = (m: InboxMessage, openedByPerson: boolean) => {
    if (!mailbox) return;
    const key = `${mailbox.id}:${m.id}`;
    if (!shouldMarkRead({ openedByPerson, bodyShown: true, unread: !m.read, alreadyMarked: marked.current.has(key), canManage: mailbox.canManage })) return;
    marked.current.add(key);
    void change(m.id, 'read');
  };

  const open = (m: InboxMessageSummary) => {
    setNote(null); setSelected(m);
    if (typeof window !== 'undefined' && window.matchMedia('(max-width: 760px)').matches) setTimeout(() => document.getElementById('convo-pane')?.focus(), 0);
  };
  const back = () => { setSelected(null); setTimeout(() => rows.current[rove]?.focus(), 0); };

  // arrow keys and j / k move the focus along the rows; they never open or mark anything (Enter or a click opens)
  function onKey(e: React.KeyboardEvent, i: number) {
    const next = e.key === 'ArrowDown' || e.key === 'j' ? i + 1 : e.key === 'ArrowUp' || e.key === 'k' ? i - 1 : null;
    if (next === null || !items || next < 0 || next >= items.length || e.ctrlKey || e.metaKey || e.altKey) return;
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

  return (
    <div className="inbox" data-pane={selected ? 'convo' : 'list'} data-testid="inbox">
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
                <button type="button" className="folder-btn" aria-current={f.id === folderId ? 'true' : undefined} onClick={() => { if (f.id !== folderId) setFolderId(f.id); }} data-testid={`folder-${f.kind}`}>
                  <span>{folderName(f)}</span>
                  {f.unread > 0 && <span className="badge quiet" data-testid={`unread-${f.kind}`} aria-label={tr('{n} unread', { n: f.unread })}>{f.unread}</span>}
                </button>
              </li>
            ))}
          </ul>
        </nav>
      </section>

      <section className="inbox-list" aria-label={tr('Mail list')}>
        {mailbox && !mailbox.canManage && <p className="note-box" data-testid="read-only-note"><Icon name="lock" /><span><T>This mailbox is connected read-only.</T> <T>You can read your mail here; marking, flagging and archiving are switched off.</T></span></p>}
        <form className="mail-search" role="search" onSubmit={(e) => { e.preventDefault(); setQ(input.trim()); }}>
          <div className="search">
            <Icon name="search" />
            <input type="search" value={input} onChange={(e) => setInput(e.target.value)} placeholder={tr('Search this mailbox')} aria-label={tr('Search this mailbox')} maxLength={100} data-testid="mail-search" />
          </div>
          {q && <button type="button" className="button small" onClick={() => { setInput(''); setQ(''); }}><T>Clear search</T></button>}
        </form>
        {/* "To do" (only RFQ work waiting on this person) comes with the RFQ bunching in a later step; the tab is not faked. */}
        <div role="tablist" aria-label={tr('Which mail')} className="mail-tabs">
          <button type="button" role="tab" aria-selected="true" className="seg-btn" id="tab-all" aria-controls="mail-panel" data-testid="tab-all"><T>All</T></button>
          <button type="button" className="button small refresh" onClick={() => { void loadList(false); if (mailboxId) void loadFolders(mailboxId, false); }} data-testid="refresh"><T>Refresh</T></button>
        </div>
        <div id="mail-panel" role="tabpanel" aria-labelledby="tab-all" className="mail-panel">
          {items === null && !err && <p className="muted pad" role="status" aria-busy="true"><T>Loading your mail…</T></p>}
          {err && (
            <div className="note-box error" role="alert" data-testid="list-error"><Icon name="alert" /><span>{err.text}</span>
              {err.reconnect ? <Link className="button small" href="/mailboxes"><T>Open Mailboxes</T></Link> : <button type="button" className="button small" onClick={() => { setErr(null); if (mailboxId && !folderId) void loadFolders(mailboxId, true); else void loadList(false); }}><T>Try again</T></button>}
            </div>
          )}
          {items && items.length === 0 && !err && (
            <EmptyState title={q ? <T>No mail matches your search.</T> : <T>Nothing here.</T>} icon={q ? 'search' : 'inbox'} />
          )}
          {items && items.length > 0 && (
            <ul className="mail-list" aria-label={tr('Messages, newest first')} data-testid="mail-list">
              {items.map((m, i) => (
                <li key={m.id}>
                  <button
                    type="button" ref={(el) => { rows.current[i] = el; }} tabIndex={i === rove ? 0 : -1}
                    className="mail-row" data-unread={m.read ? undefined : ''} data-testid="mail-row" data-id={m.id}
                    aria-current={selected?.id === m.id ? 'true' : undefined}
                    onFocus={() => setRove(i)} onKeyDown={(e) => onKey(e, i)} onClick={() => open(m)}
                  >
                    <span className="dot" aria-hidden="true" />
                    <span className="row-top">
                      <b className="row-from" dir="auto" title={m.from?.address ?? ''}>{senderName(m.from)}</b>
                      <time className="row-time small" dateTime={m.receivedAt ?? undefined}>{listWhen(m.receivedAt, lang, zone)}</time>
                    </span>
                    <span className="row-subject" dir="auto">
                      {!m.read && <span className="visually-hidden"><T>Unread.</T> </span>}
                      <span className="subj">{m.subject || tr('(no subject)')}</span>
                      {m.flagged && <span className="mark flag" title={tr('Flagged')}><Icon name="flag" size={14} label={tr('Flagged')} /></span>}
                      {m.hasAttachments && <span className="mark" title={tr('Has attachments')}><Icon name="paperclip" size={14} label={tr('Has attachments')} /></span>}
                    </span>
                    <span className="row-preview small" dir="auto">{m.preview}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {cursor && items && items.length > 0 && (
            <div className="more"><button type="button" className="button" disabled={more} onClick={() => void loadList(true)} data-testid="older"><T>Show older mail</T></button></div>
          )}
        </div>
      </section>

      <div className="inbox-convo">
        {mailbox && selected
          ? <Conversation key={`${mailbox.id}:${selected.id}`} mailbox={mailbox} item={selected} onBack={back} onBodyShown={onBodyShown} busy={busy} note={note} onChange={(op) => void change(selected.id, op, true)} />
          : <div className="convo-empty" data-testid="convo-empty"><Icon name="mail" size={28} /><p><T>Select a mail to read it.</T></p>{folder && folder.unread > 0 && <p className="small muted">{folderName(folder)}: <T vars={{ n: folder.unread }}>{'{n} unread'}</T></p>}</div>}
      </div>
      {/* the place of the right-hand panel ("What Aqeel found", RFQ mail only): nothing is rendered until that step, so there is no empty column */}
    </div>
  );
}
