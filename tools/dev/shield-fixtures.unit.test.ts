// Name shield (decision 28; NAME-SHIELD.md section 9 test 1 and section 16, offline): every synthetic text the evals and replay tests send, shielded with the fixture dictionary,
// holds no full name of the fixture records, no email address, no record's address, local part or domain, no record's phone digits and no international phone number any
// more; every placeholder in it is a kind and a number only (nothing of the identity); and restore gives every name back.
// Round 4.0 (NAME-SHIELD.md "[4.0, 8 Dec]"): also the cargo and partner blind sets; no company with a legal-form word, no domain or URL, no digits after a phone word
// remain; and the ids and amounts of every text are the same before and after shielding (no money figure and no id is ever changed).
// Round 5.0 (NAME-SHIELD.md "[5.0, 9 Dec]"): also the WhatsApp chats; no person's name is left after a sign-off word on the same line; every mustHide string of a chat is gone.
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { FIXTURE_DICTIONARY, FIXTURE_RECORDS } from '../../fixtures/shield/dictionary.ts';
import { CASES as MAIL } from '../../fixtures/mail-cases/index.ts';
import { CASES as MOOD } from '../../fixtures/mood-cases/index.ts';
import { CASES as ANSWERS } from '../../fixtures/answer-cases/index.ts';
import { CASES as PARTNER } from '../../fixtures/partner-cases/index.ts';
import { CASES as FRESH } from '../../fixtures/partner-fresh/index.ts';
import { CASES as HELDOUT } from '../../fixtures/partner-heldout/index.ts';
import { modelRequestText } from '../../fixtures/partner-cases/run.ts';
import { foldKey, restoreDeep, shieldText } from '../../packages/llm/src/index.ts';
import { hasPlaceholderShape, PLACEHOLDER_CLASSES, placeholderExact } from '../../packages/kernel/src/index.ts';

const json = <T>(file: string): T => JSON.parse(fs.readFileSync(path.resolve(import.meta.dirname, '../../fixtures', file), 'utf8')) as T;
const CHATS = json<{ chats: Array<{ id: string; messages: string[]; mustHide?: string[] }> }>('whatsapp-chats/chats.json').chats;
const r = FIXTURE_RECORDS;
const full = [...(r.customers ?? []), ...(r.partners ?? []), ...(r.parties ?? []), ...(r.ownCompany ?? []), ...(r.persons ?? [])].map((x) => foldKey(x.name)).filter((k) => k.length >= 2).map((k) => ` ${k.join(' ')} `);
const addresses = (r.emails ?? []).map((e) => e.address.toLowerCase());
const domains = [...new Set([...addresses.map((a) => a.split('@')[1]!), ...(r.ownDomains ?? [])])].filter((d) => !/^(?:gmail|yahoo|hotmail|outlook)\./.test(d));
const phoneDigits = (r.phones ?? []).map((p) => p.phone.replace(/\D/g, '').slice(-8));
const ISSUED = new RegExp(`^(?:${PLACEHOLDER_CLASSES.join('|')})_\\d{1,3}$`);
const texts: Array<[string, string]> = [
  ...MAIL.map((c) => [`mail ${c.id}`, `From: ${c.fromName ?? ''} <${c.from}>\nSubject: ${c.subject}\n\n${c.body}`] as [string, string]),
  ...MOOD.map((c) => [`mood ${c.id}`, c.mail] as [string, string]),
  ...ANSWERS.map((c) => [`answer ${c.id}`, `${c.subject}\n\n${c.body}`] as [string, string]),
  ...[...PARTNER, ...FRESH, ...HELDOUT].map((c) => [`partner ${c.id}`, modelRequestText(c)] as [string, string]),
  ...json<Array<{ id: string; subject: string; body: string }>>('cargo-blind/cargo-facts-blind-30.json').map((c) => [`cargo-blind ${c.id}`, `Subject: ${c.subject}\n\n${c.body}`] as [string, string]),
  ...json<Array<{ id: string; reply: { subject: string; body: string } }>>('partner-blind/partner-blind-30.json').map((c) => [`partner-blind ${c.id}`, `Subject: ${c.reply.subject}\n\n${c.reply.body}`] as [string, string]),
  // round 5.0: the WhatsApp chats, as the customer line reads them (the messages joined with a newline: evals/whatsapp.eval.ts chatMail)
  ...CHATS.map((c) => [`whatsapp ${c.id}`, c.messages.join('\n')] as [string, string]),
];

