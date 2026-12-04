import { describe, expect, it } from 'vitest';
import { readParties } from '../src/index.ts';

const names = (t: string) => Object.fromEntries(readParties(t).parties.map((p) => [p.role, p.name]));

describe('the parties a mail names (rules only, English and Arabic)', () => {
  const table: Array<[string, string, Record<string, string>]> = [
    ['consignee line', 'Please quote 2 x 40HC Shanghai to Hamad.\nConsignee: Al Noor Trading LLC', { consignee: 'Al Noor Trading LLC' }],
    ['consignee name with a dash', 'Consignee name - Gulf Foods Co.\nGoods: rice', { consignee: 'Gulf Foods Co.' }],
    ['notify party', 'Notify party: Delta Logistics WLL', { notify: 'Delta Logistics WLL' }],
    ['notify short', 'Notify: Delta Logistics', { notify: 'Delta Logistics' }],
    ['shipper', 'Shipper: Shenzhen Bright Electronics Ltd', { shipper: 'Shenzhen Bright Electronics Ltd' }],
    ['shipper/exporter', 'Shipper/Exporter: Han River Exports', { shipper: 'Han River Exports' }],
    ['all three, bullets', '- Shipper: Han River Exports\n* Consignee: Al Noor Trading\n• Notify party: Delta Logistics', { shipper: 'Han River Exports', consignee: 'Al Noor Trading', notify: 'Delta Logistics' }],
    ['cut at a comma (the address is not kept)', 'Consignee: Al Noor Trading, P.O. Box 123, Doha, Qatar', { consignee: 'Al Noor Trading' }],
    ['a comma before a legal suffix stays', 'Consignee: Al Noor Trading, LLC, Doha', { consignee: 'Al Noor Trading, LLC' }],
    ['cut at a bracket and a spaced dash', 'Shipper: Han River Exports (Busan) - contact Min-jun', { shipper: 'Han River Exports' }],
    ['arabic consignee', 'نرجو عرض سعر شحن حاوية\nالمرسل إليه: شركة النور للتجارة', { consignee: 'شركة النور للتجارة' }],
    ['arabic shipper', 'الشاحن: شركة نهر هان للتصدير', { shipper: 'شركة نهر هان للتصدير' }],
    ['arabic notify with vowel marks', 'الطرف المُخطَر: شركة دلتا للخدمات اللوجستية', { notify: 'شركة دلتا للخدمات اللوجستية' }],
  ];
  for (const [label, text, want] of table) it(label, () => { expect(names(text)).toEqual(want); });

  it('the quoted history is never read', () => {
    expect(names('Thanks, please go ahead.\n\n> Consignee: Old Company LLC\n> Shipper: Old Shipper')).toEqual({});
    expect(names('Please quote.\nOn Mon, 5 Oct 2026, Sara <s@x.test> wrote:\nConsignee: Quoted Co')).toEqual({});
    expect(names('Please quote.\n-----Original Message-----\nShipper: Quoted Shipper')).toEqual({});
    expect(names('Consignee: New Co\n> Consignee: Old Co')).toEqual({ consignee: 'New Co' });
  });
  it('"to order" and the like are skipped, and the read says so', () => {
    for (const v of ['To order', 'To order of Bank X', 'Same as consignee', 'TBA', 'N/A', 'to be advised', 'Same as shipper']) {
      const r = readParties(`Notify party: ${v}\nConsignee: ${v}`);
      expect(r.parties, v).toEqual([]);
      expect(r.notes.length, v).toBeGreaterThan(0);
    }
    expect(readParties('Consignee: عند الطلب').parties).toEqual([]);
  });
  it('a later good line is taken when an earlier one was not a name', () => {
    expect(names('Consignee: To order\nConsignee: Real Co LLC')).toEqual({ consignee: 'Real Co LLC' });
  });
  it('a word that only looks like a label in a sentence is not read', () => {
    expect(names('The consignee will collect it. Please notify us when ready, shipper is busy.')).toEqual({});
  });
  it('every name comes from the mail text', () => {
    const t = 'Consignee: Al Noor Trading LLC\nShipper: Han River Exports';
    for (const p of readParties(t).parties) expect(t).toContain(p.name);
  });
});
