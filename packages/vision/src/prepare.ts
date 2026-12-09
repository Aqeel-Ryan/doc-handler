import type { JsonTaskDocument, JsonTaskImage } from '@spot/kernel';
import { VISION_LIMITS } from './limits.ts';
import { renderPages, splitPdf } from './pdf-split.ts';
import { firstFrame } from './first-frame.ts';

export interface VisionAttachment { /** The stored file's id, when it has one (kept on the result so the quote can point at the file). */ id?: string | null; filename: string; mime?: string; bytes: Uint8Array }
/** One result per file: 'read' = sent to the model; 'not_read' = refused, with the reason; 'text' = it has a text layer, the text reading handles it (not sent as an image). */
export interface FileRead { id: string | null; filename: string; status: 'read' | 'not_read' | 'text'; reason: string | null; kind: 'image' | 'pdf' | null; pages: number; /** a PDF (round 5.1b): how its pages were chosen: table text rebuilt / plain text / image (kinds and counts only, never text) */ pageKinds?: { rebuilt: number; plain: number; image: number } }
export interface PreparedFile {
  id: string | null; filename: string; kind: 'image' | 'pdf'; pages: number; image?: JsonTaskImage;
  /** Never set since round 4.1 (decision 70): a PDF is not sent whole. Kept for the type only. */
  document?: JsonTaskDocument;
  /** Round 4.1: a PDF's image-only pages, rendered to images (each goes through the local reading step); `pages` counts them. */
  images?: JsonTaskImage[];
  /** Round 4.1: a PDF's pages that have a text layer, when the PDF also has image-only pages: their text goes in the call's text (shielded). */
  pageText?: Array<{ page: number; text: string }>;
}
export interface Prepared { files: PreparedFile[]; results: FileRead[]; /** Images plus PDF pages: what the daily cap counts. */ reads: number }

const startsWith = (b: Uint8Array, sig: number[], at = 0) => sig.every((x, i) => b[at + i] === x);
const ascii = (b: Uint8Array, at: number, s: string) => s.split('').every((c, i) => b[at + i] === c.charCodeAt(0));

