import { describe, expect, it } from 'vitest';
import path from 'node:path';
import { AR } from '../../../apps/web/lib/ar-strings.ts';
import { scan } from '../../../apps/web/test/i18n-scan.ts';
import { answerTask, ANSWER_INSTRUCTIONS, loadGuides, passageWithPlaceholders, PLACEHOLDER, resolveNames, UI_NAMES, writtenName } from '../src/index.ts';
import { GUIDE_CASES } from '../../../fixtures/aqeel/index.ts';

const { keys } = scan(path.resolve(import.meta.dirname, '../../../apps/web'));

describe('the UI names guide help uses', () => {
  it('each English name is a string the web shows, and each Arabic is the web\'s own: a rename breaks this', () => {
    for (const [k, [en, ar]] of Object.entries(UI_NAMES)) {
      expect(keys.has(en), `${k}: the web no longer writes "${en}"`).toBe(true);
      expect(AR[en], k).toBe(ar);
    }
  });
  it('a name a guide writes in bold or quotes that is a web string is in the table; every mark resolves', () => {
    const passages = loadGuides().map(passageWithPlaceholders);
    for (const p of passages) {
      for (const m of p.text.matchAll(/"([^"\n]+)"/g)) expect(keys.has(m[1]!) && m[1]!.length <= 45 && !/[{}]|\.$/.test(m[1]!), `${p.file}: "${m[1]}" is not in ui-names.ts`).toBe(false);
      expect(p.text).not.toContain('**');
    }
    const marks = [...JSON.stringify([passages, GUIDE_CASES]).matchAll(PLACEHOLDER)].map((m) => m[1]!);
    expect(marks.length).toBeGreaterThan(200);
    expect(marks.filter((k) => !UI_NAMES[k])).toEqual([]);
  });
  const given = 'press {{ui:claim}} in the {{ui:who}} column';
  it('the names are written in the viewer\'s language', () => {
    expect(resolveNames('Press **{{ui:claim}}**.', 'en')).toBe('Press “Claim”.');
    expect(resolveNames('اضغط «{{ui:claim}}».', 'ar')).toBe(`اضغط «${AR.Claim}».`);
  });
  it('marks pass; a name the model writes itself does not', () => {
    expect(writtenName('Press {{ui:claim}}. Then read it.', given, 'en')).toBeNull();
    expect(writtenName('اضغط {{ui:claim}} في عمود {{ui:who}}.', given, 'ar')).toBeNull();
    for (const bad of ['Press **Add a lane**.', 'Press "Claim".', 'Press Claim.', 'Open Rate sheets.', 'Use {{ui:activate}}.', 'اضغط على Claim.', 'اضغط «استلام».']) expect(writtenName(bad, given, /[ء-ي]/.test(bad) ? 'ar' : 'en'), bad).toBeTruthy();
  });
  it('only a guide answer gets the extra instruction', () => {
    expect(answerTask({ question: 'q', lang: 'en', results: [{ tool: 'find_rfqs', data: {} }], untrusted: [] }).instructions).toBe(ANSWER_INSTRUCTIONS);
    expect(answerTask({ question: 'q', lang: 'en', results: [{ tool: 'guide_help', data: {} }], untrusted: [] }).instructions).toContain('{{ui:...}}');
  });
});
