import { footerSnapshot, fetchLogo, LOGO_CID, type FooterContext, type FooterDraftKind } from '@spot/kernel';

/**
 * Footers for ORDINARY mail (the provider's draft) and the footer's place in a body. The footer itself (what it is, how it is rendered, how an RFQ draft stores its snapshot, `footerOnReplies`, the
 * hash part) lives in the kernel (packages/kernel/src/footer.ts) so every package that writes an rfq_message draft can use it; DECISIONS 36, step 3c part 2.
 */
export {
  footerSnapshot, stampFooter, footerOwner, footerOnReplies, footerColumns, footerHashPart, fetchLogo, renderFooter, cleanLines, cleanLine, logoRefOf, FooterUnavailable,
  type FooterColumns, type FooterContext, type FooterDraftKind, type FooterLogoRef, type FooterObjects, type FooterRow, type FooterSnapshot,
} from '@spot/kernel';

/** A picture the HTML refers to as `cid:<contentId>` (the footer's logo): sent inside the mail, never fetched from the web. */
export interface InlineImage { contentId: string; type: string; name: string; bytes: Uint8Array }

/** The parts of one mail's body. `html` is the sanitised HTML part, `text` the plain-text part of the SAME words; `inline` the cid pictures `html` uses. */
export interface MailParts { text: string; html: string; inline: InlineImage[] }

/** The footer's place in a plain-text part: the signature separator "-- " (RFC 3676: two hyphens and a SPACE, on a line of its own), then the footer's lines. The ONE place that writes it: creation (insertFooter) and every autosave (plainTextOf) both come here. */
export const footerTextBlock = (lines: string): string => `-- \n${lines}`;

const LEADING_BREAK = /^(\s*<div><br><\/div>)/;
/** Puts the footer into a body: after the person's own blank line when the body starts with one (so a reply's quoted original stays below), else after <body>, else at the end. Never twice. */
export function insertFooter(parts: MailParts, f: { html: string; text: string }, inline: InlineImage[], where: 'after_words' | 'before_quote' = 'before_quote'): MailParts {
  if (parts.html.includes('data-marsa-footer')) return parts;
  let html: string;
  const lead = LEADING_BREAK.exec(parts.html);
  const body = /<body\b[^>]*>/i.exec(parts.html);
  if (!parts.html) html = f.html;
  else if (lead) html = `${lead[1]}${f.html}${parts.html.slice(lead[1]!.length)}`;
  else if (body) html = `${parts.html.slice(0, body.index + body[0].length)}${f.html}${parts.html.slice(body.index + body[0].length)}`;
  else html = where === 'after_words' ? `${parts.html}${f.html}` : `${f.html}${parts.html}`;
  const block = footerTextBlock(f.text);
  let text: string;
  if (!parts.text.trim()) text = `\n\n${block}`;
  else if (parts.text.startsWith('\n\n')) text = `\n\n${block}\n\n${parts.text.slice(2)}`;
  else text = where === 'after_words' ? `${parts.text.replace(/\s+$/, '')}\n\n${block}` : `\n\n${block}\n\n${parts.text}`;
  return { text, html, inline: [...parts.inline, ...inline] };
}

/**
 * Plain drafts: the footer goes into the parts the provider's draft is made from. A person without a footer gets the parts back unchanged. A footer with a logo needs the object store (ctx.objects):
 * when the logo cannot be read this throws FooterUnavailable and no draft is made (the API says so plainly).
 */
export async function applyFooter(draftKind: FooterDraftKind, userId: string, parts: MailParts, ctx: FooterContext = {}): Promise<MailParts> {
  const snap = await footerSnapshot(draftKind, userId, ctx);
  if (!snap) return parts;
  const inline: InlineImage[] = [];
  if (snap.logo) inline.push({ contentId: LOGO_CID, type: snap.logo.type, name: snap.logo.type === 'image/png' ? 'logo.png' : 'logo.jpg', bytes: await fetchLogo(ctx.objects, snap.logo) });
  return insertFooter(parts, snap, inline, draftKind === 'plain.new' ? 'after_words' : 'before_quote');
}

