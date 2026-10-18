export type Lang = 'en' | 'ar';

const en = {
  today: 'Today', shipments: 'Shipments', settings: 'Settings', review: 'Review', language: 'العربية',
  todayTitle: 'Due in the next 72 hours', nothingDue: 'Nothing due in the next 72 hours.',
  overdue: 'Overdue', dueIn: 'due in', noDeadline: 'deadline not yet known', owner: 'Owner', cost: 'Est. cost if unresolved',
  open: 'Open', accept: 'Proceed anyway', waive: 'Waive', falsePositive: 'Not a discrepancy', reopen: 'Reopen',
  referenceSummary: 'Reference summary', derivedFrom: 'Reference value', documents: 'Documents', findings: 'Findings',
  timeline: 'Timeline', deadlines: 'Deadlines', upload: 'Upload document', documentType: 'Document type', autoDetect: 'Detect automatically',
  noFindings: 'No open findings', newShipment: 'New shipment', reference: 'Reference', create: 'Create',
  reviewQueue: 'Review queue', queueEmpty: 'Nothing waiting for review.', confirm: 'Confirm', correct: 'Correct',
  submit: 'Submit review', confidence: 'Confidence', provenance: 'Provenance', why: 'Why',
  openFiles: 'Open files', manualUpload: 'Manual upload', docsReceived: 'Documents received', ofExpected: '{n} of {m} expected',
  docsCount: '{n} documents', shipmentRef: 'Shipment reference', checkedAgainst: 'Every later document is checked against this',
  fieldsN: '{n} fields', summaryBuilt: 'Summary built', checking: 'Checking…', matchN: '{n} of {m} match', mismatchN: '{n} mismatch',
  needsReview: 'Needs review', received: 'Received', failed: 'Failed', notReceived: 'not received', unclassified: 'Unclassified',
  blockingLine: '{n} blocking finding(s) · {deadline} in {h}', openFindingsN: '{n} open finding(s)', onDoc: '{v} on {doc}',
  fixBy: 'Fix by', ifUnresolved: 'If unresolved', blocking: 'Blocking', warning: 'Warning', info: 'Info',
  draftTo: 'Draft message to {name}', draftToParty: 'the {role}', edit: 'Edit', approve: 'Approve', save: 'Save', cancel: 'Cancel',
  approved: 'Approved {at} · not sent', copy: 'Copy text', copied: 'Copied', nothingSends: 'Nothing sends itself',
  closedN: '{n} closed', noReference: 'Upload the booking confirmation to build the reference.', page: 'page', reference_: 'reference',
  noDeadlines: 'No cut-offs yet: they are read from the booking confirmation and arrival notice.', beforeCutoff: '{h} before the {cutoff}',
  sailed: 'sailed', noDocs: 'no documents', pending: '{n} in progress',
  commentPlaceholder: 'Add a comment or the reason for closing…', commentKeepOpen: 'Comment · keep open', closeAs: 'Close as:',
  needComment: 'Write a comment first.', history: 'Comments and decisions', reopenedBy: 'reopened', commented: 'commented',
  editShipment: 'Edit', archive: 'Archive', restore: 'Restore', delete_: 'Delete', confirmDelete: 'Delete {ref} permanently?',
  confirmArchive: 'Archive {ref}? It leaves every list but nothing is deleted.', yes: 'Yes', no: 'No', archivedOn: 'Archived {at}',
  direction: 'Direction', mode: 'Mode', origin: 'Origin country', destination: 'Destination country', bookingNo: 'Booking no.',
  blNo: 'B/L no.', retrospective: 'Retrospective audit (never messages anyone)', showArchived: 'Show archived', showActive: 'Show active',
  enterReference: 'Enter a reference first.', none: '—', newShort: '+ New', documentFindings: 'Findings on this document',
  hsDisclaimer: 'Checks that HS codes are well-formed and consistent across documents. It does not determine whether a code is the right classification for the goods.',
};
const ar: typeof en = {
  today: 'اليوم', shipments: 'الشحنات', settings: 'الإعدادات', review: 'المراجعة', language: 'English',
  todayTitle: 'مستحق خلال ٧٢ ساعة', nothingDue: 'لا شيء مستحق خلال ٧٢ ساعة.',
  overdue: 'متأخر', dueIn: 'مستحق خلال', noDeadline: 'الموعد غير معروف بعد', owner: 'المسؤول', cost: 'التكلفة التقديرية إن لم يُحل',
  open: 'مفتوح', accept: 'المتابعة رغم ذلك', waive: 'إعفاء', falsePositive: 'ليس تعارضاً', reopen: 'إعادة فتح',
  referenceSummary: 'ملخص المرجع', derivedFrom: 'القيمة المرجعية', documents: 'المستندات', findings: 'الملاحظات',
  timeline: 'السجل الزمني', deadlines: 'المواعيد النهائية', upload: 'رفع مستند', documentType: 'نوع المستند', autoDetect: 'تحديد تلقائي',
  noFindings: 'لا توجد ملاحظات مفتوحة', newShipment: 'شحنة جديدة', reference: 'المرجع', create: 'إنشاء',
  reviewQueue: 'قائمة المراجعة', queueEmpty: 'لا شيء بانتظار المراجعة.', confirm: 'تأكيد', correct: 'تصحيح',
  submit: 'إرسال المراجعة', confidence: 'الثقة', provenance: 'المصدر', why: 'السبب',
  openFiles: 'الملفات المفتوحة', manualUpload: 'رفع يدوي', docsReceived: 'المستندات المستلمة', ofExpected: '{n} من {m} متوقعة',
  docsCount: '{n} مستندات', shipmentRef: 'مرجع الشحنة', checkedAgainst: 'يُقارن كل مستند لاحق بهذا المرجع',
  fieldsN: '{n} حقول', summaryBuilt: 'تم بناء الملخص', checking: 'جارٍ التحقق…', matchN: '{n} من {m} متطابقة', mismatchN: '{n} تعارض',
  needsReview: 'بحاجة إلى مراجعة', received: 'مستلم', failed: 'فشل', notReceived: 'لم يُستلم', unclassified: 'غير مصنف',
  blockingLine: '{n} ملاحظة مانعة · {deadline} خلال {h}', openFindingsN: '{n} ملاحظة مفتوحة', onDoc: '{v} في {doc}',
  fixBy: 'التصحيح قبل', ifUnresolved: 'إن لم يُحل', blocking: 'مانع', warning: 'تحذير', info: 'معلومة',
  draftTo: 'مسودة رسالة إلى {name}', draftToParty: '{role}', edit: 'تعديل', approve: 'اعتماد', save: 'حفظ', cancel: 'إلغاء',
  approved: 'اعتُمدت {at} · لم تُرسل', copy: 'نسخ النص', copied: 'تم النسخ', nothingSends: 'لا يُرسل شيء تلقائياً',
  closedN: '{n} مغلقة', noReference: 'ارفع تأكيد الحجز لبناء المرجع.', page: 'صفحة', reference_: 'المرجع',
  noDeadlines: 'لا مواعيد بعد: تُقرأ من تأكيد الحجز وإشعار الوصول.', beforeCutoff: '{h} قبل {cutoff}',
  sailed: 'أبحرت', noDocs: 'لا مستندات', pending: '{n} قيد المعالجة',
  commentPlaceholder: 'أضف تعليقاً أو سبب الإغلاق…', commentKeepOpen: 'تعليق · إبقاء مفتوحة', closeAs: 'إغلاق كـ:',
  needComment: 'اكتب تعليقاً أولاً.', history: 'التعليقات والقرارات', reopenedBy: 'أُعيد فتحها', commented: 'علّق',
  editShipment: 'تعديل', archive: 'أرشفة', restore: 'استعادة', delete_: 'حذف', confirmDelete: 'حذف {ref} نهائياً؟',
  confirmArchive: 'أرشفة {ref}؟ ستختفي من القوائم ولن يُحذف شيء.', yes: 'نعم', no: 'لا', archivedOn: 'مؤرشفة {at}',
  direction: 'الاتجاه', mode: 'النمط', origin: 'بلد المنشأ', destination: 'بلد الوجهة', bookingNo: 'رقم الحجز',
  blNo: 'رقم بوليصة الشحن', retrospective: 'تدقيق بأثر رجعي (لا يراسل أحداً)', showArchived: 'عرض المؤرشفة', showActive: 'عرض النشطة',
  enterReference: 'أدخل المرجع أولاً.', none: '—', newShort: '+ جديد', documentFindings: 'ملاحظات هذا المستند',
  hsDisclaimer: 'يتحقق من صحة صيغة رموز النظام المنسق وتطابقها بين المستندات، ولا يحدد ما إذا كان الرمز هو التصنيف الصحيح للبضاعة.',
};
export const dict = { en, ar };
export type Dict = typeof en;

/** Fills {name} placeholders: fill(d.ofExpected, { n: 3, m: 6 }). */
export function fill(s: string, vars: Record<string, string | number>): string {
  return s.replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k] ?? `{${k}}`));
}
