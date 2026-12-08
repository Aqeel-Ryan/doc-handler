// whatsapp-chat-read (round 4.5): the customer line's chat reader. 20 SYNTHETIC English chats (fixtures/whatsapp-chats/chats.json; W7: English only), RFQ chats (some sent as fragments over several
// messages), not-RFQ chats, and chats with a name and a phone number that the name shield must replace. Each chat goes through the SAME path the customer line uses
// (packages/intake/src/whatsapp/process.ts rfqFromChat): the messages joined with a newline, read by readEnquiry as a mail with no sender and no subject, through the name-shield gateway in replay.
// Units scored: per chat "read as an enquiry or not" (the truth's `enquiry`), every truth field of an RFQ chat (mode, places, container type and count, weight, volume, ready date, Incoterm,
// dangerous goods, reefer), and every `mustHide` string (right = absent from the SHIELDED text the model is sent). A chat whose request has no cassette is "pending re-record" (left out); until at
// least one chat has a model reading (the recording run, tools/scripts/record-whatsapp-cases.ts) the eval has no score at all (pending), so a rules-only answer is never taken as its baseline.
import fs from 'node:fs';
import path from 'node:path';
import { readEnquiry, type EnquiryResult } from '../packages/intake/src/read/enquiry.ts';
import { resolver as RESOLVER } from '../packages/intake/test/fixtures/ports.ts';
import type { JsonReader, JsonTask } from '../packages/kernel/src/index.ts';
import { CassetteMissing } from '../packages/llm/src/index.ts';
import type { PendingReader } from '../fixtures/shield/reader.ts';
import { replayReader, type Eval } from './lib.ts';

export interface ChatTruth { enquiry: boolean; mode?: string; origin?: string; dest?: string; containerType?: string; count?: number; kg?: number; cbm?: number; readyDate?: string; incoterm?: string; dangerousGoods?: boolean; reefer?: boolean }
export interface Chat { id: string; kind: string; messages: string[]; mustHide?: string[]; truth: ChatTruth }
const FILE = path.resolve(import.meta.dirname, '../fixtures/whatsapp-chats/chats.json');
/** The chats (also read by tools/scripts/record-whatsapp-cases.ts). */
export const CHATS = (): Chat[] => (JSON.parse(fs.readFileSync(FILE, 'utf8')) as { chats: Chat[] }).chats;
/** The date line of every request: the recording run must use the same (the cassette key holds the whole text). */
export const WHATSAPP_TODAY = new Date('2026-12-08T00:00:00Z');
/** A chat as the customer line reads it: the messages joined with a newline, no sender, no subject (process.ts wordsOf / rfqFromChat). */
export const chatMail = (c: Chat) => ({ from: null, fromName: null, subject: '', body: c.messages.join('\n') });
export const chatContext = (reader: JsonReader | null) => ({ reader, resolver: RESOLVER, companyCountry: 'QA', today: WHATSAPP_TODAY });

const near = (a: number | null | undefined, b: number) => typeof a === 'number' && Math.abs(a - b) / Math.max(1, Math.abs(b)) < 0.02;
/** Each truth field against the reading: [field, right?]. A chat not read as an enquiry gets every field wrong. */
export function scoreChat(c: Chat, r: EnquiryResult): Array<[string, boolean]> {
  const t = c.truth;
  const read = r.status === 'read' ? r.read : null;
  const out: Array<[string, boolean]> = [['enquiry', t.enquiry === !!read]];
  if (!t.enquiry) return out;
  const code = (p: { status: string; code?: string } | undefined) => (p && p.status === 'known' ? p.code : null);
  const eq = read?.equipment ?? {};
  const checks: Array<[keyof ChatTruth, () => boolean]> = [
    ['mode', () => read?.mode === t.mode],
    ['origin', () => code(read?.origin as never) === t.origin],
    ['dest', () => code(read?.dest as never) === t.dest],
    ['containerType', () => (eq.container_type ?? '').toUpperCase() === t.containerType],
    ['count', () => eq.count === t.count],
    ['kg', () => near(read?.cargo.weightKg ?? eq.kg, t.kg!)],
    ['cbm', () => near(read?.cargo.volumeCbm ?? eq.cbm, t.cbm!)],
    ['readyDate', () => read?.cargo.readyDate === t.readyDate],
    ['incoterm', () => (read?.cargo.incoterm ?? '').toUpperCase() === t.incoterm],
    ['dangerousGoods', () => read?.cargo.dangerousGoods === t.dangerousGoods],
    ['reefer', () => read?.cargo.reefer === t.reefer],
  ];
  for (const [k, ok] of checks) if (t[k] !== undefined) out.push([k, !!read && ok()]);
  return out;
}

/** One chat through the product's reader with the replay reader: the result, whether its request has no recording, whether the model was asked, and the mustHide strings found in the SHIELDED text. */
export async function readChat(c: Chat, reader: PendingReader): Promise<{ result: EnquiryResult; pending: boolean; asked: boolean; leaked: string[] }> {
  let pending = false, asked = false;
  const leaked = new Set<string>();
  const spy = {
    id: 'replay', get failures() { return reader.failures; },
    readJson: async (t: JsonTask) => {
      asked = true;
      const s = await reader.gateway.shield(t);
      if ('task' in s) for (const h of c.mustHide ?? []) if (s.task.text.includes(h)) leaked.add(h);
      try { return await reader.readJson(t); } catch (e) { if (e instanceof CassetteMissing) pending = true; throw e; }
    },
  };
  const result = await readEnquiry(chatMail(c), chatContext(spy as JsonReader));
  return { result, pending, asked, leaked: [...leaked] };
}

export const evals: Eval[] = [{
  name: 'whatsapp-chat-read', task: 'enquiry (WhatsApp chats)', what: 'the customer line\'s chat reader: enquiry or not, fields right, and names/phones hidden from the model, over 20 synthetic English chats',
  async run() {
    const { reader } = replayReader();
    let passed = 0, total = 0, pending = 0, modelRead = 0;
    const misses: string[] = [], leaks: string[] = [];
    for (const c of CHATS()) {
      const r = await readChat(c, reader);
      if (r.pending) { pending++; continue; }
      if (r.asked) modelRead++;
      for (const [k, ok] of scoreChat(c, r.result)) { total++; if (ok) passed++; else misses.push(`${c.id}.${k}`); }
      for (const h of c.mustHide ?? []) { total++; if (r.leaked.includes(h)) leaks.push(`${c.id}:${h}`); else passed++; }
    }
    // nothing recorded yet: no score (pending), so the rules-only chats are never taken as the baseline on their own
    if (modelRead === 0) return { passed: 0, total: 0, note: `${pending} pending re-record (not recorded yet: tools/scripts/record-whatsapp-cases.ts)` };
    return { passed, total, note: [pending ? `${pending} pending re-record` : '', leaks.length ? `SHOWN TO THE MODEL: ${leaks.join(', ')}` : 'no name or phone reached the model', misses.length ? `missed: ${misses.slice(0, 12).join(', ')}${misses.length > 12 ? ' ...' : ''}` : ''].filter(Boolean).join('; ') };
  },
}];
