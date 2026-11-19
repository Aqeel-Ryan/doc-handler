/**
 * A forwarded mail: what the person who forwarded it wrote, and the ORIGINAL mail inside (its sender, subject and text). Salespeople receive
 * enquiries on their own inbox or WhatsApp and forward them to the Sales mailbox; the enquiry is the original customer's, not the forwarder's.
 */
export interface Forwarded { from: string | null; fromName: string | null; subject: string | null; body: string; note: string }

const SEPARATOR = [/^\s*-{2,}\s*(?:forwarded message|original message)\s*-{0,}\s*$/i, /^\s*begin forwarded message:?\s*$/i, /^\s*_{8,}\s*$/, /^\s*(?:-{2,}\s*)?(?:forwarded|fwd)\s*:?\s*-{0,}\s*$/i, /^\s*[-]{2,}\s*(?:الرسالة المعاد توجيهها|رسالة محولة)\s*[-]*\s*$/];
const HEAD = /^\s*(?:from|de|von|من)\s*:\s*(.*)$/i;
const FOLLOW = /^\s*(?:sent|date|to|cc|subject|envoy|objet|an|betreff|إلى|التاريخ|الموضوع)\s*:/i;
const ADDR = /([A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,})/i;

export function parseForward(body: string): Forwarded | null {
  const lines = body.split(/\r?\n/);
  const sep = lines.findIndex((l) => SEPARATOR.some((re) => re.test(l)));
  // Outlook and some phones put the header block straight under a line or two of the forwarder's own words.
  let head = lines.findIndex((l, i) => HEAD.test(l) && lines.slice(i + 1, i + 5).filter((x) => FOLLOW.test(x)).length >= 2);
  if (sep < 0 && head < 0) return null;
  if (head < 0 || (sep >= 0 && sep < head && lines.slice(sep + 1, head).every((l) => !l.trim() || SEPARATOR.some((re) => re.test(l))))) head = lines.findIndex((l, i) => i > sep && HEAD.test(l));
  const start = sep >= 0 && (head < 0 || sep <= head) ? sep : head;
  const note = lines.slice(0, start).join('\n').trim();
  let i = head >= 0 ? head : start + 1;
  let from: string | null = null; let fromName: string | null = null; let subject: string | null = null;
  if (head >= 0) {
    for (; i < lines.length; i++) {
      const l = lines[i]!;
      if (!l.trim() && i > head) { i++; break; }
      const f = HEAD.exec(l);
      if (f && i === head) { from = ADDR.exec(f[1]!)?.[1]?.toLowerCase() ?? null; fromName = f[1]!.replace(/<[^>]*>/g, '').replace(ADDR, '').replace(/["']/g, '').trim() || null; }
      else if (/^\s*(?:subject|objet|betreff|الموضوع)\s*:/i.test(l)) subject = l.replace(/^\s*[^:]+:\s*/, '').trim() || null;
    }
  } else {
    i = start + 1;
  }
  return { from, fromName, subject, body: lines.slice(i).join('\n').trim(), note };
}

export const hasForwardBlock = (body: string) => parseForward(body) !== null;
