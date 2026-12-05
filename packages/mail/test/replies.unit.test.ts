import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parseEml, REPLY_TEXT_MAX, replyText, stripQuoted } from '../src/index.ts';

describe('quoted history is cut from a reply', () => {
  it('cuts the quoted history, and keeps at most REPLY_TEXT_MAX characters plus the subject', async () => {
    const mail = await parseEml(new Uint8Array(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'will-send-later.eml'))));
    const t = replyText(mail);
    expect(t).toContain('We will send the corrected packing list tomorrow');
    expect(t).not.toContain('wrote:');
    expect(t).not.toContain('Please send a corrected document');
    expect(replyText({ subject: 's', bodyText: 'x'.repeat(10_000) }).length).toBeLessThanOrEqual(REPLY_TEXT_MAX + 20);
  });

  it('stripQuoted stops at the usual markers', () => {
    expect(stripQuoted('Fine.\n-----Original Message-----\nFrom: a@b.test\nold text')).toBe('Fine.');
    expect(stripQuoted('Fine.\n> old\n> older')).toBe('Fine.');
    expect(stripQuoted('Yes.\r\nOn Mon, 5 Oct 2026, Sara <s@x.test> wrote:\r\n> hi')).toBe('Yes.');
    expect(stripQuoted('Ok\n\n\n\nbye\nSent from my phone\nmore')).toBe('Ok\n\nbye');
  });

  it('English: forwarded and header blocks, and a "wrote:" with an Outlook-style header, are cut', () => {
    expect(stripQuoted('Please confirm.\n---------- Forwarded message ---------\nFrom: x@y.test\nold')).toBe('Please confirm.');
    expect(stripQuoted('Thanks.\n\nFrom: Sara <sara@x.test>\nSent: Monday\nTo: us\nold angry text')).toBe('Thanks.');
    expect(stripQuoted('From Shanghai to Hamad please.')).toBe('From Shanghai to Hamad please.');
  });

  it('Arabic reply headers are cut the same way (the mood reader reported this gap)', () => {
    const mine = 'للمرة الثالثة نسأل عن عرض السعر، الأمر عاجل.';
    const old = 'نحن غير راضين عن التأخير الطويل.';
    expect(stripQuoted(`${mine}\n-----الرسالة الأصلية-----\nمن: سارة <sara@x.test>\n${old}`)).toBe(mine);
    expect(stripQuoted(`${mine}\n---------- الرسالة المعاد توجيهها ----------\n${old}`)).toBe(mine);
    expect(stripQuoted(`${mine}\n\nفي الاثنين، 5 أكتوبر 2026 في 10:30، سارة <sara@x.test> كتب:\n> ${old}`)).toBe(mine);
    expect(stripQuoted(`${mine}\nفي ٥ أكتوبر ٢٠٢٦ الساعة ١٠:٣٠ ص، سارة كتبت:\n${old}`)).toBe(mine);
    expect(stripQuoted(`${mine}\n\nمن: سارة <sara@x.test>\nأرسل: الاثنين 5 أكتوبر\nإلى: نحن\nالموضوع: عرض سعر\n${old}`)).toBe(mine);
    expect(stripQuoted(`${mine}\n\nمن: سارة المنسقة\nتم الإرسال: الاثنين\nإلى: أحمد\n${old}`)).toBe(mine);
    expect(stripQuoted(`${mine}\nتاريخ: 5 أكتوبر 2026\nإلى: أحمد\n${old}`)).toBe(mine);
    expect(stripQuoted(`${mine}\n‏-----الرسالـة الأصلية-----\n${old}`)).toBe(mine);   // tatweel and a direction mark do not hide it
    expect(stripQuoted(`${mine}\n‏من: سارة <sara@x.test>\n${old}`)).toBe(mine);
    expect(stripQuoted(`${mine}\nتم الإرسال من جهاز آيفون\n${old}`)).toBe(mine);
  });

  it('ordinary Arabic lines that use the same words are kept', () => {
    const t = 'السلام عليكم\nنرجو عرض سعر لشحن حاوية.\nتاريخ الجاهزية: 10 ديسمبر\nمن شنغهاي إلى حمد\nفي أقرب وقت ممكن، شكراً';
    expect(stripQuoted(t)).toBe(t);
    const route = 'من: الصين\nإلى: قطر\nحاوية 40 قدم';   // a route written as two lines is not a header block
    expect(stripQuoted(route)).toBe(route);
    expect(stripQuoted('تاريخ الشحن: غداً\nالبضاعة جاهزة')).toBe('تاريخ الشحن: غداً\nالبضاعة جاهزة');
  });
});
