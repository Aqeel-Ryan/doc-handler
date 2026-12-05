import sanitizeHtml from 'sanitize-html';

/**
 * A received mail's HTML, cleaned on the server before it is ever sent to a browser (MARSA-SEC-011). The page it is shown in is sealed as well (sandboxed frame, a CSP that loads nothing), but
 * a frame can still navigate itself, so what is dangerous is removed here: no meta refresh, base, link, style block, form, frame, object, embed or script; no event attributes; links only to
 * http, https, mailto and tel, opened in a new tab without a referrer; pictures only when they came inside the mail (data:image, not SVG); and only plain formatting in style attributes
 * (no position, no url(), no @import, no expression). Remote pictures are dropped, which also stops tracking pixels from telling the sender the mail was opened.
 */
export const SAFE_VALUE = /^(?!.*(?:url\s*\(|expression|javascript:|@import|behavior|-moz-binding|\\)).*$/i;
export const SAFE_STYLE_PROPS = ['color', 'background-color', 'font-family', 'font-size', 'font-style', 'font-weight', 'line-height', 'text-align', 'text-decoration', 'text-transform', 'letter-spacing', 'white-space', 'vertical-align',
  'margin', 'margin-top', 'margin-bottom', 'margin-left', 'margin-right', 'padding', 'padding-top', 'padding-bottom', 'padding-left', 'padding-right',
  'border', 'border-top', 'border-bottom', 'border-left', 'border-right', 'border-collapse', 'border-color', 'border-style', 'border-width', 'width', 'height', 'max-width', 'min-width', 'direction'];
export const IMG_DATA = /^data:image\/(?:png|jpe?g|gif|webp);base64,[A-Za-z0-9+/=\s]+$/i;
export const ALLOWED_TAGS = ['a', 'abbr', 'b', 'big', 'blockquote', 'br', 'caption', 'center', 'code', 'col', 'colgroup', 'dd', 'div', 'dl', 'dt', 'em', 'font', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'hr', 'i', 'img', 'li', 'ol', 'p', 'pre',
  's', 'small', 'span', 'strike', 'strong', 'sub', 'sup', 'table', 'tbody', 'td', 'tfoot', 'th', 'thead', 'tr', 'tt', 'u', 'ul'];

export function sanitizeMailHtml(html: string): string {
  return sanitizeHtml(html, {
    allowedTags: ALLOWED_TAGS,
    allowedAttributes: {
      a: ['href', 'title', 'target', 'rel'],
      img: ['src', 'alt', 'title', 'width', 'height'],
      '*': ['style', 'align', 'valign', 'colspan', 'rowspan', 'dir', 'lang', 'width', 'height', 'bgcolor', 'border', 'cellpadding', 'cellspacing', 'color', 'face', 'size', 'data-marsa-footer'],
    },
    allowedStyles: { '*': Object.fromEntries(SAFE_STYLE_PROPS.map((p) => [p, [SAFE_VALUE]])) },
    allowedSchemes: ['http', 'https', 'mailto', 'tel'],
    allowedSchemesByTag: { img: ['data', 'cid'] },
    allowProtocolRelative: false,
    disallowedTagsMode: 'discard',
    nonTextTags: ['style', 'script', 'textarea', 'option', 'noscript', 'title', 'head'],
    transformTags: { a: (_t, a) => ({ tagName: 'a', attribs: { ...(a.href ? { href: a.href } : {}), ...(a.title ? { title: a.title } : {}), target: '_blank', rel: 'noreferrer noopener' } }) },
    // the one cid picture allowed is the writer's own footer logo (a draft being edited keeps it; it is resolved only from the sender's own footer, never from the web)
    exclusiveFilter: (f) => f.tag === 'img' && !IMG_DATA.test(String(f.attribs.src ?? '')) && String(f.attribs.src ?? '') !== 'cid:marsa-footer-logo',
  });
}
