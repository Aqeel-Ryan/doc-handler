// WHATSAPP-TEMPLATES K2 (round 4.3): a WhatsApp quotation carries decision 69's sentence or nothing. No other words are made up for it: when the sentence cannot be built the switch is refused (409).
// (The RFQ row always exists for a draft, so the branch cannot be reached through the API; the source is checked.)
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const src = fs.readFileSync(path.join(import.meta.dirname, '../src/modules/quotation/quotation.controller.ts'), 'utf8');
describe('the WhatsApp words of a quotation', () => {
  it('are decision 69\'s sentence or a refusal, never a made-up fallback', () => {
    const fn = src.slice(src.indexOf('export async function setChannel('), src.indexOf('\n}\n', src.indexOf('export async function setChannel(')));
    expect(fn).not.toMatch(/'Quotation attached\.'|\?\? '/);
    expect(fn).toMatch(/if \(!words\) throw new Coded\(409, 'no_whatsapp_words'/);
    expect(fn).toMatch(/wa_template: TEMPLATE_QUOTATION/);
  });
});
