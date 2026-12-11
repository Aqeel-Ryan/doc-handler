import { describe, expect, it } from 'vitest';
import { decodeMailboxName, encodeMailboxName } from '../src/imap.ts';
import { gmailQuery, graphListQuery, imapCriteria, sortPage, type InboxMessageSummary } from '../src/inbox/index.ts';

/** How each provider is asked for the list's filters, search fields and order (round 3.1, decision 59). The behaviour against the fakes is in inbox-manage.db.test.ts. */
describe('Microsoft Graph: $filter and $orderby when it can, $search for words; sortedBy says which', () => {
  const q = (o: Parameters<typeof graphListQuery>[0]): Record<string, string | undefined> & { sortedBy: string; pageFilter?: string } => { const r = graphListQuery(o, 25); return { ...Object.fromEntries(r.params), sortedBy: r.sortedBy, pageFilter: r.pageFilter }; };
  it('plain: newest first, ordered by Graph', () => {
    expect(q({})).toMatchObject({ $orderby: 'receivedDateTime desc', sortedBy: 'server' });
    expect(q({}).$filter).toBeUndefined();
  });
  it('a filter with the date order puts a receivedDateTime clause first (Graph refuses an order whose property is not first in the filter)', () => {
    expect(q({ filter: 'unread' })).toMatchObject({ $filter: 'receivedDateTime ge 1900-01-01T00:00:00Z and isRead eq false', $orderby: 'receivedDateTime desc', sortedBy: 'server' });
    expect(q({ filter: 'flagged', dir: 'asc' })).toMatchObject({ $filter: "receivedDateTime ge 1900-01-01T00:00:00Z and flag/flagStatus eq 'flagged'", $orderby: 'receivedDateTime asc' });
    expect(q({ filter: 'has_files', search: { after: '2026-12-01', before: '2026-12-05' } })).toMatchObject({ $filter: 'receivedDateTime ge 2026-12-01T00:00:00Z and receivedDateTime lt 2026-12-06T00:00:00Z and hasAttachments eq true', sortedBy: 'server' });
  });
  it('order by subject or sender: by Graph when there is no filter; with a filter, the page is ordered here', () => {
    expect(q({ sort: 'subject', dir: 'asc' })).toMatchObject({ $orderby: 'subject asc', sortedBy: 'server' });
    expect(q({ sort: 'from' })).toMatchObject({ $orderby: 'from/emailAddress/name desc', sortedBy: 'server' });
    expect(q({ sort: 'subject', filter: 'unread' })).toMatchObject({ $orderby: 'receivedDateTime desc', sortedBy: 'page' });
    expect(q({ sort: 'size' })).toMatchObject({ sortedBy: 'page' });
    expect(q({ sort: 'size' }).$expand).toContain('0x0E08');
  });
  it('words (the box, from, to, subject, to me) go to $search; read and flag are then applied to the page; no quote or backslash gets through', () => {
    const r = q({ q: 'rate "x" \\ y', search: { from: 'amy@x.example', subject: 'Jebel Ali', hasFiles: true, after: '2026-12-01' }, filter: 'unread' });
    expect(r.$search).toBe('"rate x y from:amy@x.example subject:Jebel Ali hasAttachments:true received>=2026-12-01"');
    expect(r).toMatchObject({ sortedBy: 'page', pageFilter: 'unread' });
    expect(r.$filter).toBeUndefined(); expect(r.$orderby).toBeUndefined();
    expect(q({ filter: 'to_me', me: 'me@co.example' }).$search).toBe('"to:me@co.example"');
  });
});

describe('Gmail: its own search words; it cannot order', () => {
  it('filters and fields', () => {
    expect(gmailQuery({ filter: 'unread' })).toBe('is:unread');
    expect(gmailQuery({ filter: 'flagged' })).toBe('is:starred');
    expect(gmailQuery({ filter: 'to_me' })).toBe('to:me');
    expect(gmailQuery({ q: 'rates', filter: 'has_files', search: { from: 'Amy (Buyer)', subject: 'a:b', after: '2026-12-01', before: '2026-12-31' } }))
      .toBe('rates has:attachment from:(Amy Buyer) subject:(a b) after:2026/12/01 before:2027/01/01');
    expect(gmailQuery({})).toBe('');
  });
});

