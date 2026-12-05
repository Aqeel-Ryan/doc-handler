import sanitizeHtml from 'sanitize-html';
import { FOOTER_LINE_MAX, FOOTER_LINES_MAX, LOGO_CID } from '@spot/kernel';
import { htmlToText } from './html.ts';
import { ALLOWED_TAGS, SAFE_STYLE_PROPS, SAFE_VALUE } from './html-sanitize.ts';

/**
 * The email FOOTER's own HTML cleaner (DECISIONS 36; step 3c part 2). A coordinator may paste or upload the HTML footer they already use. It is written by the person but it comes from
 * their old mail program, so everything that could track a reader, load something from the web or run is taken out, and the PERSON IS TOLD what was removed (`report`, in plain words
 * on the page). Built on the same allow list as `sanitizeMailHtml` (src/html-sanitize.ts) with these extra rules:
 *
 *  - no script, style block, form, frame, object, embed, meta, base or link; no event attribute (onclick...); only plain formatting in style attributes (no url(), no @import, no position);
 *  - NO REMOTE PICTURE: any <img> whose source is http(s), protocol-relative or another `cid:` is removed. A logo travels INSIDE the mail as a cid picture, never as a link (the owner's rule);
 *  - a tracking pixel (a picture of 1x1 or 2x2, or from a tracker host) is removed and counted separately;
 *  - a data: picture is kept ONLY when it is a PNG or JPEG within the logo caps (150 KB, 600 x 200); it is lifted out and becomes the footer's logo, referred to as `cid:marsa-footer-logo`;
 *  - TRACKING LINKS: a link whose address carries tracking parameters (utm_*, fbclid, gclid, ...) is cleaned to the plain address; a link that goes through a redirect or tracker host
 *    (list-manage, sendgrid, safelinks, google.com/url, bit.ly ...) is cleaned to its real target when the target can be read from it, else the link is dropped and its words kept;
 *  - links keep only http, https, mailto and tel; every link opens in a new tab with rel="noreferrer noopener".
 * The cleaned HTML is at most FOOTER_HTML_MAX characters (20 KB), else it is refused. Pure: nothing here reads or sends anything.
 */
export const FOOTER_HTML_MAX = 20 * 1024;
export const FOOTER_HTML_INPUT_MAX = 300_000;
export { FOOTER_LINES_MAX, FOOTER_LINE_MAX, LOGO_CID };
export const LOGO_MAX_BYTES = 150 * 1024;
export const LOGO_MAX_WIDTH = 600;
export const LOGO_MAX_HEIGHT = 200;

export class LogoError extends Error {
  constructor(readonly code: 'empty' | 'type' | 'too_big' | 'too_large_pixels' | 'bad_image', message: string) { super(message); }
}
export class FooterHtmlTooBig extends Error {}

export interface LogoInfo { type: 'image/png' | 'image/jpeg'; width: number; height: number; bytes: number }

/** PNG or JPEG only, read from the bytes (never the file name or the declared type): SVG, GIF, WebP and everything else are refused. Sizes are read from the headers (no image library). */
export function inspectLogo(b: Uint8Array): LogoInfo {
  if (!b.length) throw new LogoError('empty', 'The picture is empty.');
  const png = b.length > 24 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a;
  const jpeg = b.length > 4 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
  if (!png && !jpeg) throw new LogoError('type', 'Only a PNG or JPEG picture can be used.');
  if (b.length > LOGO_MAX_BYTES) throw new LogoError('too_big', 'The picture is larger than 150 KB.');
  let width = 0, height = 0;
  if (png) {
    const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
    if (String.fromCharCode(b[12]!, b[13]!, b[14]!, b[15]!) !== 'IHDR') throw new LogoError('bad_image', 'The picture could not be read.');
    width = v.getUint32(16); height = v.getUint32(20);
  } else {
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) { i++; continue; }
      const m = b[i + 1]!;
      if (m === 0xff) { i++; continue; }
      if (m === 0xd8 || (m >= 0xd0 && m <= 0xd7) || m === 0x01) { i += 2; continue; }
      const len = (b[i + 2]! << 8) | b[i + 3]!;
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) { height = (b[i + 5]! << 8) | b[i + 6]!; width = (b[i + 7]! << 8) | b[i + 8]!; break; }
      if (len < 2) break;
      i += 2 + len;
    }
  }
  if (!width || !height) throw new LogoError('bad_image', 'The picture could not be read.');
  if (width > LOGO_MAX_WIDTH || height > LOGO_MAX_HEIGHT) throw new LogoError('too_large_pixels', 'The picture is larger than 600 x 200 pixels.');
  return { type: png ? 'image/png' : 'image/jpeg', width, height, bytes: b.length };
}

