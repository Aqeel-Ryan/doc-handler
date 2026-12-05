import sanitizeHtml from 'sanitize-html';
import { ALLOWED_TAGS, IMG_DATA, SAFE_STYLE_PROPS, SAFE_VALUE } from '../html-sanitize.ts';

/**
 * A received mail's HTML for the inbox reading pane. The allow-list is the one `sanitizeMailHtml` already uses (sanitize-html, maintained, in the repo): no script, style block,
 * form, frame, object, embed, link, base or meta; no event attributes; links only http, https, mailto and tel (new tab, no referrer); only plain formatting in style attributes
 * (no position, no url(), no @import, no expression). On top of that, for the inbox:
 *   - a picture that came inside the mail (cid:) is put in as a small data: image (only png, jpeg, gif, webp; never SVG), looked up in `cid`;
 *   - a REMOTE picture (http, https) is held back by default and counted: it would tell the sender the mail was opened, and its address can carry a person's identity.
 *     With `showImages` (the person pressed "Show images" for this mail) https pictures are let through, with no referrer; plain http never is.
 * The page the HTML is shown in is sandboxed and its CSP loads nothing but images of the mail itself: this is the second wall, not the only one.
 */
export interface InboxHtmlOptions {
  /** Content-ID (without angle brackets, lower case) to a data: URI of that inline picture. */
  cid?: ReadonlyMap<string, string>;
  showImages?: boolean;
}

export function sanitizeInboxHtml(html: string, o: InboxHtmlOptions = {}): { html: string; remoteBlocked: number } {
  let blocked = 0;
  const out = sanitizeHtml(html, {
    allowedTags: ALLOWED_TAGS,
    allowedAttributes: {
      a: ['href', 'title', 'target', 'rel'],
      img: ['src', 'alt', 'title', 'width', 'height', 'referrerpolicy'],
      '*': ['style', 'align', 'valign', 'colspan', 'rowspan', 'dir', 'lang', 'width', 'height', 'bgcolor', 'border', 'cellpadding', 'cellspacing', 'color', 'face', 'size'],
    },
    allowedStyles: { '*': Object.fromEntries(SAFE_STYLE_PROPS.map((p) => [p, [SAFE_VALUE]])) },
    allowedSchemes: ['http', 'https', 'mailto', 'tel'],
    allowedSchemesByTag: { img: ['data', 'https', 'http'] },
    allowProtocolRelative: false,
    disallowedTagsMode: 'discard',
    nonTextTags: ['style', 'script', 'textarea', 'option', 'noscript', 'title', 'head'],
    transformTags: {
      a: (_t, a) => ({ tagName: 'a', attribs: { ...(a.href ? { href: a.href } : {}), ...(a.title ? { title: a.title } : {}), target: '_blank', rel: 'noreferrer noopener' } }),
      img: (_t, a) => {
        const src = String(a.src ?? '').trim();
        const keep = { ...(a.alt ? { alt: a.alt } : {}), ...(a.title ? { title: a.title } : {}), ...(a.width ? { width: a.width } : {}), ...(a.height ? { height: a.height } : {}) };
        if (/^cid:/i.test(src)) {
          const data = o.cid?.get(src.slice(4).trim().replace(/^<|>$/g, '').toLowerCase());
          return { tagName: 'img', attribs: data ? { ...keep, src: data } : { ...keep, src: '' } };
        }
        if (IMG_DATA.test(src)) return { tagName: 'img', attribs: { ...keep, src } };
        if (/^https:\/\//i.test(src) && o.showImages) return { tagName: 'img', attribs: { ...keep, src, referrerpolicy: 'no-referrer' } };
        if (/^(https?:)?\/\//i.test(src)) blocked++;
        return { tagName: 'img', attribs: { ...keep, src: '' } };
      },
    },
    exclusiveFilter: (f) => f.tag === 'img' && !f.attribs.src,
  });
  return { html: out, remoteBlocked: blocked };
}
