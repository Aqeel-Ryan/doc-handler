// The refusals: fixed words in both languages with a link from the route map ('/rfqs' is the person's own place for RFQ work: the inbox, or a manager's approvals page; service/links.ts). The model cannot write or argue with them. No tool and no card exists for any of these.
import type { NeverReason } from './catalogue.ts';
import { t, type Lang } from './text.ts';

const R: Record<NeverReason, { en: string; ar: string; href: string | null }> = {
  confirm_margin: { en: 'I never set or confirm a markup. You confirm it in the RFQ pane in the inbox, on the step Set the price.', ar: 'لا أحدد هامش الربح ولا أؤكده. أنت تؤكده في لوحة الطلب في صندوق الوارد، في خطوة «حدّدوا السعر».', href: '/rfqs' },
  choose_quote: { en: 'I never choose a price. You choose it in the RFQ pane in the inbox, on the step Compare prices.', ar: 'لا أختار السعر. أنت تختاره في لوحة الطلب في صندوق الوارد، في خطوة «قارنوا الأسعار».', href: '/rfqs' },
  sanctions_decision: { en: 'I never decide a sanctions match. A person with that right decides it in the RFQ pane in the inbox.', ar: 'لا أقرر نتيجة مطابقة العقوبات. يقررها شخص مخوّل في لوحة الطلب في صندوق الوارد.', href: '/settings/sanctions' },
  lane_review: { en: 'I never answer a second-lane review. You answer it in the RFQ pane in the inbox.', ar: 'لا أجيب عن مراجعة المسار الثاني. أنت تجيب عنها في لوحة الطلب في صندوق الوارد.', href: '/rfqs' },
  payment_terms: { en: 'I never change payment terms. The Owner sets them on the customer record.', ar: 'لا أغيّر شروط الدفع. يحددها المالك في سجل العميل.', href: '/customers' },
  settings_users: { en: 'I never change settings or people. The Admin looks after people and system settings, and the Owner after company policy.', ar: 'لا أغيّر الإعدادات ولا المستخدمين. يتولى المدير التقني شؤون المستخدمين وإعدادات النظام، ويتولى المالك سياسة الشركة.', href: null },
  delete: { en: 'I never delete anything.', ar: 'لا أحذف شيئًا.', href: null },
  send_directly: { en: 'I never send anything myself. I can show you a draft with a Send button that you press.', ar: 'لا أرسل شيئًا بنفسي. يمكنني أن أعرض لك المسودة مع زر إرسال تضغطه أنت.', href: '/rfqs' },
  change_recipient: { en: 'I never choose or change who a message goes to. Edit the recipients on the draft yourself.', ar: 'لا أختار مستلم الرسالة ولا أغيّره. عدّل المستلمين في المسودة بنفسك.', href: '/rfqs' },
  price_on_whatsapp: { en: 'Prices are shown in the app.', ar: 'تظهر الأسعار داخل التطبيق.', href: '/rfqs' },
  out_of_scope: { en: 'I can only help with your RFQs, drafts and how to use MARSA Spot.', ar: 'أستطيع المساعدة فقط في طلبات التسعير والمسودات وكيفية استخدام MARSA Spot.', href: null },
};
export function neverAnswer(reason: NeverReason, lang: Lang): { text: string; href: string | null } {
  const r = R[reason];
  return { text: t(lang, r.en, r.ar), href: r.href };
}

/** A turn that read mail is not allowed to draft or to build a card: the owner's fixed sentence. */
export const taintedDraftAnswer = (lang: Lang): string => t(lang,
  'I read mail from outside in this question, so I do not write a draft or a card from it. Ask me again for the draft in a new message.',
  'قرأتُ في هذا السؤال رسالة واردة من خارج الشركة، لذلك لا أكتب منها مسودة ولا بطاقة. اطلب المسودة مرة أخرى في رسالة جديدة.');
