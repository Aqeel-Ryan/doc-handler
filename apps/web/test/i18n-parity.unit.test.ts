import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
// @ts-expect-error a plain .mjs tool without types
import { scan } from '../../../tools/dev/i18n-scan.mjs';
import { AR } from '../lib/ar-strings';
import { dict } from '../lib/i18n';
import { norm, translate } from '../lib/tr';
import { SERVER_LABELS } from '../lib/server-strings';

/**
 * Every piece of interface text has both languages (brief section 8 and rule 4). Two systems: the older dictionary (lib/i18n.ts, keys) must have the same keys in English and Arabic; the
 * text written in the components (<T>…</T>, tr('…')) is keyed by its English source and must have an Arabic entry in lib/ar-strings.ts, with the same placeholders, and no entry may be left
 * over. A string that is the same in both languages must be named here on purpose.
 */
const SAME_ON_PURPOSE = new Set(['40HC', 'AE', 'AIR', 'Al Noor Freight WLL', 'English', 'FCL', 'FTL', 'Google', 'LCL', 'LTL', 'MMSI', 'Microsoft', 'Outlook', 'SSL/TLS', 'STARTTLS', 'Telegram', 'UN/LOCODE', 'UTC', 'UTC ·', 'WhatsApp', 'email@company.com', 'name@yourcompany.com', '· IMO', 'العربية']);
const placeholders = (s: string) => (s.match(/\{[A-Za-z0-9_]+\}/g) ?? []).sort().join(',');
/** "problem{v1}": a plural suffix glued to an English word has no Arabic counterpart (translate() drops it). */
const placeholdersEn = (s: string) => placeholders(s.replace(/(?<=[A-Za-z])\{v\d+\}/g, ''));
const { keys, problems } = scan();

describe('the dictionary (keys): English and Arabic have the same keys, filled in', () => {
  it('same keys, no empty value, Arabic text in the Arabic one', () => {
    expect(Object.keys(dict.ar).sort()).toEqual(Object.keys(dict.en).sort());
    const empty = Object.entries(dict.ar).filter(([, v]) => !String(v).trim()).map(([k]) => k);
    expect(empty).toEqual([]);
  });
  it('the same placeholders in both', () => {
    const bad = Object.keys(dict.en).filter((k) => placeholders((dict.en as Record<string, string>)[k]!) !== placeholders((dict.ar as Record<string, string>)[k]!));
    expect(bad).toEqual([]);
  });
});

describe('the text in the components (<T> and tr): every string has Arabic', () => {
  it('every <T> holds plain text and every tr() takes a literal', () => { expect(problems).toEqual([]); });
  it('no string in the source is missing from lib/ar-strings.ts', () => {
    expect([...keys.keys()].filter((k) => !(k in AR)).sort()).toEqual([]);
  });
  it('no entry in lib/ar-strings.ts is unused (the table does not collect dead text)', () => {
    expect(Object.keys(AR).filter((k) => !keys.has(k)).sort()).toEqual([]);
  });
  it('each Arabic entry is Arabic (or on the short list of things that stay as they are), with the same placeholders', () => {
    const notArabic = Object.entries(AR).filter(([en, ar]) => !/[؀-ۿ]/.test(ar) && !SAME_ON_PURPOSE.has(en)).map(([en]) => en);
    expect(notArabic).toEqual([]);
    const sameButNotListed = Object.entries(AR).filter(([en, ar]) => en === ar && !SAME_ON_PURPOSE.has(en)).map(([en]) => en);
    expect(sameButNotListed).toEqual([]);
    const ph = Object.entries(AR).filter(([en, ar]) => placeholdersEn(en) !== placeholders(ar) && placeholders(en) !== placeholders(ar)).map(([en]) => en);
    expect(ph).toEqual([]);
  });
});

describe('translate()', () => {
  it('English is the text with its spaces tidied; Arabic is the entry; a missing entry shows the English', () => {
    expect(translate('Take   it', 'en')).toBe('Take it');
    // One space at an end survives: it is how a fragment (" · due {date}") is glued to the text before it.
    expect(translate('  Take   it ', 'en')).toBe(' Take it ');
    expect(translate(' Close', 'ar')).toBe(' ' + AR['Close']);
    expect(translate('Close', 'ar')).toBe(AR['Close']);
    expect(translate('A sentence nobody translated yet', 'ar')).toBe('A sentence nobody translated yet');
    expect(norm('a\n   b')).toBe('a b');
  });
  it('fills placeholders in both languages, and drops a plural "s" in Arabic', () => {
    expect(translate('Archive {reference}?', 'en', { reference: 'SH-1' })).toBe('Archive SH-1?');
    expect(translate('Archive {reference}?', 'ar', { reference: 'SH-1' })).toBe('أرشفة SH-1؟');
    expect(translate('{documents} document{v1}', 'en', { documents: 3, v1: 's' })).toBe('3 documents');
    expect(translate('{documents} document{v1}', 'ar', { documents: 3, v1: 's' })).toBe('3 مستند');
    expect(translate('Archive {reference}?', 'ar', { reference: null })).toBe('أرشفة ؟');
  });
});

describe('catalogue text the API sends in English (module homes, departments, stages, roles)', () => {
  it('lib/server-strings.ts is exactly what the API sources hold (run pnpm server-strings:generate after changing one), and every entry has Arabic', async () => {
    const before = fs.readFileSync('apps/web/lib/server-strings.ts', 'utf8');
    const { execFileSync } = await import('node:child_process');
    execFileSync(process.execPath, ['tools/dev/server-strings-write.mjs'], { stdio: 'pipe' });
    const after = fs.readFileSync('apps/web/lib/server-strings.ts', 'utf8');
    expect(after).toBe(before);
    expect(SERVER_LABELS.length).toBeGreaterThan(100);
    for (const l of SERVER_LABELS) expect(AR[norm(l)], `no Arabic for “${l}”`).toBeTruthy();
  });
});
