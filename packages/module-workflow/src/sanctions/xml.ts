/**
 * A small, safe XML reader for list files. It builds a plain tree and does nothing else: no DOCTYPE or entity definitions are processed (so no entity expansion), no external
 * references are followed, namespaces and prefixes are dropped from names, and CDATA and the five standard entities (and numeric ones) are decoded. It is not a validator.
 */
export interface XNode { name: string; attrs: Record<string, string>; children: XNode[]; text: string }

const ENT: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const decode = (s: string) => s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
  if (e[0] === '#') { const n = e[1]!.toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m; }
  return ENT[e.toLowerCase()] ?? m;
});
const local = (n: string) => n.replace(/^.*:/, '');

export class XmlError extends Error {}

export function parseXml(input: string): XNode {
  const src = input.replace(/^\uFEFF/, '').replace(/<!DOCTYPE[^>[]*(\[[\s\S]*?\])?\s*>/i, '');
  const root: XNode = { name: '#root', attrs: {}, children: [], text: '' };
  const stack: XNode[] = [root];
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
        const attrs: Record<string, string> = {};
        for (const a of (m[4] ?? '').matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) attrs[local(a[1]!)] = decode(a[2] ?? a[3] ?? '');
        const node: XNode = { name, attrs, children: [], text: '' };
        top.children.push(node);
        if (!m[5]) stack.push(node);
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
