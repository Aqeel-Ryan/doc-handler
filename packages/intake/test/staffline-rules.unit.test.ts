// The staff line's pure rules (round 4.4; decision 67): who may link, the one-time code, the person's own words (STOP, START, UNLINK), our buttons, the 24-hour window, the limits and the date forms.
import { describe, expect, it } from 'vitest';
import { approvalShowId, commandOf, limitState, linkCodeHash, mayLink, newLinkCode, parseLinkCode, parseStaffButton, PER_DAY, PER_HOUR, pressButtonId, staffDate, windowOpen } from '../src/staffline/index.ts';

describe('who may link (decision 67; "The Admin has no staff line")', () => {
  it('a coordinator, an Owner marked also a coordinator, and a Manager while Managers are on; never a plain Owner or the Admin; never someone deactivated', () => {
    expect(mayLink({ role: 'coordinator', managersEnabled: false })).toBe(true);
    expect(mayLink({ role: 'owner', alsoCoordinator: true, managersEnabled: false })).toBe(true);
    expect(mayLink({ role: 'manager', managersEnabled: true })).toBe(true);
    expect(mayLink({ role: 'manager', managersEnabled: false })).toBe(false);
    expect(mayLink({ role: 'owner', managersEnabled: true })).toBe(false);
    expect(mayLink({ role: 'admin', managersEnabled: true })).toBe(false);
    expect(mayLink({ role: 'admin', alsoCoordinator: true, managersEnabled: true })).toBe(false);
    expect(mayLink({ role: 'coordinator', status: 'deactivated', managersEnabled: true })).toBe(false);
  });
});

describe('the one-time code', () => {
  it('is ABCD-EFGH from an alphabet with no look-alikes; typed in any of the usual ways it reads the same; anything else is not a code', () => {
    for (let i = 0; i < 50; i++) { const c = newLinkCode(); expect(c).toMatch(/^[A-HJKMNP-Z2-9]{4}-[A-HJKMNP-Z2-9]{4}$/); expect(parseLinkCode(c)).toBe(c); }
    expect(parseLinkCode('link abcd-efgh')).toBe('ABCD-EFGH');
    expect(parseLinkCode('ABCD EFGH')).toBe('ABCD-EFGH');
    expect(parseLinkCode('abcdefgh')).toBe('ABCD-EFGH');
    for (const t of ['hello', 'what needs me today', 'ABCD-EFG', 'ABCD-EFGH please', 'ABC0-EFGH', '', null]) expect(parseLinkCode(t as string), String(t)).toBeNull();
    // an already linked number (strict): only "link ..." or 4+4 with a dash or a space is a code; a plain word is a question
    expect(parseLinkCode('TRANSFER')).toBe('TRAN-SFER');
    expect(parseLinkCode('TRANSFER', { strict: true })).toBeNull();
    expect(parseLinkCode('LINK ABCDEFGH', { strict: true })).toBe('ABCD-EFGH');
    expect(parseLinkCode('ABCD-EFGH', { strict: true })).toBe('ABCD-EFGH');
    expect(parseLinkCode('abcd efgh', { strict: true })).toBe('ABCD-EFGH');
    expect(linkCodeHash('ABCD-EFGH')).toMatch(/^[0-9a-f]{64}$/);
    expect(linkCodeHash('abcd-efgh')).toBe(linkCodeHash('ABCD-EFGH'));
  });
});

describe('the person\'s own words', () => {
  it('STOP, START and UNLINK are the whole message, any case; English and Arabic', () => {
    expect(commandOf('STOP')).toBe('stop');
    expect(commandOf(' stop. ')).toBe('stop');
    expect(commandOf('إيقاف')).toBe('stop');
    expect(commandOf('Start')).toBe('start');
    expect(commandOf('unlink')).toBe('unlink');
    expect(commandOf('إلغاء الربط')).toBe('unlink');
    expect(commandOf('please stop the RFQ')).toBeNull();
    expect(commandOf('what needs me')).toBeNull();
  });
});

describe('our buttons', () => {
  it('a press names one row and a verb; the approval quick reply only SHOWS a request', () => {
    const id = '11111111-2222-3333-4444-555555555555';
    expect(parseStaffButton(pressButtonId(id, 'confirm'))).toEqual({ kind: 'press', pressId: id, verb: 'confirm' });
    expect(parseStaffButton(pressButtonId(id, 'approve'))).toEqual({ kind: 'press', pressId: id, verb: 'approve' });
    expect(parseStaffButton(approvalShowId(id))).toEqual({ kind: 'show', requestId: id });
    for (const x of [`approval:${id}:approve`, `card:${id}:abc`, `quote:${id}:1:abcdefabcdef:accept`, `press:${id}:send`, '', null]) expect(parseStaffButton(x as string), String(x)).toBeNull();
  });
});

describe('the window, the limits and the dates', () => {
  it('the window is 24 hours from the person\'s last message', () => {
    const now = new Date('2026-12-08T10:00:00Z');
    expect(windowOpen(new Date('2026-12-07T10:30:00Z'), now)).toBe(true);
    expect(windowOpen(new Date('2026-12-07T09:59:00Z'), now)).toBe(false);
    expect(windowOpen(null, now)).toBe(false);
  });
  it('6 an hour and 30 a day; past either, ONE more-updates message (once an hour; once after the day is full)', () => {
    expect(PER_HOUR).toBe(6); expect(PER_DAY).toBe(30);
    expect(limitState({ lastHour: 0, today: 0, moreLastHour: 0, moreAfterDayFull: 0, waiting: 3 })).toEqual({ send: 3, more: false });
    expect(limitState({ lastHour: 0, today: 0, moreLastHour: 0, moreAfterDayFull: 0, waiting: 10 })).toEqual({ send: 6, more: true });
    expect(limitState({ lastHour: 6, today: 6, moreLastHour: 1, moreAfterDayFull: 0, waiting: 4 })).toEqual({ send: 0, more: false });
    expect(limitState({ lastHour: 6, today: 6, moreLastHour: 0, moreAfterDayFull: 0, waiting: 4 })).toEqual({ send: 0, more: true });
    expect(limitState({ lastHour: 0, today: 28, moreLastHour: 0, moreAfterDayFull: 0, waiting: 5 })).toEqual({ send: 2, more: true });
    expect(limitState({ lastHour: 0, today: 30, moreLastHour: 0, moreAfterDayFull: 1, waiting: 5 })).toEqual({ send: 0, more: false });
  });
  it('the date forms a template may carry', () => {
    expect(staffDate('2026-12-08T07:42:00Z', 'Asia/Qatar', true)).toBe('8 Dec 2026 10:42');
    expect(staffDate('2026-12-07T21:30:00Z', 'Asia/Qatar')).toBe('8 Dec 2026');
  });
});