/** What the BYTES are, whatever the file is called. */
export function sniff(b: Uint8Array): 'jpeg' | 'png' | 'gif' | 'webp' | 'pdf' | 'tiff' | 'bmp' | 'heic' | null {
  if (startsWith(b, [0xff, 0xd8, 0xff])) return 'jpeg';
  if (startsWith(b, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'png';
  if (ascii(b, 0, 'GIF87a') || ascii(b, 0, 'GIF89a')) return 'gif';
  if (ascii(b, 0, 'RIFF') && ascii(b, 8, 'WEBP')) return 'webp';
  if (ascii(b, 0, '%PDF-')) return 'pdf';
  if (startsWith(b, [0x49, 0x49, 0x2a, 0x00]) || startsWith(b, [0x4d, 0x4d, 0x00, 0x2a])) return 'tiff';
  if (ascii(b, 0, 'BM')) return 'bmp';
  if (ascii(b, 4, 'ftyp') && (ascii(b, 8, 'heic') || ascii(b, 8, 'heix') || ascii(b, 8, 'mif1'))) return 'heic';
  return null;
}
const MEDIA = { jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp' } as const;
const looksLikeImageOrPdf = (name: string, mime: string) => /\.(png|jpe?g|gif|webp|tiff?|bmp|heic|pdf)$/i.test(name) || /^image\/|application\/pdf/i.test(mime);
const mb = (n: number) => `${(Math.round((n / 1024 / 1024) * 100) / 100).toString()} MB`;

/**
 * Which of a mail's files go to the model as page images: JPEG, PNG, WebP and GIF images, and the pages of a PDF that have no text layer (a scan), rendered to images here (round 4.1, decision 70).
 * Every file gets a result; a file that is not sent says why. The type comes from the file's bytes, not its name. A PDF whose every page has a text layer is left to the text reading (status 'text'),
 * never rendered; a PDF with both kinds of page sends its image-only pages as images and its text pages as text. Every image then goes through the local reading step in the gateway.
 */
/**
 * `textPdfs` (round 5.1b): what a PDF whose every page goes as text becomes. 'leave' (the default, as before): status 'text', nothing is sent from here (the text reading of the mail handles it).
 * 'send': the partner-quote reader's own choice: the PDF is one file whose pages' text (the rebuilt table text or the plain text) goes in the call's text, shielded by the gateway like any text, with
 * no image; so a partner's text rate sheet is read, tables tied to their columns.
 */
export async function prepareImages(attachments: VisionAttachment[], o: { textPdfs?: 'leave' | 'send' } = {}): Promise<Prepared> {
  const files: PreparedFile[] = [];
  const results: FileRead[] = [];
  let images = 0, pages = 0;
  const L = VISION_LIMITS;
  for (const a of attachments) {
    const id = a.id ?? null;
    let kinds: FileRead['pageKinds'];
    const res = (status: FileRead['status'], reason: string | null, kind: FileRead['kind'] = null, n = 0): void => { results.push({ id, filename: a.filename, status, reason, kind, pages: n, ...(kinds ? { pageKinds: kinds } : {}) }); };
    const notRead = (reason: string, kind: FileRead['kind'] = null, n = 0) => res('not_read', `not read: ${reason}`, kind, n);
    const what = sniff(a.bytes);
    if (!what) {
      if (looksLikeImageOrPdf(a.filename, a.mime ?? '')) notRead('the file is damaged, or it is not really the kind of file its name says');
      else notRead('this kind of file cannot be read as an image (use JPEG, PNG, WebP, GIF or PDF)');
      continue;
    }
    if (what === 'tiff' || what === 'bmp' || what === 'heic') { notRead(`${what.toUpperCase()} images cannot be read; send the page as JPEG, PNG, WebP, GIF or PDF`, 'image'); continue; }
    if (a.bytes.length > L.maxFileBytes) { notRead(`the file is ${mb(a.bytes.length)}, over the ${mb(L.maxFileBytes)} limit`, what === 'pdf' ? 'pdf' : 'image'); continue; }
    if (what === 'pdf') {   // round 4.1 (decision 70): page by page; text pages as text, image-only pages rendered to images; never the PDF itself
      const x = await splitPdf(a.bytes);
      if (x.error || !x.pages) { notRead(x.error ? `the PDF could not be opened (${x.error})` : 'the PDF has no pages or is damaged', 'pdf'); continue; }
      kinds = x.kinds;
      if (!x.imagePages.length) {
        if (o.textPdfs === 'send' && x.textPages.length) { files.push({ id, filename: a.filename, kind: 'pdf', pages: x.pages, images: [], pageText: x.textPages }); res('read', null, 'pdf', x.pages); continue; }
        res('text', 'has a text layer: read as text, not as an image', 'pdf', x.pages); continue;
      }
      const n = x.imagePages.length;
      if (pages + n > L.maxPages) { notRead(`over the limit: at most ${L.maxPages} pages of a mail are read${pages ? ` (${pages} already taken)` : ''}, and this file has ${n}${n === x.pages ? '' : ` pages with no text layer`}`, 'pdf', n); continue; }
      let images;
      try { images = await renderPages(a.bytes, x.imagePages); } catch { notRead('a page of the PDF could not be turned into an image here', 'pdf'); continue; }
      pages += n;
      files.push({ id, filename: a.filename, kind: 'pdf', pages: n, images, ...(x.textPages.length ? { pageText: x.textPages } : {}) });
      res('read', null, 'pdf', n);
      continue;
    }
    if (images >= L.maxImages) { notRead(`over the limit: at most ${L.maxImages} images of a mail are read`, 'image', 1); continue; }
    let image: JsonTaskImage = { mediaType: MEDIA[what], data: a.bytes };
    if (what === 'gif' || what === 'webp') {   // round 4.1: one picture, the first frame, is read locally and sent
      try { image = await firstFrame(a.bytes); } catch { notRead('the image could not be opened here', 'image'); continue; }
    }
    images++;
    files.push({ id, filename: a.filename, kind: 'image', pages: 1, image });
    res('read', null, 'image', 1);
  }
  return { files, results, reads: images + pages };
}
