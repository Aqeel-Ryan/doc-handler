import fs from 'node:fs';
import path from 'node:path';
import { NextRequest } from 'next/server';
import { describe, expect, it } from 'vitest';
import { cspHeaders } from '../lib/csp';
import {
  chunk, clampPane, DEFAULT_FAVORITES, DEFAULT_LAYOUT, extendTo, favoriteFolders, favToken, folderNameOk, folderTree, idsOfRows, isSearching, listQuery, MOVES, newestFirst, nextAfterRemoval, NO_SEARCH_FILTERS, ownFolder, paneStep,
  parseFavorites, parseLayout, patchFor, rangeKeys, removesFromList, rowMenuItems, serializeLayout, shortcutOf, SHORTCUT_LIST, toggleFavorite, toggleKey, typingIn, undoGroups,
  type InboxFolder, type InboxLayout, type InboxRow, type KeyLike,
  mergeSmart, missingWorkIds, noMail, paneHref, parseDeepLink, parseSmartFolder, parseWork, rfqsQuery, SMART_FOLDERS, SMART_WORDS, smartFolderOf, TAG_WORDS, tagText, tagTone, WORK_STEPS, workIdsOf, type RfqWork,
} from '../lib/inbox';
import { buildRows, changeLine, RFQ_STATE_WORDS, countryName, daysSince, fileSize, frameDoc, isInvitation, listWhen, mayPoll, mergePage, newOnes, MIN_GAP_MS, POLL_MS, POSSIBLE_WORDS, prependNew, senderName, shouldMarkRead, viewableKind, type InboxMessageSummary, type PossibleReason } from '../lib/inbox';
import { translate } from '../lib/tr';
import { homeFor, readsMail } from '../lib/roles';
import { middleware } from '../middleware';

const web = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const src = (f: string) => fs.readFileSync(path.join(web, f), 'utf8');
const code = (f: string) => src(f).replace(/\/\*[\s\S]*?\*\/|(^|[^:])\/\/.*$/gm, '$1');

