import { describe, expect, it } from 'vitest';
import { allotFromRecipients, allotOf, parseAllot, type AllotUser } from '../src/index.ts';

const users: AllotUser[] = [
  { id: 'u-sara', email: 'sara@marsa.example', name: 'Sara Khan', handle: 'sk' },
  { id: 'u-omar', email: 'omar@marsa.example', name: 'Omar Haddad' },
  { id: 'u-ali1', email: 'ali.n@marsa.example', name: 'Ali Nasser' },
  { id: 'u-ali2', email: 'ali.k@marsa.example', name: 'Ali Karim' },
  { id: 'u-gone', email: 'gone@marsa.example', name: 'Gone Person', active: false },
];

describe('an allot line on the first line of the new text', () => {
  it('by email', () => {
    expect(parseAllot('allotted to: sara@marsa.example\n\nPlease quote ...', users, true)).toEqual({ status: 'matched', userId: 'u-sara', by: 'email' });
  });
  it('by display name, full or first, any case', () => {
    expect(parseAllot('allot: Omar Haddad', users, true)).toEqual({ status: 'matched', userId: 'u-omar', by: 'name' });
    expect(parseAllot('ALLOT: omar', users, true)).toEqual({ status: 'matched', userId: 'u-omar', by: 'name' });
    expect(parseAllot('Allot to Sara\nhello', users, true)).toEqual({ status: 'matched', userId: 'u-sara', by: 'name' });
  });
  it('by handle, with @ or an allot word', () => {
    expect(parseAllot('@sk please quote', users, true)).toEqual({ status: 'matched', userId: 'u-sara', by: 'handle' });
    expect(parseAllot('allot: sk', users, true)).toEqual({ status: 'matched', userId: 'u-sara', by: 'handle' });
    expect(parseAllot('@omar', users, true)).toMatchObject({ status: 'matched', userId: 'u-omar' });
  });
  it('a name that matches nobody is not matched', () => {
    expect(parseAllot('allot: nadia', users, true)).toEqual({ status: 'unknown', written: 'nadia' });
    expect(parseAllot('allot: nadia@marsa.example', users, true)).toEqual({ status: 'unknown', written: 'nadia@marsa.example' });
    expect(parseAllot('allot: gone', users, true).status).toBe('unknown'); // inactive
  });
  it('a name that matches two people is not matched', () => {
    expect(parseAllot('allot: ali', users, true)).toEqual({ status: 'ambiguous', written: 'ali', candidates: ['u-ali1', 'u-ali2'] });
    expect(parseAllot('allot: Ali Karim', users, true)).toMatchObject({ status: 'matched', userId: 'u-ali2' });
  });
  it('only the FIRST line counts; no allot line is none', () => {
    expect(parseAllot('Please quote for ABC.\nallot: sara', users, true)).toEqual({ status: 'none' });
    expect(parseAllot('Please quote for ABC', users, true)).toEqual({ status: 'none' });
  });
  it('an outsider\'s allot line is ignored', () => {
    expect(parseAllot('allot: sara@marsa.example', users, false)).toEqual({ status: 'none' });
    expect(allotOf('@omar', ['rfq@marsa.example', 'omar@marsa.example'], [], 'rfq@marsa.example', users, false)).toEqual({ status: 'none' });
  });
  it('quoted history is not the new text', () => {
    expect(parseAllot('> allot: omar\nthanks', users, true)).toEqual({ status: 'none' });
  });
});

describe('a coordinator in To or Cc beside the common mailbox', () => {
  const common = 'rfq@marsa.example';
  it('one coordinator in Cc', () => {
    expect(allotFromRecipients(['rfq@marsa.example'], ['Sara@Marsa.example'], common, users, true)).toEqual({ status: 'matched', userId: 'u-sara', by: 'email' });
    expect(allotFromRecipients(['rfq@marsa.example', 'omar@marsa.example'], [], common, users, true)).toMatchObject({ userId: 'u-omar' });
  });
  it('two coordinators is not a match', () => {
    expect(allotFromRecipients([common, 'omar@marsa.example'], ['sara@marsa.example'], common, users, true)).toMatchObject({ status: 'ambiguous', candidates: ['u-sara', 'u-omar'] });
  });
  it('not beside the common mailbox (it arrived in a personal mailbox), or an outsider sent it: none', () => {
    expect(allotFromRecipients(['sara@marsa.example'], [], common, users, true)).toEqual({ status: 'none' });
    expect(allotFromRecipients([common], ['sara@marsa.example'], common, users, false)).toEqual({ status: 'none' });
    expect(allotFromRecipients([common], ['stranger@other.example'], common, users, true)).toEqual({ status: 'none' });
  });
  it('the allot line comes first, then the recipients', () => {
    expect(allotOf('allot: omar', [common], ['sara@marsa.example'], common, users, true)).toMatchObject({ userId: 'u-omar' });
    expect(allotOf('hello', [common], ['sara@marsa.example'], common, users, true)).toMatchObject({ userId: 'u-sara' });
    expect(allotOf('allot: nadia', [common], ['sara@marsa.example'], common, users, true).status).toBe('unknown'); // a named but unknown person is shown, not overridden
  });
});
