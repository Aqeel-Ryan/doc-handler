import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { AR } from '../lib/ar-strings';
import { norm, translate } from '../lib/tr';
import { SERVER_LABELS } from '../lib/server-strings';
import { scan } from './i18n-scan';

/** Every piece of interface text has both languages. The text written in the components (<T>…</T>, tr('…'), uiText('…')) is keyed by its English source and must have an Arabic entry, with the same placeholders, and no entry may be left over. */
const web = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SAME_ON_PURPOSE = new Set(['English', 'العربية', 'IMAP', 'Google', 'Microsoft', 'SSL/TLS', 'STARTTLS', 'MARSA', 'SPOT', 'MARSA Spot', 'name@yourcompany.com', 'rfq@yourcompany.com', 'yourcompany.com', 'imap.example.com', 'smtp.example.com', '{n|day}', '{n|hour}', '{n|mail}', '{n|rfq}']);
const placeholders = (s: string) => (s.match(/\{[A-Za-z0-9_]+(?:\|[a-z]+)?\}/g) ?? []).sort().join(',');
const { keys, problems } = scan(web);

describe('the text in the components: every string has Arabic', () => {
  it('every <T> holds plain text and every tr() / uiText() takes a literal', () => { expect(problems).toEqual([]); });
  it('no string in the source is missing from lib/ar-strings.ts', () => { expect([...keys.keys()].filter((k) => !(k in AR)).sort()).toEqual([]); });
  it('no entry in lib/ar-strings.ts is unused', () => { expect(Object.keys(AR).filter((k) => !keys.has(k)).sort()).toEqual([]); });
  it('each Arabic entry is Arabic (or on the short list of things that stay as they are), with the same placeholders', () => {
    expect(Object.entries(AR).filter(([en, ar]) => !/[؀-ۿ]/.test(ar) && !SAME_ON_PURPOSE.has(en)).map(([en]) => en)).toEqual([]);
    expect(Object.entries(AR).filter(([en, ar]) => en === ar && !SAME_ON_PURPOSE.has(en)).map(([en]) => en)).toEqual([]);
    expect(Object.entries(AR).filter(([en, ar]) => placeholders(en) !== placeholders(ar)).map(([en]) => en)).toEqual([]);
  });
  it('the messages the API sends all have Arabic', () => {
    expect(SERVER_LABELS.length).toBeGreaterThan(0);
    for (const l of SERVER_LABELS) expect(AR[norm(l)], l).toBeTruthy();
  });
});

describe('translate()', () => {
  it('English is the text tidied; Arabic is the entry; a missing entry shows the English', () => {
    expect(translate('Sign   in', 'en')).toBe('Sign in');
    expect(translate('Sign in', 'ar')).toBe(AR['Sign in']);
    expect(translate('A sentence nobody translated yet', 'ar')).toBe('A sentence nobody translated yet');
    expect(norm('a\n   b')).toBe('a b');
  });
  it('a counted noun marker agrees in both languages ({n|day})', () => {
    expect(translate('{n|day}', 'en', { n: 1 })).toBe('1 day');
    expect(translate('{n|day}', 'en', { n: 28 })).toBe('28 days');
    expect(translate('{n|day}', 'ar', { n: 1 })).toBe('يوم واحد');
    expect(translate('{n|day}', 'ar', { n: 2 })).toBe('يومين');
    expect(translate('{n|day}', 'ar', { n: 5 })).toBe('5 أيام');
    expect(translate('{n|day}', 'ar', { n: 28 })).toBe('28 يومًا');
    expect(translate('{ref}: {partner} has not answered after {n|reminder}. Please call.', 'en', { ref: 'R1', partner: 'P', n: 1 })).toBe('R1: P has not answered after 1 reminder. Please call.');
  });
  it('fills placeholders in both languages', () => {
    expect(translate('Needs me ({n})', 'en', { n: 3 })).toBe('Needs me (3)');
    expect(translate('Needs me ({n})', 'ar', { n: 3 })).toBe('يحتاجني (3)');
  });
});
