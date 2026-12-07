import { describe, expect, it } from 'vitest';
import { ForbiddenMailboxWrite } from '../src/google.ts';
import { assertImapCommandAllowed } from '../src/imap.ts';
import { GrantError, requireManageGrant } from '../src/grant.ts';
import { Gmail, type GoogleConfig } from '../src/google.ts';
import { Outlook, type MicrosoftConfig } from '../src/microsoft.ts';

/** The doors that keep reading from changing a mailbox (decision 31). The per-provider behaviour is in inbox-read-state.db.test.ts. */
describe('IMAP: reading opens read-only and fetches with PEEK; a change is possible only for a client opened for it', () => {
  const read = ['EXAMINE "INBOX"', 'STATUS "INBOX" (MESSAGES UNSEEN)', 'UID SEARCH UID 1:50', 'UID SEARCH OR OR SUBJECT "x" FROM "x" BODY "x"',
    'UID FETCH 5 (UID FLAGS INTERNALDATE RFC822.SIZE BODY.PEEK[HEADER.FIELDS (FROM TO CC SUBJECT DATE MESSAGE-ID IN-REPLY-TO REFERENCES CONTENT-TYPE CONTENT-TRANSFER-ENCODING MIME-VERSION)] BODY.PEEK[TEXT]<0.1500>)',
    'UID FETCH 5 (UID FLAGS INTERNALDATE RFC822.SIZE BODY.PEEK[])', 'UID SORT (REVERSE ARRIVAL) UTF-8 ALL', 'UID SORT (SUBJECT) UTF-8 UNSEEN FROM "x"'];
  it('allows the reads', () => { for (const c of read) expect(() => assertImapCommandAllowed(c, { loggedIn: true })).not.toThrow(); });

  const changes = ['SELECT "INBOX"', 'UID STORE 5 +FLAGS.SILENT (\\Seen)', 'UID STORE 5 -FLAGS.SILENT (\\Flagged)', 'UID MOVE 5 "Archive"', 'UID COPY 5 "Archive"', 'UID STORE 5 +FLAGS.SILENT (\\Deleted)', 'UID EXPUNGE 5',
    'UID MOVE 5 "Trash"', 'CREATE "Projects"', 'CREATE "Projects/2026"', 'RENAME "Projects" "Jobs"', 'DELETE "Projects"'];
  it('refuses every change from a client not opened for it', () => { for (const c of changes) expect(() => assertImapCommandAllowed(c, { loggedIn: true }), c).toThrow(ForbiddenMailboxWrite); });
  it('allows exactly those changes for a client opened for them', () => { for (const c of changes) expect(() => assertImapCommandAllowed(c, { loggedIn: true, mayManage: true }), c).not.toThrow(); });
  it('even then refuses the dangerous forms: a bare or ranged STORE, a plain EXPUNGE, DELETE or RENAME of INBOX, a wildcard folder, a bare BODY[] fetch, other flags, a range', () => {
    for (const c of ['STORE 1:* +FLAGS (\\Deleted)', 'UID STORE 1:* +FLAGS (\\Deleted)', 'UID STORE 5 FLAGS (\\Seen)', 'UID STORE 5 +FLAGS (\\Answered)', 'UID STORE 5 +FLAGS (\\Seen \\Deleted)', 'EXPUNGE', 'UID EXPUNGE 1:*', 'UID EXPUNGE 5,6', 'DELETE "INBOX"',
      'UID MOVE 1:* "Trash"', 'UID FETCH 5 (BODY[])', 'UID FETCH 5 (RFC822)', 'UID FETCH 5 (BODY[TEXT])', 'DELETE "inbox"', 'RENAME "INBOX" "Old"', 'RENAME "a" "INBOX"', 'CREATE "a" "b"',
      'DELETE "a" "b"', 'CREATE "*"', 'DELETE "%"', 'RENAME "a"', 'CREATE']) {
      expect(() => assertImapCommandAllowed(c, { loggedIn: true, mayManage: true }), c).toThrow(ForbiddenMailboxWrite);
    }
  });
});

