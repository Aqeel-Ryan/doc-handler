import { uiText } from './tr';

/** The footer as the API (GET /me/footer) hands it over. `version` 0: none saved yet. */
export interface FooterData {
  exists: boolean; mode: 'lines' | 'html'; lines: string[]; html: string;
  logo: { type: string; width: number; height: number; bytes: number; dataUrl: string | null } | null;
  version: number; updatedAt: string | null;
  caps: { lines: number; lineChars: number; htmlChars: number; htmlInputChars: number; logoBytes: number; logoWidth: number; logoHeight: number; logoTypes: string[] };
}
export interface CleanReport {
  scripts: number; eventHandlers: number; forms: number; frames: number; headTags: number; styleBlocks: number; remotePictures: number; trackingPixels: number;
  trackingLinksCleaned: number; trackingLinksDropped: number; unsafeLinks: number; picturesRefused: number; logoTaken: boolean;
}
export interface FooterPreview { empty: boolean; html: string; text: string; logoDataUrl: string | null; usesLogo: boolean; report: CleanReport | null; removedTotal: number; htmlClean: string }

/** What was removed, in plain words, one sentence each (the count is filled in by the screen). Marked with uiText so each has an Arabic entry. */
export const REMOVED_LABELS: Array<{ key: keyof CleanReport; label: string }> = [
  { key: 'scripts', label: uiText('Scripts removed: {n}') },
  { key: 'eventHandlers', label: uiText('Click and mouse actions removed: {n}') },
  { key: 'forms', label: uiText('Forms removed: {n}') },
  { key: 'frames', label: uiText('Frames and embedded objects removed: {n}') },
  { key: 'headTags', label: uiText('Meta, base and link tags removed: {n}') },
  { key: 'styleBlocks', label: uiText('Style blocks removed: {n}') },
  { key: 'remotePictures', label: uiText('Pictures from the web removed: {n}') },
  { key: 'trackingPixels', label: uiText('Tracking pixels removed: {n}') },
  { key: 'trackingLinksCleaned', label: uiText('Tracking links cleaned to the plain address: {n}') },
  { key: 'trackingLinksDropped', label: uiText('Tracking links removed, the words kept: {n}') },
  { key: 'unsafeLinks', label: uiText('Links that could not be used removed: {n}') },
  { key: 'picturesRefused', label: uiText('Pictures that could not be used as your logo removed: {n}') },
];

/** The document one preview pane shows: a short sample message, then the footer, in the pane's own direction. The frame loads nothing from the web (its policy allows pictures that came in the page itself: data:). */
export function previewDoc(o: { dir: 'ltr' | 'rtl'; sample: string[]; footerHtml: string }): string {
  const csp = "default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'";
  const css = 'html,body{margin:0;padding:0}body{font:15px/1.55 system-ui,-apple-system,"Segoe UI",sans-serif;color:#16242C;padding:12px;overflow-wrap:anywhere}img{max-width:100%;height:auto}a{color:#0B6B73}hr{border:0;border-top:1px solid #ccc;margin:12px 0 8px}';
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const lang = o.dir === 'rtl' ? 'ar' : 'en';
  return `<!doctype html><html lang="${lang}" dir="${o.dir}"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${csp}"><style>${css}</style></head><body dir="${o.dir}">${o.sample.map((p) => `<p dir="auto">${esc(p)}</p>`).join('')}${o.footerHtml}</body></html>`;
}

/** The sample message in each language (content of the preview, not interface text). */
export const SAMPLE_EN = ['Dear Mr Hassan,', 'Thank you for your enquiry. Please find our offer below.', 'Best regards'];
export const SAMPLE_AR = ['السيد حسان المحترم،', 'شكراً لاستفساركم. تجدون عرضنا أدناه.', 'مع أطيب التحيات'];
