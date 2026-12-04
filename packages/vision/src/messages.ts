export type Lang = 'en' | 'ar';
/** The plain message when the day's image reads are used up (or reading images is off). The "enter by hand" path stays open. */
export const CAP_MESSAGE: Record<Lang, string> = {
  en: 'Today’s limit for reading images has been reached. Enter the figures by hand.',
  ar: 'تم بلوغ الحد اليومي لقراءة الصور. أدخلوا الأرقام يدوياً.',
};
export const capMessage = (lang: Lang = 'en'): string => CAP_MESSAGE[lang === 'ar' ? 'ar' : 'en'];
/** The note that goes with a quote read from an image. */
export const FROM_IMAGE_EVIDENCE = 'Transcribed by the model from an image: there is no text to check the figures against';
