import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { editorKey, pickInto, shouldAsk, suggestKey, typedPiece, visibleSuggestions, type KeyLike } from '../lib/compose-keys';
import { attachmentsZipUrl, composeTitleOf, composeWindowUrl, inOrder, isPopOutNotice, offerDownloadAll, openedNow, readConvoOrder, readWindowUrl, saveConvoOrder, CONVO_ORDER_KEY } from '../lib/mail-window';

const k = (key: string, o: Partial<KeyLike> = {}): KeyLike => ({ key, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...o });

describe('address suggestions (decision 59): the piece being typed, when to ask, what is shown, what a pick does', () => {
  it('the piece is what follows the last comma or semicolon', () => {
    expect(typedPiece('')).toEqual({ start: 0, piece: '' });
    expect(typedPiece('lay')).toEqual({ start: 0, piece: 'lay' });
    expect(typedPiece('a@b.test, la')).toEqual({ start: 9, piece: 'la' });
    expect(typedPiece('a@b.test; c@d.test,  wei ')).toEqual({ start: 19, piece: 'wei' });
  });
  it('asks only about a piece that is typed and not already a whole address or a "Name <address>"', () => {
    expect(shouldAsk('')).toBe(false);
    expect(shouldAsk('l')).toBe(true);
    expect(shouldAsk('rates@e2e')).toBe(true);
    expect(shouldAsk('layla@carrier-one.test')).toBe(false);
    expect(shouldAsk('Layla <layla@x.test')).toBe(false);
    expect(shouldAsk('x'.repeat(101))).toBe(false);
  });
  it('shows at most five, only real addresses, once each, and none already in the box; a bare list or { items } is read', () => {
    const many = Array.from({ length: 8 }, (_, i) => ({ name: `P${i}`, email: `p${i}@x.test` }));
    expect(visibleSuggestions({ items: many }, 'p')).toHaveLength(5);
    expect(visibleSuggestions(many.slice(0, 2), 'p')).toEqual([{ name: 'P0', email: 'p0@x.test' }, { name: 'P1', email: 'p1@x.test' }]);
    expect(visibleSuggestions([{ name: '', email: 'P0@x.test' }, { email: 'p0@x.test' }, { name: 'Bad', email: 'not-an-address' }, null, 3], 'q')).toEqual([{ name: null, email: 'P0@x.test' }]);
    expect(visibleSuggestions([{ name: 'A', email: 'a@x.test' }, { name: 'B', email: 'b@x.test' }], 'A@x.test, b')).toEqual([{ name: 'B', email: 'b@x.test' }]);
    expect(visibleSuggestions(null, 'x')).toEqual([]);
    expect(visibleSuggestions({ nothing: true }, 'x')).toEqual([]);
  });
  it('a pick takes the place of the typed piece and leaves ", " for the next one; the other addresses stay', () => {
    expect(pickInto('la', 'layla@carrier-one.test')).toBe('layla@carrier-one.test, ');
    expect(pickInto('a@b.test, la', 'layla@x.test')).toBe('a@b.test, layla@x.test, ');
    expect(pickInto('a@b.test;la', 'layla@x.test')).toBe('a@b.test; layla@x.test, ');
  });
});

describe('suggestion keys: Up/Down move and wrap, Enter or Tab picks, Escape closes the list only', () => {
  const open = { open: true, count: 3, active: -1 };
  it('a closed or empty list leaves every key to the box (so the editor\'s Escape question and Tab work as before)', () => {
    for (const key of ['ArrowDown', 'ArrowUp', 'Enter', 'Tab', 'Escape']) {
      expect(suggestKey(k(key), { open: false, count: 3, active: 0 })).toEqual({ kind: 'none' });
      expect(suggestKey(k(key), { open: true, count: 0, active: -1 })).toEqual({ kind: 'none' });
    }
  });
  it('Down from nothing goes to the first, then on, and wraps; Up from nothing goes to the last', () => {
    expect(suggestKey(k('ArrowDown'), open)).toEqual({ kind: 'move', active: 0 });
    expect(suggestKey(k('ArrowDown'), { ...open, active: 1 })).toEqual({ kind: 'move', active: 2 });
    expect(suggestKey(k('ArrowDown'), { ...open, active: 2 })).toEqual({ kind: 'move', active: 0 });
    expect(suggestKey(k('ArrowUp'), open)).toEqual({ kind: 'move', active: 2 });
    expect(suggestKey(k('ArrowUp'), { ...open, active: 1 })).toEqual({ kind: 'move', active: 0 });
    expect(suggestKey(k('ArrowUp'), { ...open, active: 0 })).toEqual({ kind: 'move', active: 2 });
  });
  it('Enter picks the highlighted one, or the first; Tab picks only a highlighted one; Escape closes', () => {
    expect(suggestKey(k('Enter'), { ...open, active: 1 })).toEqual({ kind: 'pick', index: 1 });
    expect(suggestKey(k('Enter'), open)).toEqual({ kind: 'pick', index: 0 });
    expect(suggestKey(k('Tab'), { ...open, active: 2 })).toEqual({ kind: 'pick', index: 2 });
    expect(suggestKey(k('Tab'), open)).toEqual({ kind: 'none' });
    expect(suggestKey(k('Tab', { shiftKey: true }), { ...open, active: 2 })).toEqual({ kind: 'none' });
    expect(suggestKey(k('Escape'), open)).toEqual({ kind: 'close' });
  });
  it('with Ctrl, Cmd or Alt the key is not the list\'s (Ctrl+Enter still sends)', () => {
    expect(suggestKey(k('Enter', { ctrlKey: true }), { ...open, active: 0 })).toEqual({ kind: 'none' });
    expect(suggestKey(k('Enter', { metaKey: true }), { ...open, active: 0 })).toEqual({ kind: 'none' });
    expect(suggestKey(k('ArrowDown', { altKey: true }), open)).toEqual({ kind: 'none' });
    expect(suggestKey(k('a'), open)).toEqual({ kind: 'none' });
  });
});

