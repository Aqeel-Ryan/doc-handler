// Name shield (decision 28; NAME-SHIELD.md section 9 test 1 and section 16, offline): every synthetic text the evals and replay tests send, shielded with the fixture dictionary,
// holds no full name of the fixture records, no email address, no record's address, local part or domain, no record's phone digits and no international phone number any
// more; every placeholder in it is a kind and a number only (nothing of the identity); and restore gives every name back.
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
];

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
  });
});
