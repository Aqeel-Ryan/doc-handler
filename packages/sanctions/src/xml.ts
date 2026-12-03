/**
 * A small, safe XML reader for list files. It builds a plain tree and does nothing else:
 *  - the DOCTYPE (and any internal subset with ENTITY definitions) is cut out before reading and never processed, so there is no entity expansion and no external reference is ever followed;
 *  - only the five standard entities and numeric character references are decoded; any other &name; stays as the literal text it is;
 *  - namespaces and prefixes are dropped from names; CDATA is read as text; comments and processing instructions are skipped;
 *  - caps: the text length, the number of elements and the nesting depth (a file past them is refused, not cut short).
 * It is not a validator.
 */
export interface XNode { name: string; attrs: Record<string, string>; children: XNode[]; text: string }

export const XML_LIMITS = { maxChars: 21_000_000, maxNodes: 1_500_000, maxDepth: 64 } as const;

const ENT: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const decode = (s: string) => s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
  if (e[0] === '#') { const n = e[1]!.toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m; }
  return ENT[e.toLowerCase()] ?? m;
});
const local = (n: string) => n.replace(/^.*:/, '');

export class XmlError extends Error {}

/** Removes every <!DOCTYPE ...> declaration, quote-aware and bracket-aware, so an internal subset full of ENTITY definitions (even one with ">" or "]" inside a value) goes whole. */
export function stripDoctype(src: string): string {
  let out = '';
  let i = 0;
  const re = /<!DOCTYPE/gi;
  for (;;) {
    re.lastIndex = i;
    const m = re.exec(src);
    if (!m) return out + src.slice(i);
    out += src.slice(i, m.index);
    let j = m.index + m[0].length, depth = 0, quote = '';
    for (; j < src.length; j++) {
      const c = src[j]!;
      if (quote) { if (c === quote) quote = ''; continue; }
      if (c === '"' || c === "'") quote = c;
      else if (c === '[') depth++;
      else if (c === ']') depth = Math.max(0, depth - 1);
      else if (c === '>' && depth === 0) break;
    }
    if (j >= src.length) throw new XmlError('This is not well-formed XML (the DOCTYPE is not closed).');
    i = j + 1;
  }
}

export function parseXml(input: string): XNode {
  if (input.length > XML_LIMITS.maxChars) throw new XmlError('This XML file is too large to read.');
  const src = stripDoctype(input.replace(/^\uFEFF/, ''));
  const root: XNode = { name: '#root', attrs: {}, children: [], text: '' };
  const stack: XNode[] = [root];
  let nodes = 0;
  const re = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[([\s\S]*?)\]\]>|<(\/?)([A-Za-z_][\w:.-]*)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g;
  let m: RegExpExecArray | null;
  let last = 0;
  while ((m = re.exec(src))) {
    if (m.index !== last) throw new XmlError('This is not well-formed XML (unexpected content).');
    last = re.lastIndex;
    const top = stack[stack.length - 1]!;
    if (m[1] !== undefined) top.text += m[1];
    else if (m[3]) {
      const name = local(m[3]);
      if (m[2]) {
        if (stack.length < 2 || top.name !== name) throw new XmlError(`This is not well-formed XML (</${name}> does not match <${top.name}>).`);
        stack.pop();
      } else {
        if (++nodes > XML_LIMITS.maxNodes) throw new XmlError('This XML file has too many elements to read.');
        const attrs: Record<string, string> = {};
        for (const a of (m[4] ?? '').matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) attrs[local(a[1]!)] = decode(a[2] ?? a[3] ?? '');
        const node: XNode = { name, attrs, children: [], text: '' };
        top.children.push(node);
        if (!m[5]) {
          stack.push(node);
          if (stack.length > XML_LIMITS.maxDepth) throw new XmlError('This XML file is nested too deeply to read.');
        }
      }
    } else if (m[6] !== undefined) top.text += decode(m[6]);
  }
  if (last !== src.length) throw new XmlError('This is not well-formed XML (it stops in the middle of a tag).');
  if (stack.length !== 1) throw new XmlError('This is not well-formed XML (a tag is not closed).');
  const el = root.children[0];
  if (!el) throw new XmlError('There is no XML content.');
  return el;
}

export const kids = (n: XNode, name: string): XNode[] => n.children.filter((c) => c.name === name);
export const kid = (n: XNode, name: string): XNode | undefined => n.children.find((c) => c.name === name);
export const txt = (n: XNode | undefined): string => (n ? n.text.replace(/\s+/g, ' ').trim() : '');
export const kidText = (n: XNode, name: string): string => txt(kid(n, name));