describe('IMAP: SEARCH keys built here; the person\'s words always quoted or a literal', () => {
  it('filters and fields', () => {
    expect(imapCriteria({ filter: 'unread' })).toEqual(['UNSEEN']);
    expect(imapCriteria({ filter: 'flagged', search: { from: 'amy" OR ALL', after: '2026-12-01', before: '2026-12-05' } })).toEqual(['FLAGGED', 'FROM "amy\\" OR ALL"', 'SINCE 1-Dec-2026', 'BEFORE 6-Dec-2026']);
    expect(imapCriteria({ filter: 'to_me', me: 'me@co.example' })).toEqual(['TO "me@co.example"']);
    expect(imapCriteria({ filter: 'has_files' })).toEqual(['HEADER Content-Type "multipart/mixed"']);
    const ar = imapCriteria({ search: { subject: 'شحن' } });
    expect(ar[0]).toBe('SUBJECT');
    expect(Buffer.isBuffer(ar[1])).toBe(true);
    expect(imapCriteria({ q: 'rates' })).toEqual(['OR OR SUBJECT "rates" FROM "rates" BODY "rates"']);
  });
  it('folder names travel as modified UTF-7 and come back as they were', () => {
    for (const n of ['Projects', 'Bills & Co', 'شحنات', 'Ünïcode 2026', '日本']) expect(decodeMailboxName(encodeMailboxName(n))).toBe(n);
    expect(encodeMailboxName('Bills & Co')).toBe('Bills &- Co');
    expect(encodeMailboxName('Entwürfe')).toBe('Entw&APw-rfe');   // RFC 3501's own example
    expect(/^[\x20-\x7e]+$/.test(encodeMailboxName('شحنات'))).toBe(true);
  });
});

describe('a page ordered here', () => {
  const m = (subject: string, from: string, at: string, size: number): InboxMessageSummary => ({ id: subject, threadId: null, folderId: null, subject, from: { name: from, address: `${from}@x` }, preview: '', receivedAt: at, hasAttachments: false, read: true, flagged: false, size });
  const page = [m('Re: Beta', 'zed', '2026-12-03', 10), m('alpha', 'Amy', '2026-12-01', 30), m('Gamma', 'bob', '2026-12-02', 20)];
  it('by subject (ignoring Re:), sender, size and date, both ways', () => {
    expect(sortPage(page, 'subject', 'asc').map((x) => x.subject)).toEqual(['alpha', 'Re: Beta', 'Gamma']);
    expect(sortPage(page, 'from', 'desc').map((x) => x.from!.name)).toEqual(['zed', 'bob', 'Amy']);
    expect(sortPage(page, 'size', 'asc').map((x) => x.size)).toEqual([10, 20, 30]);
    expect(sortPage(page, 'date', 'asc').map((x) => x.receivedAt)).toEqual(['2026-12-01', '2026-12-02', '2026-12-03']);
  });
});

describe('Outlook folder continuation', () => {
  it('passes the OData folder key and skip query back to Graph unchanged', async () => {
    const { GraphPort } = await import('../src/inbox/graph.ts');
    const { vi } = await import('vitest');
    const base = 'https://graph.microsoft.com';
    const next = `${base}/v1.0/me/mailFolders('FolderId==')/messages?$top=25&$skip=25`;
    const readJson = vi.fn().mockResolvedValueOnce({ value: [], '@odata.nextLink': next }).mockResolvedValueOnce({ value: [] });
    const port = new GraphPort({ readJson } as unknown as ConstructorParameters<typeof GraphPort>[0], base);
    const first = await port.list('FolderId==');
    await expect(port.list('OtherFolder', { cursor: first.nextCursor })).rejects.toThrow('bad cursor');
    await port.list('FolderId==', { cursor: first.nextCursor });
    expect(readJson).toHaveBeenLastCalledWith(next);
  });
});
