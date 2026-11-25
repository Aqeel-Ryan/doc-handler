import { Fragment, type ReactNode } from 'react';

/**
 * Readable Markdown for the assistant's answers: paragraphs, bold, italics, code, bullet and numbered lists, and tables. Built as React elements (nothing is injected as HTML), links only to this app's
 * own addresses or https. A small reader on purpose: the assistant writes plain answers, not documents.
 */
const inline = (text: string, key: string): ReactNode[] => {
  const out: ReactNode[] = [];
  const re = /(\*\*[^*]+\*\*|`[^`]+`|\*[^*]+\*|\[[^\]]+\]\((?:\/|https:\/\/)[^)\s]*\))/g;
  let last = 0, m: RegExpExecArray | null, i = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const t = m[0]!;
    if (t.startsWith('**')) out.push(<strong key={`${key}b${i}`}>{t.slice(2, -2)}</strong>);
    else if (t.startsWith('`')) out.push(<code key={`${key}c${i}`}>{t.slice(1, -1)}</code>);
    else if (t.startsWith('[')) { const [, label, href] = /^\[([^\]]+)\]\(([^)]*)\)$/.exec(t)!; out.push(<a key={`${key}a${i}`} href={href}>{label}</a>); }
    else out.push(<em key={`${key}e${i}`}>{t.slice(1, -1)}</em>);
    last = m.index + t.length; i++;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
};

const cells = (line: string) => line.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());

export function Markdown({ text }: { text: string }) {
  const lines = text.replace(/\r/g, '').split('\n');
  const blocks: ReactNode[] = [];
  let i = 0, n = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    if (!line.trim()) { i++; continue; }
    if (/^\s*\|.*\|\s*$/.test(line) && /^\s*\|?\s*:?-{2,}/.test(lines[i + 1] ?? '')) {
      const head = cells(line); i += 2;
      const rows: string[][] = [];
      while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i]!)) rows.push(cells(lines[i++]!));
      blocks.push(
        <div className="md-table" key={`t${n++}`}><table><thead><tr>{head.map((h, k) => <th key={k}>{inline(h, `h${k}`)}</th>)}</tr></thead>
          <tbody>{rows.map((r, a) => <tr key={a}>{head.map((_, k) => <td key={k}>{inline(r[k] ?? '', `r${a}${k}`)}</td>)}</tr>)}</tbody></table></div>,
      );
      continue;
    }
    const li = /^\s*([-*]|\d+\.)\s+(.*)$/.exec(line);
    if (li) {
      const ordered = /\d/.test(li[1]!);
      const items: string[] = [];
      while (i < lines.length) { const x = /^\s*([-*]|\d+\.)\s+(.*)$/.exec(lines[i]!); if (!x) break; items.push(x[2]!); i++; }
      const Tag = ordered ? 'ol' : 'ul';
      blocks.push(<Tag key={`l${n++}`}>{items.map((t, k) => <li key={k}>{inline(t, `i${k}`)}</li>)}</Tag>);
      continue;
    }
    const para: string[] = [];
    while (i < lines.length && lines[i]!.trim() && !/^\s*([-*]|\d+\.)\s+/.test(lines[i]!) && !/^\s*\|.*\|\s*$/.test(lines[i]!)) para.push(lines[i++]!);
    blocks.push(<p key={`p${n++}`}>{para.map((t, k) => <Fragment key={k}>{k > 0 && <br />}{inline(t, `p${k}`)}</Fragment>)}</p>);
  }
  return <div className="md" dir="auto">{blocks}</div>;
}
