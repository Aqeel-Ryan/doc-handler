import { Fragment, type ReactNode } from 'react';

/**
 * Aqeel's answers are plain text: paragraphs and lines starting "- " (a list). Built as React elements only, so nothing in an answer can become HTML or a link
 * (the links are the "Records used" the API sends beside the answer).
 */
export function Markdown({ text }: { text: string }) {
  const blocks: ReactNode[] = [];
  let para: string[] = [], items: string[] = [];
  const flush = () => {
    if (para.length) { const lines = para; blocks.push(<p key={blocks.length} dir="auto">{lines.map((l, i) => <Fragment key={i}>{i > 0 && <br />}{l}</Fragment>)}</p>); para = []; }
    if (items.length) { blocks.push(<ul key={blocks.length}>{items.map((l, i) => <li key={i} dir="auto">{l}</li>)}</ul>); items = []; }
  };
  for (const line of text.replace(/\r/g, '').split('\n')) {
    if (!line.trim()) flush();
    else if (/^\s*- /.test(line)) { if (para.length) flush(); items.push(line.replace(/^\s*- /, '')); }
    else { if (items.length) flush(); para.push(line); }
  }
  flush();
  return <div className="md">{blocks}</div>;
}
