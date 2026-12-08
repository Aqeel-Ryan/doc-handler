// Decision 68 (round 4.3): "a tapped Accept is treated like a plain yes". Not a copy of the rule: ONE function decides a plain yes for every channel, and both the mail reader and the WhatsApp answer call it.
// The behaviour (ask-once choice 3: "ask me first" leaves it waiting, "record it as won at once" records Won) is proved end to end in apps/api/test/whatsapp-api.db.test.ts [wa:accept-is-choice-3].
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const src = (f: string) => fs.readFileSync(path.join(import.meta.dirname, '../src/service', f), 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');

describe('a tapped Accept and a plain yes in mail are decided by the same function', () => {
  it('acceptPlainYes is defined once and holds the ask-once choice 3 and the outcome', () => {
    const r = src('record.ts');
    expect(r.match(/export async function acceptPlainYes\(/g)).toHaveLength(1);
    const fn = r.slice(r.indexOf('export async function acceptPlainYes('), r.indexOf('export async function handleCustomerMail('));
    expect(fn).toContain("'plain_yes_from_customer'");
    expect(fn).toContain('recordOutcome(');
  });
  it('the mail reader and the WhatsApp answer both call it, and neither records an outcome or reads choice 3 by itself', () => {
    const mail = src('record.ts').slice(src('record.ts').indexOf('export async function handleCustomerMail('));
    const wa = src('whatsapp-answer.ts');
    for (const [name, t] of [['mail', mail], ['whatsapp', wa]] as const) {
      expect(t, name).toMatch(/acceptPlainYes\(tx, \{/);
      expect(/recordOutcome\(|plain_yes_from_customer|choiceValue\(/.test(t), name).toBe(false);
    }
    expect(wa).toMatch(/how: 'whatsapp'/);
    expect(mail).toMatch(/how: 'mail'/);
  });
});