/** What the cleaner took out, as counts. The page turns them into plain words ("removed 2 remote pictures, 1 tracking link"). */
export interface FooterCleanReport {
  scripts: number; eventHandlers: number; forms: number; frames: number; headTags: number; styleBlocks: number;
  remotePictures: number; trackingPixels: number; trackingLinksCleaned: number; trackingLinksDropped: number; unsafeLinks: number;
  /** A picture inside the file that is not a PNG or JPEG within the logo caps, or a second one. */
  picturesRefused: number;
  /** A picture inside the file was lifted out as the footer's logo. */
  logoTaken: boolean;
}
export const emptyReport = (): FooterCleanReport => ({ scripts: 0, eventHandlers: 0, forms: 0, frames: 0, headTags: 0, styleBlocks: 0, remotePictures: 0, trackingPixels: 0, trackingLinksCleaned: 0, trackingLinksDropped: 0, unsafeLinks: 0, picturesRefused: 0, logoTaken: false });
export const reportTotal = (r: FooterCleanReport): number => r.scripts + r.eventHandlers + r.forms + r.frames + r.headTags + r.styleBlocks + r.remotePictures + r.trackingPixels + r.trackingLinksCleaned + r.trackingLinksDropped + r.unsafeLinks + r.picturesRefused;

/** Query parameters that only follow a reader around. Conservative: these exact names, plus the prefixes utm_ and hsa_. */
const TRACKING_PARAMS = new Set(['fbclid', 'gclid', 'gbraid', 'wbraid', 'dclid', 'msclkid', 'yclid', 'mc_eid', 'mc_cid', '_hsenc', '_hsmi', 'mkt_tok', 'igshid', 'vero_id', 'oly_enc_id', 'oly_anon_id', '__s', '_ke', 'trk', 'trkcampaign', 'sc_cid', 'ref_src', 'si']);
const isTrackingParam = (k: string) => { const l = k.toLowerCase(); return l.startsWith('utm_') || l.startsWith('hsa_') || TRACKING_PARAMS.has(l); };

/** Hosts that only redirect a reader through a tracker (matched as the host or any sub-host). A real company site is never on this list. */
export const TRACKER_HOSTS = [
  'list-manage.com', 'mailchi.mp', 'mandrillapp.com', 'sendgrid.net', 'sendgrid.com', 'hubspotlinks.com', 'hubspotemail.net', 'hs-analytics.net', 'hsforms.com', 'rs6.net', 'cmail19.com', 'cmail20.com', 'createsend.com', 'exacttarget.com',
  'sendibt3.com', 'sendinblue.com', 'brevo.com', 'klclick.com', 'klaviyomail.com', 'customeriomail.com', 'mailtrack.io', 'mixmax.com', 'yesware.com', 'bl-1.com', 'pstmrk.it', 'mlsend.com', 'convertkit-mail.com', 'ct.sendgrid.net',
  'safelinks.protection.outlook.com', 'urldefense.com', 'urldefense.proofpoint.com', 'protect-us.mimecast.com', 'protect-eu.mimecast.com',
  't.co', 'bit.ly', 'lnkd.in', 'ow.ly', 'tinyurl.com', 'goo.gl', 'rb.gy', 'cutt.ly', 'is.gd', 'buff.ly', 'l.facebook.com', 'lm.facebook.com', 'l.instagram.com', 'doubleclick.net', 'googleadservices.com', 'adsrvr.org',
];
const hostIn = (host: string, list: string[]) => list.some((t) => host === t || host.endsWith(`.${t}`));
const REDIRECT_PARAMS = ['url', 'u', 'q', 'target', 'redirect', 'redirect_url', 'redirecturl', 'dest', 'destination', 'r', 'link', 'to'];

