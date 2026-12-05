import { describe, expect, it } from 'vitest';
import { greetingName, pickDraftLanguage } from '../src/draft-words.ts';

describe('greetingName: the person by name, else the company, never an address', () => {
  it('the contact\'s own name first, then the company', () => {
    expect(greetingName('Mona Saleh', 'Gulf Bridge')).toBe('Mona Saleh');
    expect(greetingName(null, 'Gulf Bridge')).toBe('Gulf Bridge');
    expect(greetingName('  ', 'Gulf Bridge')).toBe('Gulf Bridge');
    expect(greetingName('منى صالح', 'الخليج')).toBe('منى صالح');
  });
  it('a contact saved under their email address is not a name; with nothing usable the greeting has no name', () => {
    expect(greetingName('mona@gulfbridge.test', 'Gulf Bridge')).toBe('Gulf Bridge');
    expect(greetingName('mona@gulfbridge.test', null)).toBe('');
    expect(greetingName('12345', null)).toBe('');
    expect(greetingName(undefined, undefined)).toBe('');
    expect(greetingName('x'.repeat(200), null)).toBe('');
  });
});

describe('pickDraftLanguage: English, Arabic, both, and unknown (English, the safe default)', () => {
  it('what a person recorded on the customer wins (Arabic or both)', () => {
    expect(pickDraftLanguage({ customerLanguage: 'ar', habit: 'en', mailIsArabic: false })).toBe('ar');
    expect(pickDraftLanguage({ customerLanguage: 'both', habit: null, mailIsArabic: false })).toBe('both');
  });
  it('else the customer\'s habit (3 earlier RFQs), else the language of their mail, else English', () => {
    expect(pickDraftLanguage({ customerLanguage: 'en', habit: 'ar', mailIsArabic: false })).toBe('ar');
    expect(pickDraftLanguage({ customerLanguage: 'en', habit: 'both', mailIsArabic: false })).toBe('both');
    expect(pickDraftLanguage({ customerLanguage: 'en', habit: null, mailIsArabic: true })).toBe('ar');
    expect(pickDraftLanguage({ customerLanguage: 'en', habit: null, mailIsArabic: false })).toBe('en');
    expect(pickDraftLanguage({ customerLanguage: null, habit: null, mailIsArabic: null })).toBe('en');   // unknown
  });
});
