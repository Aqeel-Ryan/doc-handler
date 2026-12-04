// Help from the screen guides only (docs/guides). Lexical retrieval over their sections; no embeddings, no company data.
import fs from 'node:fs';
import path from 'node:path';
import { passageWithPlaceholders } from './guide-names.ts';

export interface Passage { screen: string; heading: string; text: string; route: string; file: string }
export const GUIDES_DIR = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../../docs/guides');

export function loadGuides(dir = GUIDES_DIR): Passage[] {
  const out: Passage[] = [];
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.md') && f !== 'README.md').sort()) {
    const raw = fs.readFileSync(path.join(dir, file), 'utf8').replace(/<!--[\s\S]*?-->/g, '');
    const m = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(raw);
    if (!m) continue;
    const field = (n: string) => new RegExp(`^${n}:\\s*(.+)$`, 'm').exec(m[1]!)?.[1]?.trim() ?? '';
    const screen = field('screen'), route = /\/[a-z0-9<>/-]*/.exec(field('path'))?.[0] ?? '/rfqs';
    for (const part of m[2]!.split(/^## /m).slice(1)) {
      const nl = part.indexOf('\n');
      out.push({ screen, route, file, heading: part.slice(0, nl).trim(), text: part.slice(nl + 1).trim() });
    }
  }
  return out;
}

const STOP = new Set(('the a an to of in on for how do i can is are what where when it my me and or with does this that from be there get').split(' '));
const terms = (s: string) => [...new Set((s.toLowerCase().match(/[a-z]{2,}/g) ?? []).filter((w) => !STOP.has(w)).map((w) => w.replace(/(ing|ed|es|s)$/, '')).filter((w) => w.length >= 2))];
let cache: Passage[] | null = null;

/** At most `n` passages; an empty list means the guides do not cover it. */
export function searchGuides(query: string, n = 4, passages: Passage[] = (cache ??= loadGuides())): Passage[] {
  const q = terms(query);
  if (!q.length) return [];
  const scored = passages.map((p) => {
    const title = `${p.screen} ${p.heading}`.toLowerCase(), body = p.text.toLowerCase();
    const hit = q.filter((w) => title.includes(w) || body.includes(w));
    const score = hit.reduce((a, w) => a + (title.includes(w) ? 3 : 1) + Math.min(2, body.split(w).length - 1) * 0.5, 0);
    return { p, score, hits: hit.length };
  }).filter((x) => x.hits >= Math.min(2, q.length) && x.score >= 2).sort((a, b) => b.hits - a.hits || b.score - a.score);
  return scored.slice(0, n).map((x) => passageWithPlaceholders({ ...x.p, text: x.p.text.slice(0, 900) }));
}
