'use client';
import { useState } from 'react';
import { BROWSER_KEEPS, SHORTCUT_LIST, folderNameOk, folderTree, type InboxFolder } from '@/lib/inbox';
import { Icon } from '@/components/ui';
import { Dialog } from '@/components/ui/Dialog';
import { T, TD, useTr } from '@/components/T';

const Close = ({ onClose, testId }: { onClose: () => void; testId: string }) => (
  <button type="button" className="button small compose-close" onClick={onClose} data-testid={testId}><Icon name="x" size={16} /><T>Close</T></button>
);

/** New folder, new subfolder or rename: one name. The server says no to a name the provider refuses; the reason is shown here. */
export function FolderNameDialog({ title, initial, busy, error, onSave, onClose }: { title: string; initial: string; busy: boolean; error: string | null; onSave: (name: string) => void; onClose: () => void }) {
  const tr = useTr();
  const [name, setName] = useState(initial);
  const ok = folderNameOk(name) && name.trim() !== initial.trim();
  return (
    <Dialog labelledBy="folder-name-h" testId="folder-name-dialog" onEscape={onClose}>
      <div className="compose-bar"><h2 id="folder-name-h" style={{ margin: 0 }}>{title}</h2><Close onClose={onClose} testId="folder-name-close" /></div>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); if (ok && !busy) onSave(name.trim()); }}>
        <label className="field"><span><T>Folder name</T></span>
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={120} dir="auto" data-testid="folder-name-input" aria-invalid={!!error || undefined} aria-describedby={error ? 'folder-name-err' : undefined} /></label>
        {error && <p id="folder-name-err" className="small danger-text" role="alert" data-testid="folder-name-error">{error}</p>}
        <div className="row-wrap">
          <button type="submit" className="button primary" disabled={!ok || busy} data-testid="folder-name-save"><T>Save</T></button>
          <button type="button" className="button" onClick={onClose}>{tr('Cancel')}</button>
        </div>
      </form>
    </Dialog>
  );
}

/** Deleting one of the person's own folders: asked once, plainly (default folders never get here). */
export function FolderDeleteDialog({ name, busy, error, onDelete, onClose }: { name: string; busy: boolean; error: string | null; onDelete: () => void; onClose: () => void }) {
  return (
    <Dialog labelledBy="folder-del-h" testId="folder-delete-dialog" onEscape={onClose} alert>
      <h2 id="folder-del-h" style={{ margin: 0 }}><T vars={{ folder: name }}>{'Delete the folder "{folder}"?'}</T></h2>
      <p style={{ margin: 0 }}><T>The folder and the mail in it are deleted in your mailbox, as your mail provider does it.</T></p>
      {error && <p className="small danger-text" role="alert" data-testid="folder-delete-error">{error}</p>}
      <div className="row-wrap">
        <button type="button" className="button danger" disabled={busy} onClick={onDelete} data-testid="folder-delete-confirm"><Icon name="trash" size={16} /><T>Delete the folder</T></button>
        <button type="button" className="button" onClick={onClose} data-testid="folder-delete-cancel"><T>Cancel</T></button>
      </div>
    </Dialog>
  );
}

/** "Move to…": every folder of the mailbox but the one the mail is in, as a nested list. */
export function MoveToDialog({ folders, currentId, folderName, count, onMove, onClose }: { folders: InboxFolder[]; currentId: string | null; folderName: (f: InboxFolder) => string; count: number; onMove: (f: InboxFolder) => void; onClose: () => void }) {
  const tr = useTr();
  const [filter, setFilter] = useState('');
  const tree = folderTree(folders, new Set()).filter(({ f }) => f.id !== currentId && f.kind !== 'drafts' && (!filter.trim() || folderName(f).toLowerCase().includes(filter.trim().toLowerCase())));
  return (
    <Dialog labelledBy="move-h" testId="move-dialog" onEscape={onClose}>
      <div className="compose-bar"><h2 id="move-h" style={{ margin: 0 }}>{count === 1 ? tr('Move 1 mail to') : tr('Move {n|mail} to', { n: count })}</h2><Close onClose={onClose} testId="move-close" /></div>
      <label className="field"><span><T>Find a folder</T></span><input value={filter} onChange={(e) => setFilter(e.target.value)} dir="auto" data-testid="move-filter" /></label>
      <ul className="folder-list move-list">
        {tree.map(({ f, depth }) => (
          <li key={f.id}><button type="button" className="folder-btn" style={depth ? { paddingInlineStart: 12 + depth * 16 } : undefined} onClick={() => onMove(f)} data-testid="move-target" data-folder-id={f.id} data-kind={f.kind}><span>{folderName(f)}</span></button></li>
        ))}
      </ul>
    </Dialog>
  );
}

/** Shift+? : the shortcuts, and the combinations the browser keeps for itself. */
export function ShortcutsDialog({ on, onClose }: { on: boolean; onClose: () => void }) {
  const tr = useTr();
  return (
    <Dialog labelledBy="keys-h" testId="shortcuts-dialog" onEscape={onClose} wide>
      <div className="compose-bar"><h2 id="keys-h" style={{ margin: 0 }}><T>Keyboard shortcuts</T></h2><Close onClose={onClose} testId="shortcuts-close" /></div>
      {!on && <p className="note-box" data-testid="shortcuts-off-note"><Icon name="info" /><span><T>Shortcuts are off. Turn them on in the View menu. The arrow keys, Enter and Esc always work.</T></span></p>}
      <table className="keys-table" aria-label={tr('Keyboard shortcuts')}>
        <tbody>
          {SHORTCUT_LIST.map((s) => <tr key={s.keys}><th scope="row"><kbd dir="ltr">{s.keys}</kbd></th><td><TD>{s.what}</TD></td></tr>)}
        </tbody>
      </table>
      <p className="small muted" style={{ margin: 0 }} data-testid="browser-keeps"><T>Your browser keeps these keys for itself, so they do nothing here:</T> <bdi dir="ltr">{BROWSER_KEEPS.join(', ')}</bdi></p>
      <p className="small muted" style={{ margin: 0 }}><T>Nothing here marks a mail as read except Q, Ctrl+Q and opening the mail.</T></p>
    </Dialog>
  );
}
