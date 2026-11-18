/** What a person typed (or tapped) on WhatsApp, as a command. Pure: no database, no network. */

export type Command =
  | { kind: 'help' }
  | { kind: 'status'; arg: string | null }
  | { kind: 'shipments' }
  | { kind: 'summary'; id: string }
  | { kind: 'jobs' }
  | { kind: 'review' }
  | { kind: 'unlink' }
  | { kind: 'open'; target: 'shipment' | 'job'; id: string }
  | { kind: 'values'; id: string }
  | { kind: 'unknown' };

const HELLO = new Set(['hi', 'hello', 'hey', 'start', 'menu', 'help', '?', 'hola', 'salam', 'marhaba']);
// A shipment or job reference: letters, a dash, then digits or more groups (MRS-4448, JOB-2026-0001).
const REFERENCE = /^[A-Za-z]{2,8}(?:-[A-Za-z0-9]{2,12}){1,3}$/;

/** The menu: 1 Status (open shipments), 2 My jobs, 3 To confirm. Replying with the digit works like choosing from the list. */
export const CARD_NUMBERS: Record<string, Command> = { '1': { kind: 'shipments' }, '2': { kind: 'jobs' }, '3': { kind: 'review' } };

/** A button's id carries its command: `open:shipment:<uuid>`, `open:job:<uuid>`, `values:<uuid>`, or a plain command word. */
export function parseButton(id: string): Command {
  const [a, b, c] = id.split(':');
  const uuid = (s?: string) => (s && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s) ? s : null);
  if (a === 'open' && (b === 'shipment' || b === 'job') && uuid(c)) return { kind: 'open', target: b, id: c! };
  if (a === 'values' && uuid(b)) return { kind: 'values', id: b! };
  if (a === 'status' && uuid(b)) return { kind: 'summary', id: b! };
  if (a === 'status' || a === 'shipments') return { kind: 'shipments' };
  if (a === 'jobs') return { kind: 'jobs' };
  if (a === 'review') return { kind: 'review' };
  if (a === 'help') return { kind: 'help' };
  return { kind: 'unknown' };
}

export function parseText(raw: string): Command {
  const text = raw.trim().replace(/\s+/g, ' ');
  if (!text || text.length > 200) return { kind: 'unknown' };
  if (CARD_NUMBERS[text]) return CARD_NUMBERS[text]!;
  const m = text.match(/^\/?(\S+)(?: (.*))?$/);
  const word = (m?.[1] ?? '').toLowerCase().replace(/[!.,]+$/, '');
  const rest = (m?.[2] ?? '').trim();
  if (HELLO.has(word)) return { kind: 'help' };
  if (word === 'status' || word === 'shipments') { const arg = rest.replace(/^(of|for)\s+/i, ''); return arg ? { kind: 'status', arg } : { kind: 'shipments' }; }
  if (word === 'jobs' || (word === 'job' && !rest)) return { kind: 'jobs' };
  if (word === 'review' || word === 'confirm') return { kind: 'review' };
  if (word === 'unlink' || word === 'disconnect') return { kind: 'unlink' };
  // A reference on its own is a question about it.
  if (!rest && REFERENCE.test(text)) return { kind: 'status', arg: text };
  return { kind: 'unknown' };
}
