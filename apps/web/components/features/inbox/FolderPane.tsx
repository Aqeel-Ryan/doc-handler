'use client';
import { useState } from 'react';
import { folderTree, ownFolder, SMART_FOLDERS, SMART_WORDS, type InboxFolder, type SmartFolder } from '@/lib/inbox';
import { Icon } from '@/components/ui';
import { T, TD, useTr } from '@/components/T';
import { Menu, type MenuEntry } from './Menu';

/** The drag of mail rows onto a folder carries only the mail ids (never a subject or an address), under this type. */
export const MAIL_DRAG_TYPE = 'application/x-marsa-mail-ids';

/**
 * The folder pane (decision 59): Favorites at the top (Inbox, Sent, Deleted by default; added and removed from a folder's menu), then every folder, subfolders nested under their parent (Left / Right
 * fold and unfold them, Up / Down move between folders), "New folder" at the bottom. A folder's menu (right-click, its "…" button, Shift+F10): New subfolder, Rename and Delete (the person's own folders
 * only: default folders cannot be renamed or deleted), Add to / Remove from Favorites. Mail rows dragged onto a folder are moved there. Choosing a folder only shows its list: nothing is marked read.
 *
 * Round 3.2 (decision 63): "Smart folders" at the very top, above Favorites: Needs me (with its count), Waiting on partners, and Waiting on customer. They hold RFQs, not mail
 * (GET /inbox/rfqs), grouped by the work's tag; choosing one shows its RFQ rows in the list. Nothing can be dropped on them, and they mark nothing read.
 */