describe('the read-state rule on the web side (decision 31)', () => {
  const ok = { openedByPerson: true, bodyShown: true, unread: true, alreadyMarked: false, canManage: true };
  it('a mail is marked read only when the person opened it, its body was shown, it is unread, not yet marked, and the mailbox may be changed', () => {
    expect(shouldMarkRead(ok)).toBe(true);
    for (const k of Object.keys(ok) as Array<keyof typeof ok>) expect(shouldMarkRead({ ...ok, [k]: k === 'unread' || k === 'alreadyMarked' ? k === 'unread' ? false : true : false }), k).toBe(false);
  });
  it('the page loading, a hover, a refresh or keyboard focus is not "opened by the person"', () => {
    expect(shouldMarkRead({ ...ok, openedByPerson: false })).toBe(false);
  });
  it('the call that marks read exists in one place only: after the body was shown, from onBodyShown', () => {
    const view = code('components/features/inbox/InboxView.tsx');
    const calls = [...view.matchAll(/change\([^)]*'read'[^)]*\)/g)].map((m) => m[0]);
    expect(calls).toEqual(["change(m.id, 'read')"]);
    expect(view.slice(view.indexOf('const onBodyShown'), view.indexOf('const open ='))).toContain('shouldMarkRead');
    // opening, focusing, hovering and the list never call it: no handler other than onBodyShown mentions it
    // every other place that names 'read' is listed: the branch of `change` that updates the list, the person's own menu / bulk bar / Q key, and the pop-out's notice (a mark in memory)
    const lines = view.split('\n').filter((l) => l.includes("'read'")).map((l) => l.trim());
    const allowed = [/^if \(op === 'read'\) patch\(id, \{ read: true \}\);$/, /^void change\(m\.id, 'read'\);$/, /^id: it, label: ROW_MENU_WORDS\[it\]/, /^else if \(id === 'read' \|\| id === 'unread'\) actOnRows\(id, keys\);$/,
      /^if \(n\.kind === 'read'\) patch\(n\.messageId, \{ read: true \}\);$/, /^\['read', tr\('Mark as read'\), 'mail'\]/];
    expect(lines.filter((l) => !allowed.some((re) => re.test(l)))).toEqual([]);
    expect(lines.length).toBe(allowed.length);
  });
  it('round 3.1: moving, selecting, opening, the pop-out notice and the poll never call an action; an explicit mark goes only through the person\'s menu, bulk bar or Q / U key', () => {
    const view = code('components/features/inbox/InboxView.tsx');
    const body = (from: string, to: string) => view.slice(view.indexOf(from), view.indexOf(to, view.indexOf(from) + from.length));
    for (const [from, to] of [['function moveTo', 'function targetKeys'], ['const open = (s: Selected)', 'const back ='], ['popRef.current = (e', 'useEffect(']] as const) {
      const part = body(from, to);
      expect(part.length, from).toBeGreaterThan(20);
      expect(/\bact\(|actOnRows\(|change\(|\/bulk|json\('POST'/.test(part), from).toBe(false);
    }
    // the pop-out's "it was read there" only updates the row's mark in memory: no call
    expect(body('popRef.current = (e', 'useEffect(')).toContain('patch(n.messageId, { read: true })');
    // the bulk route is called from `act` (the person's own action) and from Undo only
    expect(view.split('/bulk`').length - 1).toBe(2);
    // the explicit Q / U keys go to the person's action, nothing else does read/unread from the keyboard
    expect(view).toContain("else if (id === 'read' || id === 'unread') actOnRows(id, keys);");
    // after mail leaves the list the next row is FOCUSED, never opened (decision 31): `act` does not call open(
    expect(/\bopen\(\{/.test(body('async function act(', 'function offerMoveUndo'))).toBe(false);
  });
});

describe('nothing about the mail is kept by the browser', () => {
  // every inbox file but the two allowed modules: the layout preferences (inboxPrefs.ts) and the pop-out's conversation order (lib/mail-window.ts)
  const STORAGE_OK = new Set(['components/features/inbox/inboxPrefs.ts', 'lib/mail-window.ts']);
  const files = [...fs.readdirSync(path.join(web, 'components/features/inbox')).filter((f) => /\.tsx?$/.test(f)).map((f) => `components/features/inbox/${f}`), 'lib/inbox.ts', 'app/(app)/inbox/page.tsx'].filter((f) => !STORAGE_OK.has(f));
  it('no localStorage, sessionStorage, IndexedDB, cache API, service worker, cookie or console in the inbox code', () => {
    expect(files.length).toBeGreaterThan(8);
    for (const f of files) expect(/localStorage|sessionStorage|indexedDB|caches\.|serviceWorker|document\.cookie|console\./.test(code(f)), f).toBe(false);
  });
  it('the layout module writes only its two keys, each through a parser that keeps layout fields alone (never an address, a subject, a body or a folder name)', () => {
    const prefs = code('components/features/inbox/inboxPrefs.ts');
    expect([...prefs.matchAll(/write\(([A-Z_]+),/g)].map((m) => m[1]).sort()).toEqual(['FAVORITES_KEY', 'LAYOUT_KEY']);
    expect(prefs).toContain('serializeLayout(next)');
    expect(prefs).toContain('JSON.stringify(next)');
    expect(/sessionStorage|indexedDB|document\.cookie/.test(prefs)).toBe(false);
    expect(JSON.parse(serializeLayout({ ...DEFAULT_LAYOUT, subject: 'Secret', from: 'a@b.test' } as unknown as InboxLayout))).toEqual(DEFAULT_LAYOUT);
    expect(parseFavorites(JSON.stringify({ mb1: ['kind:inbox', 'Clients/Acme', 'h:abc', 'a@b.test'], 'x y': ['kind:sent'] }))).toEqual({ mb1: ['kind:inbox', 'h:abc'] });
  });
  it('the app has no service worker or manifest that could cache a page', () => {
    expect(fs.existsSync(path.join(web, 'public/sw.js'))).toBe(false);
    expect(/serviceWorker/.test(src('app/layout.tsx'))).toBe(false);
  });
  it('the mail is never put in the address (no ?subject=, no selection in the URL)', () => {
    expect(/router\.(push|replace)|history\./.test(code('components/features/inbox/InboxView.tsx'))).toBe(false);
  });
});

describe('the frame a message is shown in', () => {
  it('is sandboxed without scripts, and loads only the mail\'s own pictures until "Show images"', () => {
    const f = src('components/features/inbox/MailFrame.tsx');
    expect(f).toContain('sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"');
    expect(/sandbox="[^"]*(allow-scripts|allow-top-navigation|allow-forms)/.test(f)).toBe(false);
    expect(frameDoc({ html: '<p>x</p>', text: '' }, { imagesShown: false })).toContain("img-src data:;");
    expect(frameDoc({ html: '<p>x</p>', text: '' }, { imagesShown: true })).toContain("img-src data: https:;");
    expect(frameDoc({ html: '<p>x</p>', text: '' }, { imagesShown: true })).not.toMatch(/script-src|unsafe-eval|default-src [^;]*\*/);
  });
  it('gives every block its own direction (dir="auto"), and plain text becomes escaped paragraphs', () => {
    expect(frameDoc({ html: '<p>مرحبا</p><div class="a">x</div><p dir="ltr">y</p>', text: '' }, { imagesShown: false })).toContain('<p dir="auto">مرحبا</p><div dir="auto" class="a">x</div><p dir="ltr">y</p>');
    const t = frameDoc({ html: null, text: 'a <b>one</b>\n\nثانياً' }, { imagesShown: false });
    expect(t).toContain('<p class="t" dir="auto">a &lt;b&gt;one&lt;/b&gt;</p><p class="t" dir="auto">ثانياً</p>');
    expect(t).toContain('<body dir="auto">');
  });
});

describe('small rules', () => {
  const a = { id: '1' } as InboxMessageSummary, b = { id: '2' } as InboxMessageSummary;
  it('a later page never repeats a mail', () => { expect(mergePage([a], [a, b]).map((m) => m.id)).toEqual(['1', '2']); });
  it('the sender is the name, else the address', () => { expect(senderName({ name: 'Sara', address: 's@x.test' })).toBe('Sara'); expect(senderName({ name: ' ', address: 's@x.test' })).toBe('s@x.test'); expect(senderName(null)).toBe(''); });
  it('times are written in the company zone: today by the clock, earlier by the day', () => {
    const now = new Date('2026-12-04T22:30:00Z');
    expect(listWhen('2026-12-04T20:05:00Z', 'en', 'Asia/Qatar', now)).toBe('4 Dec');   // 23:05 on the 4th in Qatar (UTC+3); "now" is 01:30 on the 5th there, so it is no longer today
    expect(listWhen('2026-12-04T20:05:00Z', 'en', 'UTC', now)).toBe('20:05');
    expect(listWhen('2026-12-05T20:05:00Z', 'en', 'UTC', new Date('2026-12-05T23:00:00Z'))).toBe('20:05');
    expect(listWhen('2026-12-01T10:00:00Z', 'en', 'UTC', now)).toBe('1 Dec');
    expect(listWhen(null, 'en', 'UTC')).toBe('');
  });
  it('knows a picture, a PDF, a meeting invitation and a size', () => {
    expect(viewableKind({ name: 'a.PNG', type: 'application/octet-stream' })).toBe('image');
    expect(viewableKind({ name: 'a.pdf', type: 'application/pdf' })).toBe('pdf');
    expect(viewableKind({ name: 'a.docx', type: 'application/msword' })).toBeNull();
    expect(isInvitation({ attachments: [{ id: '1', name: 'invite.ics', type: 'text/calendar', size: 1, inline: false }] })).toBe(true);
    expect(isInvitation({ attachments: [] })).toBe(false);
    expect(fileSize(2048, 'en')).toBe('2 KB');
  });
});

describe('who has an inbox and where people land', () => {
  it('a coordinator and an Owner who is also a coordinator land in the inbox; a manager on the approvals page (no inbox, no board); a plain Owner and the Admin on their own pages', () => {
    expect(homeFor({ role: 'coordinator', alsoCoordinator: false })).toBe('/inbox');
    expect(homeFor({ role: 'owner', alsoCoordinator: true })).toBe('/inbox');
    expect(homeFor({ role: 'manager', alsoCoordinator: false })).toBe('/approvals');
    expect(homeFor({ role: 'owner', alsoCoordinator: false })).toBe('/reports');
    expect(homeFor({ role: 'admin', alsoCoordinator: false })).toBe('/team');
    expect(readsMail({ role: 'manager', alsoCoordinator: false })).toBe(false);
    expect(readsMail({ role: 'admin', alsoCoordinator: true })).toBe(false);
  });
  it('the rail offers Inbox and RFQs to those who read mail and Approvals to a manager', () => {
    const s = src('components/layout/Sidebar.tsx');
    expect(s).toContain("readsMail(u) ? <>{link({ href: '/inbox'");
    expect(s).toContain("link({ href: '/approvals', label: uiText('Approvals')");
    expect(s).toContain("href: '/rfqs', label: uiText('RFQs')");
  });
});

describe('the page policy and the attachment policy', () => {
  const at = (p: string) => middleware(new NextRequest(`http://localhost:3110${p}`, { headers: { cookie: 'spot_session=t' } }));
  it('https pictures may load on the inbox page and the mail\'s own window only (a mail\'s pictures load when it is opened, owner ruling 12 Dec 2026)', () => {
    expect(cspHeaders('n', { dev: false, enforceScripts: false, mailImages: true }).enforced).toContain("img-src 'self' data: blob: https:");
    expect(cspHeaders('n', { dev: false, enforceScripts: false }).enforced).toContain("img-src 'self' data: blob:;");
    expect(at('/inbox').headers.get('content-security-policy')).toContain('https:');
    expect(at('/inbox/read').headers.get('content-security-policy')).toContain('https:');
    expect(at('/rfqs').headers.get('content-security-policy')).not.toContain('https:');
  });
  it('a mail attachment keeps the policy that lets it do nothing', () => {
    expect(at('/api/proxy/inbox/0b1/messages/m1/attachments/a1').headers.get('content-security-policy')).toBe("default-src 'none'; frame-ancestors 'none'; sandbox");
  });
});

describe('RFQ bunches in the list (decision 30)', () => {
  const mail = (id: string, o: Partial<InboxMessageSummary> = {}): InboxMessageSummary => ({ id, threadId: null, folderId: 'inbox', subject: `s${id}`, from: null, preview: '', receivedAt: null, hasAttachments: false, read: true, flagged: false, ...o });
  const rfq = (id: string) => ({ id, reference: `R-${id}`, state: 'open', role: 'customer' as const });
  it('one row per RFQ, standing where its newest mail stands; ordinary mail keeps the mailbox order and is never grouped', () => {
    const items = [mail('a'), mail('b', { rfq: rfq('1') }), mail('c'), mail('d', { rfq: rfq('1'), read: false }), mail('e'), mail('f', { rfq: rfq('2') })];
    const rows = buildRows(items);
    expect(rows.map((r) => r.key)).toEqual(['a', 'rfq:1', 'c', 'e', 'rfq:2']);
    const b = rows[1]!;
    expect(b.kind === 'bunch' && b.latest.id).toBe('b');   // the newest mail's sender, subject and preview stand for the bunch
    expect(b.kind === 'bunch' && b.count).toBe(2);
    expect(b.kind === 'bunch' && b.unread).toBe(true);     // any unread mail makes the bunch unread
    // two ordinary mails of one sender are never merged
    expect(buildRows([mail('x', { from: { name: 'A', address: 'a@x.test' } }), mail('y', { from: { name: 'A', address: 'a@x.test' } })]).map((r) => r.kind)).toEqual(['mail', 'mail']);
  });
  it('the RFQ mail filter includes linked RFQs and marked possible RFQs', () => {
    const items = [mail('a', { possible: { reason: 'live_sign', strong: true, probablyNot: false } }), mail('b', { rfq: rfq('1') }), mail('c'), mail('d', { possible: { reason: 'other', strong: false, probablyNot: true } })];
    expect(buildRows(items, { possibleOnly: true }).map((r) => r.key)).toEqual(['a', 'rfq:1', 'd']);
  });
  it('new mail goes on top once, and the check counts only mail the list does not hold', () => {
    const a = mail('a'), b = mail('b'), c = mail('c');
    expect(prependNew([a], [c, b, a]).map((m) => m.id)).toEqual(['c', 'b', 'a']);
    expect(newOnes([a], [c, b, a], []).map((m) => m.id)).toEqual(['c', 'b']);
    expect(newOnes([a], [c, b, a], [c]).map((m) => m.id)).toEqual(['b']);
  });
});

describe('polling for new mail', () => {
  it('every 60 seconds; never when the page is hidden; a focus and a timer in one breath are one call', () => {
    expect(POLL_MS).toBe(60_000);
    expect(mayPoll({ hidden: true, now: 1_000_000, last: null })).toBe(false);
    expect(mayPoll({ hidden: false, now: 1_000_000, last: null })).toBe(true);
    expect(mayPoll({ hidden: false, now: 1_000_000 + MIN_GAP_MS - 1, last: 1_000_000 })).toBe(false);
    expect(mayPoll({ hidden: false, now: 1_000_000 + MIN_GAP_MS, last: 1_000_000 })).toBe(true);
  });
  it('the code polls only the change route, writes nothing, and never calls the read route', () => {
    const view = code('components/features/inbox/InboxView.tsx');
    const poll = view.slice(view.indexOf('const pollNow'), view.indexOf('const showNew'));
    expect(poll).toContain('/changes?');
    expect(/json\('POST'|method:|\/read\b|change\(/.test(poll)).toBe(false);
    expect(view).toContain("window.addEventListener('focus'");
    expect(view).toContain("document.addEventListener('visibilitychange'");
    expect(poll).toContain('document.hidden');
  });
});

describe('words for the panel', () => {
  it('every reason code has plain words, and the days since a time are whole days, never negative', () => {
    const codes: PossibleReason[] = ['unreadable', 'inside_other', 'inside_unverified', 'unverified_sender', 'ambiguous_link', 'processing_failed', 'other', 'live_sign'];
    for (const c of codes) expect(POSSIBLE_WORDS[c], c).toBeTruthy();
    const now = new Date('2026-12-05T12:00:00Z');
    expect(daysSince('2026-12-03T11:00:00Z', now)).toBe(2);
    expect(daysSince('2026-12-05T01:00:00Z', now)).toBe(0);
    expect(daysSince('2027-01-01T00:00:00Z', now)).toBe(0);
    expect(daysSince(null, now)).toBe(0);
  });
  it('a flag has accessible text: the country in the screen\'s language', () => {
    expect(countryName('QA', 'en')).toBe('Qatar');
    expect(countryName('cn', 'ar')).toBe('الصين');
    expect(countryName(null, 'en')).toBe('');
  });
  it('the panel is asked for only for RFQ mail and a Possible RFQ: never on hover, always with look=1', () => {
    const view = code('components/features/inbox/InboxView.tsx');
    expect(view).toContain("selected.kind === 'bunch' || !!selected.m.rfq || !!selected.m.possible");
    const panel = code('components/features/inbox/RfqPanel.tsx');
    expect(panel).toContain("look: '1'");
    expect(/onMouse|onPointer|onHover/.test(panel + view)).toBe(false);
  });
});

describe('"Changed since you last looked" names the kinds with counts, in both languages', () => {
  const ev = [{ code: 'partner_reply' as const, count: 1 }, { code: 'customer_answer' as const, count: 1 }, { code: 'customer_mail' as const, count: 2 }];
  it('English and Arabic, with the right plural and dual in Arabic', () => {
    expect(changeLine(ev, 'en')).toBe('1 reply from partners, 1 answer from the customer, 2 mails from the customer');
    expect(changeLine(ev, 'ar')).toBe('رد واحد من الشركاء، إجابة واحدة من العميل، رسالتين من العميل');
    expect(changeLine([{ code: 'customer_mail', count: 3 }, { code: 'approval_decided', count: 11 }], 'ar')).toBe('3 رسائل من العميل، 11 قرارًا من مديركم');
    expect(changeLine([{ code: 'closed', count: 1 }], 'en')).toBe('The RFQ was closed');
    expect(changeLine([], 'en')).toBe('');
  });
});

describe('expiry is a visible state (its alerts are removed), and the bunch count is the server\'s', () => {
  it('"Expired" is the chip state of an expired RFQ, in both languages', () => {
    expect(RFQ_STATE_WORDS.expired).toBe('Expired');
    expect(translate(RFQ_STATE_WORDS.expired!, 'ar')).toBe('انتهت مدته');
  });
  it('the row\'s mail count comes from the API field (rfq.mails), never from the rows loaded on the page; with no count from the server none is shown', () => {
    const view = code('components/features/inbox/InboxView.tsx');
    expect(view).toContain('r.rfq.mails');
    expect(view).not.toMatch(/r\.count/);
  });
  it('new mail: inserted at the top without a pill when the list is at its top; otherwise the pill and the place is kept', () => {
    const view = code('components/features/inbox/InboxView.tsx');
    expect(view).toContain('if (atTop()) insertAtTop(fresh)');
    expect(view).toContain('setPending((p) => [...fresh, ...p])');
    expect(view).not.toMatch(/setSelected\([^)]*\)[^;]*insertAtTop|insertAtTop[^;]*setSelected/);
  });
});

// ───────────────────────── round 3.1: Outlook parity (decision 59) ─────────────────────────
const k = (key: string, o: Partial<KeyLike> = {}): KeyLike => ({ key, code: /^[a-z]$/i.test(key) ? `Key${key.toUpperCase()}` : undefined, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...o });

describe('the list query: filter, sort and search filters', () => {
  it('sends only what differs from the defaults', () => {
    expect(listQuery({ folder: 'inbox' }).toString()).toBe('folder=inbox');
    expect(listQuery({ folder: 'inbox', filter: 'all', sort: 'date', dir: 'desc', search: NO_SEARCH_FILTERS }).toString()).toBe('folder=inbox');
    expect(Object.fromEntries(listQuery({ folder: 'f1', q: ' rates ', filter: 'unread', sort: 'from', dir: 'asc', cursor: 'c2' }))).toEqual({ folder: 'f1', q: 'rates', filter: 'unread', sort: 'from', dir: 'asc', cursor: 'c2' });
  });
  it('the search filters: From, To, Subject, Has files, a date range, all folders', () => {
    const f = { from: 'noor', to: ' sara ', subject: 'quote', hasFiles: true, after: '2026-12-01', before: '2026-12-31', scope: 'all' as const };
    expect(Object.fromEntries(listQuery({ folder: 'inbox', search: f }))).toEqual({ folder: 'inbox', from: 'noor', to: 'sara', subject: 'quote', has_files: '1', after: '2026-12-01', before: '2026-12-31', scope: 'all' });
    // a date that is not a day is not sent; "all folders" alone is not a search
    expect(listQuery({ folder: 'inbox', search: { ...NO_SEARCH_FILTERS, after: '1 Dec', scope: 'all' } }).toString()).toBe('folder=inbox');
    expect(isSearching('', NO_SEARCH_FILTERS)).toBe(false);
    expect(isSearching('', { ...NO_SEARCH_FILTERS, scope: 'all' })).toBe(false);
    expect(isSearching('', { ...NO_SEARCH_FILTERS, hasFiles: true })).toBe(true);
    expect(isSearching(' x ', NO_SEARCH_FILTERS)).toBe(true);
  });
  it('new mail goes on top only in the mailbox\'s own order', () => {
    expect(newestFirst('date', 'desc')).toBe(true);
    expect(newestFirst('date', 'asc')).toBe(false);
    expect(newestFirst('from', 'desc')).toBe(false);
  });
});

describe('multi-select (nothing here opens a mail)', () => {
  const keys = ['a', 'b', 'c', 'd', 'e'];
  it('Shift+click and Shift+arrows: a range from the anchor, either way', () => {
    expect(rangeKeys(keys, 'b', 'd')).toEqual(['b', 'c', 'd']);
    expect(rangeKeys(keys, 'd', 'b')).toEqual(['b', 'c', 'd']);
    expect(rangeKeys(keys, 'zz', 'b')).toEqual(['b']);
    expect([...extendTo(keys, 'c', 'a')]).toEqual(['a', 'b', 'c']);
    expect([...extendTo(keys, null, 'e')]).toEqual(['e']);
  });
  it('Ctrl/Cmd+click toggles one row; the first keeps the open row in the selection', () => {
    expect([...toggleKey(new Set(), 'c', 'a')].sort()).toEqual(['a', 'c']);
    expect([...toggleKey(new Set(['a', 'c']), 'c', 'a')]).toEqual(['a']);
    expect([...toggleKey(new Set(), 'c', null)]).toEqual(['c']);
  });
  it('after mail leaves the list, the next row takes the place (else the one before); the current row stays when it did not leave', () => {
    expect(nextAfterRemoval(keys, new Set(['b']), 'b')).toBe('c');
    expect(nextAfterRemoval(keys, new Set(['b', 'c']), 'b')).toBe('d');
    expect(nextAfterRemoval(keys, new Set(['e']), 'e')).toBe('d');
    expect(nextAfterRemoval(keys, new Set(['b']), 'd')).toBe('d');
    expect(nextAfterRemoval(keys, new Set(keys), 'a')).toBeNull();
  });
  it('a bunch row stands for every loaded mail of its RFQ', () => {
    const mail = (id: string, rfq?: string) => ({ id, threadId: null, folderId: 'inbox', subject: id, from: null, preview: '', receivedAt: null, hasAttachments: false, read: true, flagged: false, ...(rfq ? { rfq: { id: rfq, reference: 'R', state: 'open', role: 'customer' as const } } : {}) });
    const items = [mail('m1'), mail('m2', 'r1'), mail('m3', 'r1'), mail('m4')];
    const rows: InboxRow[] = buildRows(items);
    expect(idsOfRows(rows, new Set(['rfq:r1', 'm4']), items).sort()).toEqual(['m2', 'm3', 'm4']);
    expect(idsOfRows(rows, new Set(), items)).toEqual([]);
  });
});

describe('the actions and Undo', () => {
  it('marks change the row in place; archive, delete and move take it out; Undo groups the mail by the folder each left', () => {
    expect(patchFor('read')).toEqual({ read: true });
    expect(patchFor('unflag')).toEqual({ flagged: false });
    expect(patchFor('move')).toBeNull();
    expect(['archive', 'delete', 'move'].every((a) => removesFromList(a as 'move'))).toBe(true);
    expect(removesFromList('read')).toBe(false);
    expect(undoGroups([{ id: '1', ok: true, from: 'inbox', to: 'trash' }, { id: '2', ok: false, error: 'x' }, { id: '3', ok: true, from: 'f2' }, { id: '4', ok: true, from: 'inbox', to: 'trash' }]))
      .toEqual([{ folderId: 'inbox', from: 'trash', ids: ['1', '4'] }, { folderId: 'f2', from: null, ids: ['3'] }]);
    expect(chunk(Array.from({ length: 205 }, (_, i) => i)).map((c) => c.length)).toEqual([100, 100, 5]);
  });
  it('Undo moves back the NEW id when the move gave the mail one (IMAP, Microsoft 365), else the old id', () => {
    expect(undoGroups([{ id: 'old-1', ok: true, from: 'inbox', to: 'trash', newId: 'new-1' }, { id: 'old-2', ok: true, from: 'inbox', newId: null }, { id: 'old-3', ok: true, from: 'f2', newId: 'new-3' }]))
      .toEqual([{ folderId: 'inbox', from: 'trash', ids: ['new-1'] }, { folderId: 'inbox', from: null, ids: ['old-2'] }, { folderId: 'f2', from: null, ids: ['new-3'] }]);
  });
  it('Gmail: Undo of a move from label A to label B moves back to A FROM B (so the mail is not left under both labels)', () => {
    const g = undoGroups([{ id: 'g1', ok: true, from: 'Label_A', to: 'Label_B' }, { id: 'g2', ok: true, from: 'Label_A', to: 'Label_C' }, { id: 'g3', ok: true, from: 'Label_A', to: 'Label_B' }]);
    expect(g).toEqual([{ folderId: 'Label_A', from: 'Label_B', ids: ['g1', 'g3'] }, { folderId: 'Label_A', from: 'Label_C', ids: ['g2'] }]);
    expect(code('components/features/inbox/InboxView.tsx')).toContain("folderId: g.folderId, ...(g.from ? { from: g.from } : {})");
    const view = code('components/features/inbox/InboxView.tsx');
    expect(view).toContain('newId: a.newId ?? null');   // the one-mail route keeps the new id for Undo
  });
  it('the right-click menu: Reply, Reply all and Forward for one mail only; marks only where the mailbox may be changed; Make an RFQ when the server says it can', () => {
    const base = { count: 1, anyUnread: true, anyRead: false, allFlagged: false, canManage: true, canMakeRfq: false, draft: false };
    expect(rowMenuItems(base)).toEqual(['reply', 'replyAll', 'forward', 'read', 'flag', 'archive', 'delete', 'move']);
    expect(rowMenuItems({ ...base, count: 3, anyRead: true, allFlagged: true })).toEqual(['read', 'unread', 'unflag', 'archive', 'delete', 'move']);
    expect(rowMenuItems({ ...base, canManage: false, canMakeRfq: true })).toEqual(['reply', 'replyAll', 'forward', 'makeRfq']);
    expect(rowMenuItems({ ...base, draft: true })).not.toContain('reply');
  });
});

describe('the keyboard: the Outlook set', () => {
  it('maps each key to its action', () => {
    const on = (e: KeyLike) => shortcutOf(e, true);
    expect(on(k('n'))).toBe('new');
    expect(on(k('r'))).toBe('reply'); expect(on(k('r', { ctrlKey: true }))).toBe('reply');
    expect(on(k('R', { shiftKey: true }))).toBe('replyAll'); expect(on(k('r', { ctrlKey: true, shiftKey: true }))).toBe('replyAll');
    expect(on(k('F', { shiftKey: true }))).toBe('forward'); expect(on(k('f', { ctrlKey: true, shiftKey: true }))).toBe('forward');
    expect(on(k('e'))).toBe('archive');
    expect(on(k('Delete'))).toBe('delete');
    expect(on(k('q'))).toBe('read'); expect(on(k('q', { ctrlKey: true }))).toBe('read');
    expect(on(k('u'))).toBe('unread'); expect(on(k('u', { ctrlKey: true }))).toBe('unread');
    expect(on(k('Insert'))).toBe('flag');
    expect(on(k('œ', { code: 'KeyQ', altKey: true }))).toBe('search');   // Alt+Q on a Mac types œ: the key's code says Q
    expect(on(k('Escape'))).toBe('escape');
    expect(on(k('?', { shiftKey: true, code: 'Slash' }))).toBe('help');
    expect(on(k('ArrowDown'))).toBe('next'); expect(on(k('j'))).toBe('next');
    expect(on(k('ArrowUp'))).toBe('prev'); expect(on(k('k'))).toBe('prev');
    expect(on(k('ArrowDown', { shiftKey: true }))).toBe('extendNext'); expect(on(k('ArrowUp', { shiftKey: true }))).toBe('extendPrev');
    expect(on(k('Home'))).toBe('first'); expect(on(k('Home', { ctrlKey: true }))).toBe('first'); expect(on(k('End'))).toBe('last');
    expect(on(k('Enter'))).toBe('open'); expect(on(k('Enter', { shiftKey: true }))).toBe('popout');
    expect(on(k('F10', { shiftKey: true }))).toBe('menu'); expect(on(k('ContextMenu'))).toBe('menu');
    // an Arabic keyboard: the letter comes from the key's place
    expect(on(k('ق', { code: 'KeyE' }))).toBe('archive');
  });
  it('leaves the browser its own keys and does nothing it was not asked to', () => {
    const on = (e: KeyLike) => shortcutOf(e, true);
    for (const e of [k('n', { ctrlKey: true }), k('f', { ctrlKey: true }), k('r', { metaKey: true }), k('e', { ctrlKey: true }), k('Delete', { shiftKey: true }), k('x'), k('f')]) expect(on(e), JSON.stringify(e)).toBeNull();
  });
  it('shortcuts off: only the arrows, Home / End, Enter, the menu key and Esc work (they move or open, never mark)', () => {
    const off = (e: KeyLike) => shortcutOf(e, false);
    for (const e of [k('n'), k('r'), k('e'), k('q'), k('u'), k('Delete'), k('Insert'), k('j'), k('k'), k('q', { altKey: true })]) expect(off(e), e.key).toBeNull();
    expect(off(k('ArrowDown'))).toBe('next');
    expect(off(k('Escape'))).toBe('escape');
    for (const id of ['next', 'prev', 'extendNext', 'extendPrev', 'first', 'last', 'open', 'popout', 'menu'] as const) expect(MOVES.has(id)).toBe(true);
    expect(MOVES.has('read')).toBe(false);
  });
  it('a key typed in a field, the editor or a dialog is not a shortcut', () => {
    expect(typingIn({ tagName: 'INPUT', type: 'search' })).toBe(true);
    expect(typingIn({ tagName: 'INPUT', type: 'checkbox' })).toBe(false);
    expect(typingIn({ tagName: 'TEXTAREA' })).toBe(true);
    expect(typingIn({ tagName: 'DIV', isContentEditable: true })).toBe(true);
    expect(typingIn({ tagName: 'BUTTON', closest: (sel: string) => (sel.includes('.compose') ? {} : null) })).toBe(true);
    expect(typingIn({ tagName: 'BUTTON', closest: () => null })).toBe(false);
    expect(typingIn(null)).toBe(false);
  });
  it('the shortcuts dialog lists every action, with words that have Arabic', () => {
    expect(SHORTCUT_LIST.length).toBeGreaterThanOrEqual(17);
    for (const s of SHORTCUT_LIST) expect(s.what).toBeTruthy();
  });
});

describe('the layout kept in the browser', () => {
  it('defaults: folders shown, reading pane on the right, Cozy, shortcuts on', () => {
    expect(parseLayout(null)).toEqual(DEFAULT_LAYOUT);
    expect(DEFAULT_LAYOUT).toMatchObject({ folders: true, reading: 'right', density: 'cozy', shortcuts: true });
    expect(parseLayout('not json')).toEqual(DEFAULT_LAYOUT);
    expect(parseLayout('[1,2]')).toEqual(DEFAULT_LAYOUT);
  });
  it('keeps the known fields, checked, and clamps the widths', () => {
    const l = parseLayout(JSON.stringify({ folderW: 5000, listW: 100, listH: 'x', folders: false, reading: 'bottom', density: 'compact', shortcuts: false, other: 'dropped' }));
    expect(l).toEqual({ folderW: 400, listW: 260, listH: DEFAULT_LAYOUT.listH, folders: false, reading: 'bottom', density: 'compact', shortcuts: false });
    expect(parseLayout(JSON.stringify({ reading: 'left', density: 'huge' }))).toMatchObject({ reading: 'right', density: 'cozy' });
    expect(clampPane('listW', Number.NaN)).toBe(DEFAULT_LAYOUT.listW);
  });
  it('the border moves 16 px an arrow press, follows what the eye sees in Arabic, and Home / End go to the limits', () => {
    expect(paneStep('listW', 360, 'ArrowRight', false)).toBe(376);
    expect(paneStep('listW', 360, 'ArrowRight', true)).toBe(344);
    expect(paneStep('folderW', 210, 'ArrowLeft', false)).toBe(194);
    expect(paneStep('listH', 320, 'ArrowDown', false)).toBe(336);
    expect(paneStep('listH', 320, 'ArrowRight', false)).toBeNull();
    expect(paneStep('folderW', 210, 'Home', false)).toBe(160);
    expect(paneStep('folderW', 210, 'End', false)).toBe(400);
    expect(paneStep('folderW', 395, 'ArrowRight', false)).toBe(400);
    expect(paneStep('folderW', 210, 'a', false)).toBeNull();
  });
});

describe('folders: favorites, the tree, own folders', () => {
  const f = (id: string, kind: InboxFolder['kind'], o: Partial<InboxFolder> = {}): InboxFolder => ({ id, name: id, kind, unread: 0, total: 0, ...o });
  const folders = [f('inbox', 'inbox'), f('sent', 'sent'), f('trash', 'trash'), f('Clients', 'other', { custom: true }), f('Clients/Acme', 'other', { custom: true, parentId: 'Clients' }), f('Sub', 'other', { custom: true, parentId: 'inbox' }), f('lost', 'other', { parentId: 'nowhere' })];
  it('favorites: Inbox, Sent and Deleted by default; tokens hold no folder name; added and removed', () => {
    expect(favoriteFolders(folders, DEFAULT_FAVORITES).map((x) => x.id)).toEqual(['inbox', 'sent', 'trash']);
    const t = favToken(folders[4]!);
    expect(t).toMatch(/^h:[0-9a-z]+$/);
    expect(t).not.toContain('Acme');
    const added = toggleFavorite(DEFAULT_FAVORITES, folders[4]!);
    expect(favoriteFolders(folders, added).map((x) => x.id)).toEqual(['inbox', 'sent', 'trash', 'Clients/Acme']);
    expect(toggleFavorite(added, folders[0]!)).toEqual(['kind:sent', 'kind:trash', t]);
    expect(parseFavorites(JSON.stringify({ mb: added }))).toEqual({ mb: added });
  });
  it('the tree: children under their parent, folded away when collapsed; an unknown parent stands at the top', () => {
    expect(folderTree(folders, new Set()).map((x) => `${'-'.repeat(x.depth)}${x.f.id}${x.hasKids ? '+' : ''}`)).toEqual(['inbox+', '-Sub', 'sent', 'trash', 'Clients+', '-Clients/Acme', 'lost']);
    expect(folderTree(folders, new Set(['Clients'])).map((x) => x.f.id)).toEqual(['inbox', 'Sub', 'sent', 'trash', 'Clients', 'lost']);
  });
  it('only the person\'s own folders may be renamed or deleted; a folder name is checked', () => {
    expect(ownFolder(folders[0]!)).toBe(false);
    expect(ownFolder(folders[3]!)).toBe(true);
    expect(ownFolder(f('x', 'other'))).toBe(true);
    expect(ownFolder(f('x', 'archive', { custom: false }))).toBe(false);
    expect(folderNameOk(' Clients ')).toBe(true);
    expect(folderNameOk('  ')).toBe(false);
    expect(folderNameOk('a/b')).toBe(false);
    expect(folderNameOk('x'.repeat(121))).toBe(false);
  });
});

// ───────────────────────── round 3.2: the status tag, "Needs me", smart folders, deep links (decisions 61 to 63) ─────────────────────────
describe('round 3.2: the status tag of an RFQ row (decision 61)', () => {
  const w = (code: string, whose: RfqWork['tag']['whose'], params: Record<string, string | number> = {}, folder: RfqWork['folder'] = 'other'): RfqWork => ({ step: 'check_request', tag: { whose, code, params }, needsMe: whose === 'you', folder });
  it('every code reads as whose turn and what next; a "Needs you" tag always says "Needs you" in words and has the strong look', () => {
    const table: Array<[RfqWork, string, string]> = [
      [w('needs_check', 'you'), 'Needs you: check the request', 'need'],
      [w('needs_send_requests', 'you'), 'Needs you: send the partner requests', 'need'],
      [w('waiting_partners', 'partners', { replied: 2, asked: 3 }), 'Waiting on partners, 2 of 3 replied', 'wait'],
      [w('waiting_partners', 'partners'), 'Waiting on partners', 'wait'],
      [w('no_partner_reply', 'you'), 'Needs you: no partner replied in time', 'need'],
      [w('needs_compare', 'you'), 'Needs you: compare prices', 'need'],
      [w('needs_quotation', 'you'), 'Needs you: set the price', 'need'],
      [w('waiting_manager', 'manager'), 'Waiting on your manager', 'wait'],
      [w('approval_back', 'you'), 'Needs you: your manager answered', 'need'],
      [w('waiting_customer', 'customer'), 'Waiting on customer', 'wait'],
      [w('quotation_lapsing', 'you', { date: '2026-12-09T08:00:00Z' }), 'Needs you: the quotation lapses on 9 Dec', 'need'],
      [w('quotation_lapsing', 'you'), 'Needs you: the quotation lapses soon', 'need'],
      [w('waiting_colleague', 'colleague'), 'Waiting on a colleague', 'wait'],
      [w('unassigned', 'you'), 'Needs you: nobody has this RFQ yet', 'need'],
      [w('needs_handover', 'you'), 'Needs you: the hand-over', 'need'],
      [w('won', 'done'), 'Won', 'done'],
      [w('lost', 'nobody'), 'Lost', 'quiet'],
      [w('a_new_code', 'you'), 'Needs you', 'need'],
      [w('a_new_code', 'customer'), 'Waiting on customer', 'wait'],
    ];
    for (const [work, text, tone] of table) {
      expect(tagText(work, 'en', 'Asia/Qatar'), work.tag.code).toBe(text);
      expect(tagTone(work.tag.whose), work.tag.code).toBe(tone);
      if (work.tag.whose === 'you') expect(tagText(work, 'en', 'Asia/Qatar').startsWith('Needs you')).toBe(true);
    }
    for (const [code, words] of Object.entries(TAG_WORDS)) expect(words.startsWith('Needs you'), code).toBe(code.startsWith('needs_') || ['no_partner_reply', 'no_prices', 'approval_back', 'quotation_lapsing', 'customer_answered', 'colleague_replied', 'unassigned'].includes(code));
  });
  it('the tag comes from the work only: a row\'s mail being opened or marked read asks nothing (the RFQ ids are the same)', () => {
    const m = (id: string, rfq: string | null, read: boolean) => ({ id, read, rfq: rfq ? { id: rfq, reference: 'R', state: 'open', role: 'customer' as const } : undefined });
    const before = [m('a', 'r1', false), m('b', null, false), m('c', 'r1', false), m('d', 'r2', true)];
    const have = new Map<string, RfqWork>([['r1', w('needs_check', 'you')]]);
    expect(missingWorkIds(before, have)).toEqual(['r2']);
    expect(workIdsOf(before)).toEqual(['r1', 'r2']);   // ordinary mail (b) has no tag and is never asked for
    const after = before.map((x) => ({ ...x, read: true }));
    expect(missingWorkIds(after, have)).toEqual(missingWorkIds(before, have));
    have.set('r2', w('won', 'done'));
    expect(missingWorkIds(after, have)).toEqual([]);
  });
  it('the work answer is read in the shapes the server may give, and anything else is ignored', () => {
    const one = w('needs_check', 'you');
    expect([...parseWork({ work: { r1: one } }).keys()]).toEqual(['r1']);
    expect([...parseWork({ items: [{ rfqId: 'r1', work: one }, { rfqId: 'r2', work: { nope: 1 } }] }).keys()]).toEqual(['r1']);
    expect([...parseWork({ r1: one }).keys()]).toEqual(['r1']);
    expect(parseWork(null).size).toBe(0);
    expect(parseWork('x').size).toBe(0);
  });
  it('the screen asks for tags in the list effect, on Refresh, on the 60 s timer and after the pane moved the work: never from opening, the body shown or a mark', () => {
    const view = code('components/features/inbox/InboxView.tsx');
    const body = (from: string, to: string) => view.slice(view.indexOf(from), view.indexOf(to, view.indexOf(from) + from.length));
    for (const [from, to] of [['const onBodyShown', 'const open ='], ['const open = (s: Selected)', 'const back ='], ['async function change(', 'const onBodyShown'], ['const patch = (', 'async function change(']] as const) {
      const part = body(from, to);
      expect(part.length, from).toBeGreaterThan(20);
      expect(/askWork|refreshTags|countNeedsMe|\/inbox\/work|\/inbox\/rfqs/.test(part), from).toBe(false);
    }
    expect(view.split('/inbox/work?').length - 1).toBe(1);
    // the tag is drawn on RFQ rows only (a bunch row and a smart-folder row), never on an ordinary mail row
    expect(view.split('{rowTag(').length - 1).toBe(2);
    const bunchPart = body("{r.kind === 'bunch' && (", "{r.kind === 'mail' && r.m.dismissed");
    expect(bunchPart).toContain('rowTag(work.get(r.rfq.id))');
  });
});

describe('round 3.2: "Needs me" and the smart folders (decisions 62 and 63)', () => {
  const w = (whose: RfqWork['tag']['whose'], folder: RfqWork['folder']): RfqWork => ({ step: 'compare', tag: { whose, code: 'x', params: {} }, needsMe: whose === 'you', folder });
  it('the smart folders are, in order: Needs me, Waiting on partners, Waiting on customer', () => {
    expect([...SMART_FOLDERS]).toEqual(['needs_me', 'waiting_partners', 'waiting_customer']);
    expect(SMART_FOLDERS.map((f) => SMART_WORDS[f])).toEqual(['Needs me', 'Waiting on partners', 'Waiting on customer']);
  });
  it('an RFQ sits in the folder of its work; "Needs you" is always Needs me; other work is in none', () => {
    expect(smartFolderOf(w('you', 'needs_me'))).toBe('needs_me');
    expect(smartFolderOf(w('you', 'other'))).toBe('needs_me');
    expect(smartFolderOf(w('partners', 'waiting_partners'))).toBe('waiting_partners');
    expect(smartFolderOf(w('customer', 'waiting_customer'))).toBe('waiting_customer');
    expect(smartFolderOf(w('done', 'won'))).toBe('won');
    expect(smartFolderOf(w('nobody', 'passed_on'))).toBe('passed_on');
    expect(smartFolderOf(w('colleague', 'other'))).toBeNull();
  });
  it('a folder is asked by name and paged; the next page goes below and no RFQ is listed twice', () => {
    expect(rfqsQuery('needs_me').toString()).toBe('folder=needs_me');
    expect(rfqsQuery('won', 'c1').toString()).toBe('folder=won&cursor=c1');
    const row = (id: string) => ({ rfqId: id, reference: id, customer: null, work: w('you', 'needs_me'), latestMail: null });
    expect(mergeSmart([row('a'), row('b')], [row('b'), row('c')]).map((x) => x.rfqId)).toEqual(['a', 'b', 'c']);
  });
  it('an RFQ with no mail opens its pane alone; one with mail (even in another mailbox) shows its conversation', () => {
    expect(noMail({ latestMail: null, mails: 0 })).toBe(true);
    expect(noMail({})).toBe(true);
    expect(noMail({ latestMail: null, mails: 2 })).toBe(false);
    expect(noMail({ latestMail: { mailboxId: 'm', messageId: 'x' }, mails: 1 })).toBe(false);
  });
  it('/inbox?folder=<smart folder> opens that smart folder; anything else opens none', () => {
    for (const f of SMART_FOLDERS) expect(parseSmartFolder(f)).toBe(f);
    expect(parseSmartFolder(['passed_on'])).toBeNull();
    expect(parseSmartFolder('won')).toBeNull();
    expect(parseSmartFolder('possible')).toBeNull();
    expect(parseSmartFolder(undefined)).toBeNull();
  });
  it('"Needs me" is in the Filter menu beside Unread and Flagged, a chip near the list head, and the first smart folder; the "To do" tab is gone', () => {
    const view = code('components/features/inbox/InboxView.tsx');
    expect(view).toContain("testId: 'filter-needs-me'");
    expect(view).toContain("f === 'flagged' ? [e, { id: 'needs_me'");
    expect(view).toContain('data-testid="needs-me-chip"');
    expect(view).not.toMatch(/tab-todo|todo-list|\/inbox\/todo|loadTodo/);
    const pane = code('components/features/inbox/FolderPane.tsx');
    expect(pane.indexOf('smart-folders')).toBeGreaterThan(-1);
    expect(pane.indexOf('smart-folders')).toBeLessThan(pane.indexOf('data-testid="favorites"'));
    expect(pane).toContain('data-testid={`smart-${sf}`}');
    expect(pane).toContain('data-testid={`smart-count-${sf}`}');
  });
});

describe('round 3.2: the deep link of the pane (/inbox?rfq=<id>&step=<step>)', () => {
  const id = '3f2b8c1e-9a4d-4c2b-8e1f-0a1b2c3d4e5f';
  it('an RFQ id and a known step are read; a bad id is ignored; an unknown step means "the next step"', () => {
    expect(parseDeepLink({ rfq: id, step: 'compare' })).toEqual({ rfqId: id, step: 'compare' });
    expect(parseDeepLink({ rfq: id.toUpperCase() })).toEqual({ rfqId: id, step: null });
    expect(parseDeepLink({ rfq: id, step: 'delete_everything' })).toEqual({ rfqId: id, step: null });
    expect(parseDeepLink({ rfq: [id, 'x'], step: ['won_booking'] })).toEqual({ rfqId: id, step: 'won_booking' });
    expect(parseDeepLink({ rfq: 'R-2026-0001' })).toBeNull();
    expect(parseDeepLink({})).toBeNull();
    for (const s of WORK_STEPS) expect(parseDeepLink({ rfq: id, step: s })?.step).toBe(s);
    expect(paneHref(id, 'compare')).toBe(`/inbox?rfq=${id}&step=compare`);
    expect(paneHref(id)).toBe(`/inbox?rfq=${id}`);
  });
  it('the deep link opens the RFQ as a bunch with no opened mail (nothing is marked read) and never changes the address', () => {
    const view = code('components/features/inbox/InboxView.tsx');
    const part = view.slice(view.indexOf('const deepKey'), view.indexOf('}, [deepKey'));
    expect(part).toContain("latest: null");
    expect(/change\(|act\(|json\('POST'|router|history/.test(part)).toBe(false);
  });
});