// what must not remain (written here on their own, not taken from the shield): a capitalised name before a legal-form word, a domain or URL, digits after a phone word
const LEGAL_LEFT = /(?:\p{Lu}[\p{L}'’&-]*[ \t]+){1,5}(?:LLC|L\.L\.C\.?|WLL|W\.L\.L\.?|FZE|FZCO|FZ-LLC|Co\.?|Company|Est\.?|Establishment|Trading|Trdg)(?![\p{L}])/gu;
const AR_LEGAL_LEFT = /(?:شركة|مؤسسة)\s+[ء-ي]{2,}|[ء-ي]{2,}\s+(?:للتجارة|ذ\.م\.م|ش\.م\.م)/gu;
const DOMAIN_LEFT = /(?:https?:\/\/|www\.)\S+|(?<![\w@.-])[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|net|org|test|example|ae|qa|sa|om|kw|bh|in|cn|uk|de|io|co)(?![\w-])/gi;
// round 5.0: a capitalised word right after a sign-off word on the same line (written here on its own, not taken from the shield) must be a placeholder or a word that is not a name
const SIGNOFF_LEFT = /(?<![\p{L}])(?:Regards|Thanks|Thank you|Best|Cheers|Sincerely|Rgds|Brgds|BR|Thx)[ \t]*[,:]?[ \t]+(\p{Lu}[\p{L}'’-]+(?:[ \t]+\p{Lu}[\p{L}'’-]+){0,3})[ \t]*$/gmu;
const NOT_NAMES = new Set(['Regards', 'Team', 'Thanks', 'Again', 'All']);
const PHONE_LEFT = /(?:tel|phone|mob|mobile|whatsapp|fax|call me on|هاتف|جوال|واتساب)[^\d\n]{0,12}\d[\d ]{6,}/giu;
// ids and amounts, as a multiset of written forms: UUIDs, references, container numbers, HS codes, a figure with a currency or a unit, a figure with thousands separators
const IDS_AMOUNTS = [
  /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi,
  /\b[A-Z]{2,5}-\d{4}-\d{2,6}\b/g,
  /\b[A-Z]{4}\d{7}\b/g,
  /\bHS(?: code)?[: ]*\d{4}(?:\.?\d{2}){0,3}\b/gi,
  /\b(?:USD|AED|QAR|SAR|OMR|KWD|BHD|EUR|GBP|CNY|INR)[ ]?\d[\d,]*(?:\.\d+)?/gi,
  /\b\d[\d,]*(?:\.\d+)?[ ]?(?:USD|AED|QAR|SAR|OMR|KWD|BHD|EUR|GBP|CNY|INR|kg|kgs|cbm|tons?|tonnes?|pallets?|pcs|cartons?|days?)\b/gi,
  /\b\d{1,3}(?:,\d{3})+(?:\.\d+)?\b/g,
];
const idsAndAmounts = (t: string): string[] => IDS_AMOUNTS.flatMap((re) => [...t.matchAll(re)].map((m) => m[0])).sort();

describe('the synthetic texts, shielded with the fixture dictionary', () => {
  it('none already holds a placeholder-shaped word (the gateway would refuse it)', () => { expect(texts.filter(([, t]) => hasPlaceholderShape(t)).map(([id]) => id)).toEqual([]); });
  it.each(texts)('%s', (_id, t) => {
    const s = shieldText(t, FIXTURE_DICTIONARY);
    const folded = ` ${foldKey(s.text).join(' ')} `;
    expect(full.filter((n) => folded.includes(n))).toEqual([]);
    expect(s.text).not.toMatch(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i);
    expect(s.text).not.toMatch(/\+\d{3}[ \d]{6,}/);
    const low = s.text.toLowerCase();
    expect(addresses.filter((a) => low.includes(a) || low.includes(`${a.split('@')[0]}@`))).toEqual([]);
    expect(domains.filter((d) => low.includes(d))).toEqual([]);
    expect(phoneDigits.filter((p) => low.replace(/\D/g, '').includes(p))).toEqual([]);
    // a placeholder is a kind and a number: nothing of the identity, and only what this call issued
    expect([...s.mapping.keys()].filter((k) => !ISSUED.test(k))).toEqual([]);
    expect([...s.text.matchAll(placeholderExact())].map((m) => m[0]).filter((p) => !s.mapping.has(p))).toEqual([]);
    const back = restoreDeep(s.text, s.mapping);
    expect(back.ok).toBe(true);
    // round 4.0: no legal-form company, no domain or URL, no digits after a phone word; every id and amount as it was
    expect([...s.text.matchAll(LEGAL_LEFT), ...s.text.matchAll(AR_LEGAL_LEFT)].map((m) => m[0])).toEqual([]);
    expect([...s.text.matchAll(DOMAIN_LEFT)].map((m) => m[0])).toEqual([]);
    expect([...s.text.matchAll(PHONE_LEFT)].map((m) => m[0])).toEqual([]);
    expect(idsAndAmounts(s.text)).toEqual(idsAndAmounts(t));
    // round 5.0: no person's name after a sign-off word on the same line
    expect([...s.text.matchAll(SIGNOFF_LEFT)].map((m) => m[1]!).filter((n) => !n.split(/[ \t]+/).every((w) => placeholderExact().test(w) || NOT_NAMES.has(w)))).toEqual([]);
  });
  it('round 5.0: every name and phone a WhatsApp chat must hide (mustHide) is gone from the shielded chat (wa07: "Regards, Khalid Mansour")', () => {
    const left = CHATS.flatMap((c) => { const t = shieldText(c.messages.join('\n'), FIXTURE_DICTIONARY).text; return (c.mustHide ?? []).filter((h) => t.includes(h)).map((h) => `${c.id}:${h}`); });
    expect(left).toEqual([]);
    expect(CHATS.find((c) => c.id === 'wa07')?.mustHide).toEqual(expect.arrayContaining(['Khalid', 'Mansour']));
  });
  it('the texts do hold ids and amounts (the check above is not empty)', () => {
    expect(texts.filter(([, t]) => idsAndAmounts(t).length).length).toBeGreaterThan(texts.length / 2);
  });
});