export type LinkResult = { kind: 'ok'; href: string } | { kind: 'cleaned'; href: string } | { kind: 'dropped' } | { kind: 'unsafe' };

function stripTracking(u: URL): { url: URL; changed: boolean } {
  let changed = false;
  for (const k of [...u.searchParams.keys()]) if (isTrackingParam(k)) { u.searchParams.delete(k); changed = true; }
  return { url: u, changed };
}

/** The verdict on one link address (exported for the tests): http, https, mailto and tel only; tracking parameters removed; a tracker host replaced by its target or dropped. */
export function cleanLink(raw: string): LinkResult {
  const href = Array.from(raw).filter((c) => { const n = c.charCodeAt(0); return n > 32 && n !== 127; }).join('');   // no control character or space survives in an address (java\nscript: is javascript:)
  if (/^(?:mailto|tel):/i.test(href)) return { kind: 'ok', href };
  let u: URL;
  try { u = new URL(href); } catch { return { kind: 'unsafe' }; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return { kind: 'unsafe' };
  const host = u.hostname.toLowerCase();
  const viaTracker = hostIn(host, TRACKER_HOSTS) || ((host === 'www.google.com' || host === 'google.com') && u.pathname === '/url');
  if (viaTracker) {
    for (const p of REDIRECT_PARAMS) {
      const v = u.searchParams.get(p);
      if (!v) continue;
      let t: URL;
      try { t = new URL(v); } catch { continue; }
      if ((t.protocol === 'http:' || t.protocol === 'https:') && !hostIn(t.hostname.toLowerCase(), TRACKER_HOSTS)) return { kind: 'cleaned', href: stripTracking(t).url.toString() };
    }
    return { kind: 'dropped' };
  }
  const s = stripTracking(u);
  return s.changed ? { kind: 'cleaned', href: s.url.toString() } : { kind: 'ok', href };
}

const count = (re: RegExp, s: string) => (s.match(re) ?? []).length;
const DATA_IMG = /^data:image\/(png|jpe?g);base64,([A-Za-z0-9+/=\s]+)$/i;

export interface CleanedFooter { html: string; text: string; report: FooterCleanReport; logo: { bytes: Uint8Array; info: LogoInfo } | null }

/** Cleans a footer's HTML (see the file comment). `html` may refer to the logo as `cid:marsa-footer-logo` (a footer that was cleaned before). Throws FooterHtmlTooBig. */
export function cleanFooterHtml(raw: string): CleanedFooter {
  const input = raw.length > FOOTER_HTML_INPUT_MAX ? raw.slice(0, FOOTER_HTML_INPUT_MAX) : raw;
  const noComments = input.replace(/<!--[\s\S]*?-->/g, '');
  const report = emptyReport();
  report.scripts = count(/<script\b/gi, noComments);
  report.eventHandlers = count(/<[a-z][^>]*\s(?:on[a-z]+)\s*=/gi, noComments);
  report.forms = count(/<form\b/gi, noComments);
  report.frames = count(/<(?:iframe|frame|frameset|object|embed|applet)\b/gi, noComments);
  report.headTags = count(/<(?:meta|base|link)\b/gi, noComments);
  report.styleBlocks = count(/<style\b/gi, noComments);
  let logo: CleanedFooter['logo'] = null;
  const html = sanitizeHtml(noComments, {
    allowedTags: ALLOWED_TAGS,
    allowedAttributes: {
      a: ['href', 'title', 'target', 'rel'],
      img: ['src', 'alt', 'title', 'width', 'height'],
      '*': ['style', 'align', 'valign', 'colspan', 'rowspan', 'dir', 'lang', 'width', 'height', 'bgcolor', 'border', 'cellpadding', 'cellspacing', 'color', 'face', 'size'],
    },
    allowedStyles: { '*': Object.fromEntries(SAFE_STYLE_PROPS.map((p) => [p, [SAFE_VALUE]])) },
    allowedSchemes: ['http', 'https', 'mailto', 'tel'],
    allowedSchemesByTag: { img: ['data', 'cid'] },
    allowProtocolRelative: false,
    disallowedTagsMode: 'discard',
    nonTextTags: ['style', 'script', 'textarea', 'option', 'noscript', 'title', 'head'],
    transformTags: {
      a: (_t, a) => {
        if (!a.href) return { tagName: 'span', attribs: {} };
        const v = cleanLink(a.href);
        if (v.kind === 'unsafe') { report.unsafeLinks++; return { tagName: 'span', attribs: {} }; }
        if (v.kind === 'dropped') { report.trackingLinksDropped++; return { tagName: 'span', attribs: {} }; }
        if (v.kind === 'cleaned') report.trackingLinksCleaned++;
        return { tagName: 'a', attribs: { href: v.href, ...(a.title ? { title: a.title } : {}), target: '_blank', rel: 'noreferrer noopener' } };
      },
      img: (_t, a) => {
        const src = String(a.src ?? '').trim();
        const tiny = (v: string | undefined) => v !== undefined && /^\s*[0-2](?:px)?\s*$/.test(v);
        if (src === `cid:${LOGO_CID}`) return { tagName: 'img', attribs: { src, alt: a.alt ?? '', ...(a.width ? { width: a.width } : {}), ...(a.height ? { height: a.height } : {}) } };
        const m = DATA_IMG.exec(src);
        if (m) {
          if (tiny(a.width) || tiny(a.height)) { report.trackingPixels++; return { tagName: 'img', attribs: { src: '' } }; }
          const bytes = new Uint8Array(Buffer.from(m[2]!.replace(/\s+/g, ''), 'base64'));
          try {
            const info = inspectLogo(bytes);
            if (!logo) { logo = { bytes, info }; report.logoTaken = true; return { tagName: 'img', attribs: { src: `cid:${LOGO_CID}`, alt: a.alt ?? '', width: String(info.width), height: String(info.height) } }; }
          } catch { /* refused below */ }
          report.picturesRefused++;
          return { tagName: 'img', attribs: { src: '' } };
        }
        if (/^data:/i.test(src)) { report.picturesRefused++; return { tagName: 'img', attribs: { src: '' } }; }
        let host = '';
        try { host = new URL(src.startsWith('//') ? `https:${src}` : src).hostname.toLowerCase(); } catch { /* not a web address */ }
        if (tiny(a.width) || tiny(a.height) || (host && hostIn(host, TRACKER_HOSTS))) report.trackingPixels++; else report.remotePictures++;
        return { tagName: 'img', attribs: { src: '' } };
      },
    },
    exclusiveFilter: (f) => f.tag === 'img' && !/^(?:cid:marsa-footer-logo)$/.test(String(f.attribs.src ?? '')),
  }).trim();
  if (html.length > FOOTER_HTML_MAX) throw new FooterHtmlTooBig('The footer is longer than 20 KB once cleaned.');
  return { html, text: footerHtmlToText(html), report, logo };
}

/** The plain-text rendition of a cleaned footer: lines, with a link shown as "words (address)" so nothing is lost in a text-only mail. */
export function footerHtmlToText(html: string): string {
  const withLinks = html.replace(/<a\b[^>]*\bhref="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi, (_m, href: string, inner: string) => {
    const label = htmlToText(inner).trim();
    const url = href.replace(/&amp;/g, '&');
    const bare = url.replace(/^(?:mailto:|tel:|https?:\/\/)/i, '').replace(/\/$/, '');
    return !label || label.replace(/\/$/, '') === bare || label === url ? ` ${url.replace(/^mailto:/i, '')} ` : `${label} (${url.replace(/^mailto:/i, '')})`;
  });
  return htmlToText(withLinks.replace(/<img\b[^>]*>/gi, ''));
}
