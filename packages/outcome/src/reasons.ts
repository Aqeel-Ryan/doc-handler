// The lost-reason list: the one list the screen, the API and the numbers (Aqeel's lost-reason counts) share. `en` and `ar` are the words the web shows.
export const LOST_REASON_CODES = ['price', 'timing', 'competitor', 'no_response', 'customer_cancelled', 'cannot_serve', 'duplicate', 'other'] as const;
export type LostReasonCode = (typeof LOST_REASON_CODES)[number];
export const LOST_REASONS: ReadonlyArray<{ code: LostReasonCode; en: string; ar: string }> = [
  { code: 'price', en: 'Our price was too high', ar: 'كان سعرنا مرتفعاً' },
  { code: 'timing', en: 'The timing did not suit', ar: 'التوقيت لم يناسب' },
  { code: 'competitor', en: 'They went with a competitor', ar: 'اختاروا منافساً' },
  { code: 'no_response', en: 'They never answered', ar: 'لم يردّوا' },
  { code: 'customer_cancelled', en: 'The customer cancelled the shipment', ar: 'ألغى العميل الشحنة' },
  { code: 'cannot_serve', en: 'We could not serve this route or cargo', ar: 'لا نستطيع خدمة هذا المسار أو البضاعة' },
  { code: 'duplicate', en: 'It was a duplicate of another RFQ', ar: 'كان مكرراً لطلب آخر' },
  { code: 'other', en: 'Another reason', ar: 'سبب آخر' },
];
export const isReasonCode = (c: unknown): c is LostReasonCode => typeof c === 'string' && (LOST_REASON_CODES as readonly string[]).includes(c);
export const OUTCOMES = ['won', 'lost', 'expired', 'cancelled'] as const;
export type Outcome = (typeof OUTCOMES)[number];
export const isOutcome = (o: unknown): o is Outcome => typeof o === 'string' && (OUTCOMES as readonly string[]).includes(o);
