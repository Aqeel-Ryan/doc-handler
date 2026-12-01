import { MESSAGE_TEMPLATES } from './message-catalog.ts';

/**
 * Message codes (D-63). The server composes some text in English for people to read (errors, timeline entries). So the web can show it in the reader's language, the API sends the
 * TEMPLATE it was composed from as `code` and the pieces filled in as `params`, beside the English `message` (which stays the fallback and what logs show). The templates are the
 * catalogue in message-catalog.ts, generated from the source; `codify` recognises a composed message by its template.
 */
export interface Coded { code: string; params: Record<string, string> }

interface Entry { template: string; re: RegExp; names: string[]; fixed: number }
let compiled: Entry[] | null = null;
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function compile(): Entry[] {
  return MESSAGE_TEMPLATES.map((template) => {
    const names: string[] = [];
    const parts = template.split(/(\{[A-Za-z0-9_]+\})/);
    const src = parts.map((p) => { const m = /^\{([A-Za-z0-9_]+)\}$/.exec(p); if (m) { names.push(m[1]!); return '([\\s\\S]*?)'; } return esc(p); }).join('');
    return { template, re: new RegExp(`^${src}$`), names, fixed: template.replace(/\{[A-Za-z0-9_]+\}/g, '').length };
  }).sort((a, b) => b.fixed - a.fixed);   // the most specific (longest fixed text) first
}

/** The template a composed message came from, with its parameters; null when it matches none (it is then shown as written). */
export function codify(message: string, templates?: readonly string[]): Coded | null {
  if (!message) return null;
  const list = templates ? null : (compiled ??= compile());
  const entries = list ?? ((): Entry[] => { const keep = MESSAGE_TEMPLATES; void keep; return compile().filter((e) => templates!.includes(e.template)); })();
  for (const e of entries) {
    const m = e.re.exec(message);
    if (!m) continue;
    if (e.names.length === 0 && e.fixed === 0) continue;
    const params: Record<string, string> = {};
    e.names.forEach((n, i) => { params[n] = m[i + 1] ?? ''; });
    return { code: e.template, params };
  }
  return null;
}
