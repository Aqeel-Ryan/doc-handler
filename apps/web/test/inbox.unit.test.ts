import fs from 'node:fs';
import path from 'node:path';
import { NextRequest } from 'next/server';
import { describe, expect, it } from 'vitest';
import { cspHeaders } from '../lib/csp';
import { buildRows, changeLine, RFQ_STATE_WORDS, countryName, daysSince, fileSize, frameDoc, isInvitation, listWhen, mayPoll, mergePage, newOnes, nextHref, MIN_GAP_MS, POLL_MS, POSSIBLE_WORDS, prependNew, senderName, shouldMarkRead, viewableKind, type InboxMessageSummary, type PossibleReason } from '../lib/inbox';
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
    expect(view.split("'read'").length - 1).toBe(2);   // the one call, and the branch of `change` that updates the list
  });
});

describe('nothing about the mail is kept by the browser', () => {
  const files = ['components/features/inbox/InboxView.tsx', 'components/features/inbox/Conversation.tsx', 'components/features/inbox/MailFrame.tsx', 'components/features/inbox/RfqPanel.tsx', 'components/features/inbox/TriageBanner.tsx', 'lib/inbox.ts', 'app/(app)/inbox/page.tsx'];
  it('no localStorage, sessionStorage, IndexedDB, cache API, service worker, cookie or console in the inbox code', () => {
    for (const f of files) expect(/localStorage|sessionStorage|indexedDB|caches\.|serviceWorker|document\.cookie|console\./.test(code(f)), f).toBe(false);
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
  it('a coordinator and an Owner who is also a coordinator land in the inbox; a manager on the board; a plain Owner and the Admin on their own pages', () => {
    expect(homeFor({ role: 'coordinator', alsoCoordinator: false })).toBe('/inbox');
    expect(homeFor({ role: 'owner', alsoCoordinator: true })).toBe('/inbox');
    expect(homeFor({ role: 'manager', alsoCoordinator: false })).toBe('/rfqs');
    expect(homeFor({ role: 'owner', alsoCoordinator: false })).toBe('/reports');
    expect(homeFor({ role: 'admin', alsoCoordinator: false })).toBe('/team');
    expect(readsMail({ role: 'manager', alsoCoordinator: false })).toBe(false);
    expect(readsMail({ role: 'admin', alsoCoordinator: true })).toBe(false);
  });
  it('the rail offers the inbox only to those who read mail, and the board stays in the rail', () => {
    const s = src('components/layout/Sidebar.tsx');
    expect(s).toContain("readsMail(u) && link({ href: '/inbox'");
    expect(s).toContain("href: '/rfqs', label: uiText('RFQs')");
  });
});

describe('the page policy and the attachment policy', () => {
  const at = (p: string) => middleware(new NextRequest(`http://localhost:3110${p}`, { headers: { cookie: 'spot_session=t' } }));
  it('https pictures may load on the inbox page only (the frame\'s own policy refuses them until "Show images")', () => {
    expect(cspHeaders('n', { dev: false, enforceScripts: false, mailImages: true }).enforced).toContain("img-src 'self' data: blob: https:");
    expect(cspHeaders('n', { dev: false, enforceScripts: false }).enforced).toContain("img-src 'self' data: blob:;");
    expect(at('/inbox').headers.get('content-security-policy')).toContain('https:');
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
  it('the Possible RFQs filter shows only marked mail, as a filter and not a group (no bunches in it)', () => {
    const items = [mail('a', { possible: { reason: 'live_sign', strong: true, probablyNot: false } }), mail('b', { rfq: rfq('1') }), mail('c'), mail('d', { possible: { reason: 'other', strong: false, probablyNot: true } })];
    expect(buildRows(items, { possibleOnly: true }).map((r) => r.key)).toEqual(['a', 'd']);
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
  it('the next-step button leads to the RFQ page at the section', () => {
    expect(nextHref({ key: 'review_price', rfqId: 'r1', target: { section: 'compare', anchor: 'cmp-h' } })).toBe('/rfqs/r1#cmp-h');
    expect(nextHref({ key: 'open', rfqId: 'r1', target: { section: 'top', anchor: '' } })).toBe('/rfqs/r1');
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
