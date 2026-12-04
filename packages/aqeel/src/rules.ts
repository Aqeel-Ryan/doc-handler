// The path with no model (replay, no key, the daily cap reached, or the model failed): the starter buttons and a bare reference, in both languages. Nothing else is guessed.
import type { Call } from './plan.ts';
import { t, westernDigits, type Lang } from './text.ts';

export const STARTERS: Array<{ key: string; en: string; ar: string; call: Call }> = [
  { key: 'needs_me', en: 'What needs me today', ar: 'ما الذي يحتاجني اليوم', call: { tool: 'what_needs_me', args: {} } },
  { key: 'my_rfqs', en: 'My RFQs', ar: 'طلباتي', call: { tool: 'find_rfqs', args: { scope: 'mine' } } },
  { key: 'unassigned', en: 'Unassigned RFQs', ar: 'الطلبات غير المستلمة', call: { tool: 'find_rfqs', args: { scope: 'unassigned' } } },
  { key: 'not_replied', en: 'Which partners have not replied', ar: 'من هم الشركاء الذين لم يردوا', call: { tool: 'partners_not_replied', args: {} } },
];
const key = (s: string) => westernDigits(s).toLowerCase().replace(/[؟?.!،,]+/g, '').replace(/\s+/g, ' ').trim();

export function rulesPlan(question: string): Call | null {
  const q = key(question);
  const s = STARTERS.find((x) => key(x.en) === q || key(x.ar) === q);
  if (s) return s.call;
  const m = /^rfq[- ]?(\d{4})[- ]?(\d{4,})$/.exec(q);
  return m ? { tool: 'rfq_status', args: { ref: `RFQ-${m[1]}-${m[2]}` } } : null;
}
export const noModelAnswer = (lang: Lang): string => t(lang,
  'I cannot read free questions right now. The buttons still work: “What needs me today”, “My RFQs”, or type an RFQ reference.',
  'لا أستطيع قراءة الأسئلة الحرة الآن. الأزرار ما زالت تعمل: «ما الذي يحتاجني اليوم» و«طلباتي»، أو اكتب مرجع الطلب.');