export function FolderPane({ folders, folderId, folderName, favorites, isFavorite, canManage, onPick, onToggleFavorite, onNewFolder, onRename, onDelete, onDropMail, smart, smartCounts, onPickSmart }: {
  folders: InboxFolder[]; folderId: string | null; folderName: (f: InboxFolder) => string; favorites: InboxFolder[]; isFavorite: (f: InboxFolder) => boolean; canManage: boolean;
  onPick: (id: string) => void; onToggleFavorite: (f: InboxFolder) => void; onNewFolder: (parent: InboxFolder | null) => void; onRename: (f: InboxFolder) => void; onDelete: (f: InboxFolder) => void;
  onDropMail: (folder: InboxFolder, ids: string[]) => void;
  /** The smart folder in view (null: a mail folder is), the counts known so far, and choosing one. */
  smart: SmartFolder | null; smartCounts: Partial<Record<SmartFolder, number>>; onPickSmart: (f: SmartFolder) => void;
}) {
  const tr = useTr();
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [menu, setMenu] = useState<{ f: InboxFolder; x: number; y: number; back: HTMLElement | null } | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const collapsed = new Set(folders.filter((folder) => !expanded.has(folder.id)).map((folder) => folder.id));
  const tree = folderTree(folders, collapsed);
  const fold = (id: string, open: boolean) => setExpanded((current) => { const next = new Set(current); if (open) next.add(id); else next.delete(id); return next; });

  const openMenu = (f: InboxFolder, el: HTMLElement, x?: number, y?: number) => {
    const r = el.getBoundingClientRect();
    setMenu({ f, x: x ?? r.left + 12, y: y ?? r.bottom, back: el });
  };
  const entries = (f: InboxFolder): MenuEntry[] => {
    const own = ownFolder(f);
    const out: MenuEntry[] = [];
    if (canManage) out.push({ id: 'sub', label: tr('New subfolder'), testId: 'fm-new-sub', icon: 'plus', onSelect: () => onNewFolder(f) });
    if (canManage && own) out.push({ id: 'ren', label: tr('Rename'), testId: 'fm-rename', icon: 'edit', onSelect: () => onRename(f) }, { id: 'del', label: tr('Delete'), testId: 'fm-delete', icon: 'trash', onSelect: () => onDelete(f) });
    out.push({ id: 'fav', label: isFavorite(f) ? tr('Remove from Favorites') : tr('Add to Favorites'), testId: 'fm-favorite', icon: 'sparkles', onSelect: () => onToggleFavorite(f), sep: out.length > 0 });
    return out;
  };

  /** Up / Down move between the folder buttons of the pane; Left / Right fold and unfold (mirrored in a right-to-left screen); Shift+F10 or the menu key opens the folder's menu. */
  /** Up / Down: the next or the previous folder button of the pane (smart folders, Favorites and folders alike). */
  function upDown(e: React.KeyboardEvent<HTMLButtonElement>): boolean {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return false;
    const all = Array.from(e.currentTarget.closest('.inbox-folders')?.querySelectorAll<HTMLButtonElement>('.folder-btn') ?? []).filter((button) => button.getClientRects().length > 0);
    const i = all.indexOf(e.currentTarget);
    e.preventDefault(); e.stopPropagation(); all[Math.max(0, Math.min(all.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))]?.focus();
    return true;
  }
  function onKey(e: React.KeyboardEvent<HTMLButtonElement>, f: InboxFolder, hasKids: boolean) {
    const rtl = getComputedStyle(e.currentTarget).direction === 'rtl';
    const k = rtl ? (e.key === 'ArrowLeft' ? 'ArrowRight' : e.key === 'ArrowRight' ? 'ArrowLeft' : e.key) : e.key;
    if (upDown(e)) return;
    else if (k === 'ArrowRight' && hasKids) { e.preventDefault(); e.stopPropagation(); fold(f.id, true); }
    else if (k === 'ArrowLeft' && hasKids) { e.preventDefault(); e.stopPropagation(); fold(f.id, false); }
    else if (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) { e.preventDefault(); e.stopPropagation(); openMenu(f, e.currentTarget); }
  }
  const dropProps = (f: InboxFolder) => ({
    onDragOver: (e: React.DragEvent) => { if (canManage && e.dataTransfer.types.includes(MAIL_DRAG_TYPE) && f.id !== folderId) { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; setOver(f.id); } },
    onDragLeave: () => setOver((o) => (o === f.id ? null : o)),
    onDrop: (e: React.DragEvent) => {
      setOver(null);
      if (!e.dataTransfer.types.includes(MAIL_DRAG_TYPE)) return;
      e.preventDefault();
      let ids: unknown = [];
      try { ids = JSON.parse(e.dataTransfer.getData(MAIL_DRAG_TYPE)); } catch { return; }
      if (Array.isArray(ids) && ids.length && ids.every((x) => typeof x === 'string')) onDropMail(f, ids as string[]);
    },
  });
  const button = (f: InboxFolder, testId: string, hasKids: boolean, depth: number) => (
    <button type="button" className="folder-btn" aria-current={f.id === folderId ? 'true' : undefined} data-testid={testId} data-folder-id={f.id} data-drop={over === f.id ? '' : undefined}
      aria-expanded={hasKids ? !collapsed.has(f.id) : undefined} style={depth ? { paddingInlineStart: 12 + depth * 16 } : undefined}
      onClick={() => onPick(f.id)} onKeyDown={(e) => onKey(e, f, hasKids)} onContextMenu={(e) => { e.preventDefault(); openMenu(f, e.currentTarget, e.clientX, e.clientY); }} {...dropProps(f)}>
      <span className="folder-name">
        {hasKids && <span className={`fold-mark${collapsed.has(f.id) ? '' : ' open'}`} aria-hidden="true" onClick={(e) => { e.stopPropagation(); fold(f.id, collapsed.has(f.id)); }}><Icon name="chevronDown" size={14} /></span>}
        <span>{folderName(f)}</span>
      </span>
      {f.unread > 0 && <span className="badge quiet" data-testid={testId.startsWith('fav-') ? undefined : `unread-${f.kind}`} aria-label={tr('{n} unread', { n: f.unread })}>{f.unread}</span>}
    </button>
  );
  const more = (f: InboxFolder) => (
    <button type="button" className="folder-more" aria-label={tr('More for {folder}', { folder: folderName(f) })} aria-haspopup="menu" data-testid="folder-more" data-folder-id={f.id}
      onClick={(e) => openMenu(f, e.currentTarget)}><Icon name="more" size={16} /></button>
  );

  return (
    <>
      <nav aria-label={tr('Smart folders')} className="folder-favs smart-folders" data-testid="smart-folders">
        <p className="folder-head small"><T>Smart folders</T></p>
        <ul className="folder-list">
          {SMART_FOLDERS.map((sf) => {
            const n = smartCounts[sf];
            return (
              <li key={sf} className="folder-li">
                <button type="button" className="folder-btn smart-btn" aria-current={smart === sf ? 'true' : undefined} data-testid={`smart-${sf}`} data-smart={sf} onClick={() => onPickSmart(sf)} onKeyDown={(e) => { upDown(e); }}>
                  <span className="folder-name">{sf === 'needs_me' && <Icon name="alert" size={14} />}<span><TD>{SMART_WORDS[sf]}</TD></span></span>
                  {n !== undefined && (n > 0 || sf === 'needs_me') && <span className={sf === 'needs_me' && n > 0 ? 'badge' : 'badge quiet'} data-testid={`smart-count-${sf}`} aria-label={tr('{n|rfq}', { n })}>{n}</span>}
                </button>
              </li>
            );
          })}
        </ul>
      </nav>
      {favorites.length > 0 && (
        <nav aria-label={tr('Favorites')} className="folder-favs" data-testid="favorites">
          <p className="folder-head small"><T>Favorites</T></p>
          <ul className="folder-list">
            {favorites.map((f) => <li key={`fav:${f.id}`} className="folder-li">{button(f, `fav-${f.kind}`, false, 0)}{more(f)}</li>)}
          </ul>
        </nav>
      )}
      <details className="all-folders" data-testid="all-folders">
        <summary className="folder-head small folder-head-all"><T>Folders</T></summary>
        <ul className="folder-list" data-testid="folders">
          {tree.map(({ f, depth, hasKids }) => <li key={f.id} className="folder-li" data-folder-id={f.id}>{button(f, `folder-${f.kind}`, hasKids, depth)}{more(f)}</li>)}
        </ul>
        {canManage && <button type="button" className="button small folder-new" onClick={() => onNewFolder(null)} data-testid="folder-new"><Icon name="plus" size={16} /><T>New folder</T></button>}
      </details>
      {menu && <Menu label={tr('Folder menu')} entries={entries(menu.f)} at={{ x: menu.x, y: menu.y }} testId="folder-menu" onClose={(refocus) => { const b = menu.back; setMenu(null); if (refocus) b?.focus(); }} />}
    </>
  );
}