describe('the editor keys (decision 59)', () => {
  it('Ctrl or Cmd with B, I, U, K, Z, Y inside the body; Shift+Z redoes', () => {
    for (const mod of [{ ctrlKey: true }, { metaKey: true }]) {
      expect(editorKey(k('b', mod), true)).toBe('bold');
      expect(editorKey(k('I', mod), true)).toBe('italic');
      expect(editorKey(k('u', mod), true)).toBe('underline');
      expect(editorKey(k('k', mod), true)).toBe('link');
      expect(editorKey(k('z', mod), true)).toBe('undo');
      expect(editorKey(k('y', mod), true)).toBe('redo');
      expect(editorKey(k('Z', { ...mod, shiftKey: true }), true)).toBe('redo');
      expect(editorKey(k('B', { ...mod, shiftKey: true }), true)).toBe(null);
    }
  });
  it('the letter comes from the key\'s place, so an Arabic keyboard layout works too', () => {
    expect(editorKey(k('لا', { ctrlKey: true, code: 'KeyB' }), true)).toBe('bold');
    expect(editorKey(k('ش', { ctrlKey: true, code: 'KeyA' }), true)).toBe(null);
  });
  it('outside the body only Ctrl/Cmd+Enter means anything: it sends', () => {
    expect(editorKey(k('Enter', { ctrlKey: true }), false)).toBe('send');
    expect(editorKey(k('Enter', { metaKey: true }), true)).toBe('send');
    expect(editorKey(k('b', { ctrlKey: true }), false)).toBe(null);
  });
  it('nothing without Ctrl or Cmd, nothing with Alt, nothing with Shift+Enter', () => {
    expect(editorKey(k('Enter'), true)).toBe(null);
    expect(editorKey(k('b'), true)).toBe(null);
    expect(editorKey(k('b', { ctrlKey: true, altKey: true }), true)).toBe(null);
    expect(editorKey(k('Enter', { ctrlKey: true, altKey: true }), false)).toBe(null);
    expect(editorKey(k('Enter', { ctrlKey: true, shiftKey: true }), false)).toBe(null);
  });
});