describe('Graph and Gmail: a change needs a grant a person\'s click makes, and goes only to the whitelisted calls', () => {
  const g: GoogleConfig = { clientId: 'c', clientSecret: 's', redirectUri: 'x', authUrl: 'x', tokenUrl: 'x', revokeUrl: 'x', apiBase: 'http://127.0.0.1:1' };
  const m: MicrosoftConfig = { clientId: 'c', clientSecret: 's', redirectUri: 'x', authUrl: 'x', tokenUrl: 'x', apiBase: 'http://127.0.0.1:1' };
  const tokens = { access_token: 'a', refresh_token: 'r', expires_at: Date.now() + 3_600_000, scope: '' };
  it('no grant: refused before any request', async () => {
    await expect(new Gmail(g, tokens, async () => {}).manage({} as never, 'abc', { remove: ['UNREAD'] })).rejects.toBeInstanceOf(GrantError);
    await expect(new Outlook(m, tokens, async () => {}).manage(null as never, { kind: 'read', id: 'x', read: true })).rejects.toBeInstanceOf(GrantError);
    expect(() => requireManageGrant({ kind: 'approval', userId: 'u' })).toThrow(GrantError);
  });
  it('the shared read doors still refuse every write', async () => {
    await expect(new Gmail(g, tokens, async () => {}).attempt('POST', '/gmail/v1/users/me/messages/abc/modify')).rejects.toBeInstanceOf(ForbiddenMailboxWrite);
    await expect(new Outlook(m, tokens, async () => {}).attempt('PATCH', '/v1.0/me/messages/abc')).rejects.toBeInstanceOf(ForbiddenMailboxWrite);
  });
  it('Gmail modify refuses any label but UNREAD, STARRED, INBOX, SPAM and the person\'s own labels; the Trash only through trash/untrash; never a delete for good or a system label\'s name', async () => {
    const grant = { kind: 'user_click' as const, userId: 'u' };
    const gm = new Gmail(g, tokens, async () => {});
    for (const l of ['TRASH', 'SENT', 'DRAFT', 'IMPORTANT', 'CATEGORY_PROMOTIONS', 'CHAT', 'label_1', 'Label_../x']) {
      await expect(gm.manage(grant, 'abc', { add: [l] }), l).rejects.toBeInstanceOf(ForbiddenMailboxWrite);
      await expect(gm.manage(grant, 'abc', { remove: [l] }), l).rejects.toBeInstanceOf(ForbiddenMailboxWrite);
    }
    await expect(gm.manage(grant, '../abc', { add: ['STARRED'] })).rejects.toBeInstanceOf(ForbiddenMailboxWrite);
    await expect(gm.manageTrash(grant, '../x', true)).rejects.toBeInstanceOf(ForbiddenMailboxWrite);
    for (const id of ['INBOX', 'TRASH', 'SENT', 'STARRED']) {
      await expect(gm.manageLabel(grant, { kind: 'rename', id, name: 'x' }), id).rejects.toBeInstanceOf(ForbiddenMailboxWrite);
      await expect(gm.manageLabel(grant, { kind: 'delete', id }), id).rejects.toBeInstanceOf(ForbiddenMailboxWrite);
    }
    await expect(gm.manageLabel(grant, { kind: 'create', name: '' })).rejects.toBeInstanceOf(ForbiddenMailboxWrite);
    await expect(gm.manageTrash({} as never, 'abc', true)).rejects.toBeInstanceOf(GrantError);
    await expect(gm.manageLabel(null as never, { kind: 'create', name: 'x' })).rejects.toBeInstanceOf(GrantError);
  });
  it('Graph: a PATCH of a mail may only set isRead or flag; a folder only its name; ids are checked; no grant, no call', async () => {
    const grant = { kind: 'user_click' as const, userId: 'u' };
    const ol = new Outlook(m, tokens, async () => {});
    await expect(ol.manage(grant, { kind: 'move', id: '../x', destinationId: 'archive' })).rejects.toBeInstanceOf(ForbiddenMailboxWrite);
    await expect(ol.manage(grant, { kind: 'move', id: 'abc', destinationId: '../../me' })).rejects.toBeInstanceOf(ForbiddenMailboxWrite);
    await expect(ol.manage(grant, { kind: 'folder_create', parentId: null, name: '' })).rejects.toBeInstanceOf(ForbiddenMailboxWrite);
    await expect(ol.manage(grant, { kind: 'folder_rename', id: 'abc', name: 'a\nb' })).rejects.toBeInstanceOf(ForbiddenMailboxWrite);
    await expect(ol.manage(grant, { kind: 'delete_message', id: 'abc' } as never)).rejects.toBeInstanceOf(ForbiddenMailboxWrite);
    await expect(ol.manage({} as never, { kind: 'folder_delete', id: 'abc' })).rejects.toBeInstanceOf(GrantError);
  });
});