describe('the windows, the order of a conversation, Download all', () => {
  it('a window\'s address carries only ids (never a subject or an address)', () => {
    expect(composeWindowUrl({ mailboxId: 'mb1', draftId: 'd/1', title: 'reply', fromCommon: false })).toBe('/inbox/compose?mb=mb1&draft=d%2F1&as=reply');
    expect(composeWindowUrl({ mailboxId: 'mb1', draftId: 'd1', title: 'new', fromCommon: true })).toBe('/inbox/compose?mb=mb1&draft=d1&as=new&common=1');
    expect(readWindowUrl('mb1', 'AAMk=+/')).toBe('/inbox/read?mb=mb1&id=AAMk%3D%2B%2F');
    expect(composeTitleOf('replyAll')).toBe('replyAll');
    expect(composeTitleOf('<script>')).toBe('draft');
    expect(composeTitleOf(undefined)).toBe('draft');
  });
  it('only an opening of the window counts as opening the mail; a reload or Back does not (decision 31)', () => {
    expect(openedNow([{ type: 'navigate' }])).toBe(true);
    expect(openedNow([])).toBe(true);
    expect(openedNow(null)).toBe(true);
    expect(openedNow([{ type: 'reload' }])).toBe(false);
    expect(openedNow([{ type: 'back_forward' }])).toBe(false);
  });
  it('the order: oldest first unless "newest_first" was chosen; it is a layout choice only; a broken storage is the default', () => {
    const mem = new Map<string, string>();
    const store = { getItem: (x: string) => mem.get(x) ?? null, setItem: (x: string, v: string) => { mem.set(x, v); } };
    expect(readConvoOrder(store)).toBe('oldest_first');
    saveConvoOrder(store, 'newest_first');
    expect(mem.get(CONVO_ORDER_KEY)).toBe('newest_first');
    expect(readConvoOrder(store)).toBe('newest_first');
    mem.set(CONVO_ORDER_KEY, 'garbage');
    expect(readConvoOrder(store)).toBe('oldest_first');
    expect(readConvoOrder(null)).toBe('oldest_first');
    expect(readConvoOrder({ getItem: () => { throw new Error('off'); } })).toBe('oldest_first');
    expect(() => saveConvoOrder({ setItem: () => { throw new Error('off'); } }, 'newest_first')).not.toThrow();
    const list = [1, 2, 3];
    expect(inOrder(list, 'oldest_first')).toEqual([1, 2, 3]);
    expect(inOrder(list, 'newest_first')).toEqual([3, 2, 1]);
    expect(list).toEqual([1, 2, 3]);
  });
  it('Download all is offered from two files up (inline pictures do not count) and asks the zip route', () => {
    expect(offerDownloadAll([{ inline: false }])).toBe(false);
    expect(offerDownloadAll([{ inline: false }, { inline: true }])).toBe(false);
    expect(offerDownloadAll([{ inline: false }, { inline: false }])).toBe(true);
    expect(attachmentsZipUrl('mb1', 'm/1')).toBe('/inbox/mb1/messages/m%2F1/attachments.zip');
  });
  it('the inbox listens only to its own notices', () => {
    expect(isPopOutNotice({ source: 'marsa-inbox', kind: 'read', mailboxId: 'a', messageId: 'b' })).toBe(true);
    expect(isPopOutNotice({ source: 'marsa-inbox', kind: 'compose_closed', mailboxId: 'a', how: 'sent' })).toBe(true);
    expect(isPopOutNotice({ source: 'other', kind: 'read' })).toBe(false);
    expect(isPopOutNotice('x')).toBe(false);
  });
});

describe('nothing about the mail is kept by the browser (decision 13): the round 3.1 files', () => {
  const web = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
  const code = (f: string) => fs.readFileSync(path.join(web, f), 'utf8').replace(/\/\*[\s\S]*?\*\/|(^|[^:])\/\/.*$/gm, '$1');
  const files = ['components/features/inbox/AddressInput.tsx', 'components/features/inbox/ComposeWindow.tsx', 'components/features/inbox/ReadWindow.tsx', 'components/features/inbox/Conversation.tsx',
    'components/features/inbox/ComposeEditor.tsx', 'lib/compose-keys.ts', 'app/(app)/inbox/compose/page.tsx', 'app/(app)/inbox/read/page.tsx'];
  it('no storage, cookie, history or console in them', () => {
    for (const f of files) expect(/localStorage|sessionStorage|indexedDB|caches\.|serviceWorker|document\.cookie|history\.|console\./.test(code(f)), f).toBe(false);
  });
  it('the one storage of the inbox is the conversation order, a layout word, in lib/mail-window.ts', () => {
    const t = code('lib/mail-window.ts');
    expect(/sessionStorage|indexedDB|caches\.|document\.cookie|console\./.test(t)).toBe(false);
    expect([...t.matchAll(/\.(setItem|getItem)\(/g)].map((m) => m[1])).toEqual(['getItem', 'setItem']);
    expect(t).toContain("CONVO_ORDER_KEY = 'marsa.inbox.convoOrder'");
  });
  it('the read window marks read only through shouldMarkRead, once, after the body is drawn; nothing else in it posts a change', () => {
    const t = code('components/features/inbox/ReadWindow.tsx');
    expect([...t.matchAll(/json\('POST'/g)]).toHaveLength(1);
    expect([...t.matchAll(/\/read`/g)]).toHaveLength(1);
    const fn = t.slice(t.indexOf('function bodyShown'), t.indexOf('if (err) return'));
    expect(fn).toContain('shouldMarkRead({ openedByPerson: opened.current, bodyShown: true');
    expect(fn).toContain('/read`');
    expect(t).toContain('onShown={() => bodyShown(m)}');
  });
});
