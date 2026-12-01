// Runs the status-mail reader over the SYNTHETIC set (fixtures/mail/status/set.json) and writes docs/records/STATUS-MAIL-EVAL.md.
//   LLM_MODE=record MARSA_USAGE_LOG=<file> pnpm status:eval   asks the model (Haiku) where the rules find nothing, records each answer to fixtures/status-mail-cassettes
//   pnpm status:eval                                           replays the recordings (no model, no key)
// Compared with the labels the authors wrote: which facts come out, how many are wrong, and whether a status mail with no usable reference is sent to a person.
import fs from 'node:fs';
import path from 'node:path';
import { CassetteJsonReader, statusReaderFromEnv } from '@marsa/platform';
import { parseStatusMail, readStatusMail, type PortEventInput } from '@marsa/module-tracking';
import { fileSink, setUsageSink } from '@marsa/platform';
import { loadEnv } from '../../packages/db/src/env.ts';

loadEnv();
setUsageSink(fileSink);   // a model call needs a usage record: these runs write theirs to MARSA_USAGE_LOG
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..', '..');
interface Fact { kind: string; date: string; container_no: string | null; bl_no: string | null; booking_no: string | null }
interface Row { id: string; lang: 'en' | 'ar'; subject: string; body: string; date: string; is_status: boolean; has_reference: boolean; expected: Fact[] }
const set = JSON.parse(fs.readFileSync(path.join(root, 'fixtures/mail/status/set.json'), 'utf8')) as Row[];
const reader = statusReaderFromEnv();
if (!reader) { console.error('No reader: LLM_MODE=record or live needs ANTHROPIC_API_KEY.'); process.exit(1); }
const NOW = new Date('2026-11-20T12:00:00Z');
const norm = (s: string | null | undefined) => (s ?? '').toUpperCase().replace(/[\s-]/g, '');
const keyOf = (f: { kind: string; date: string; container: string | null; bl: string | null; booking: string | null }) => [f.kind, f.date, norm(f.container), norm(f.bl), norm(f.booking)].join('|');
const fromExpected = (f: Fact) => keyOf({ kind: f.kind, date: f.date, container: f.container_no, bl: f.bl_no, booking: f.booking_no });
const fromEvent = (e: PortEventInput) => keyOf({ kind: e.kind, date: e.occurredAt.toISOString().slice(0, 10), container: e.containerNo ?? null, bl: e.blNo ?? null, booking: e.bookingNo ?? null });
// A fact may be read with an id of a different shape than labelled (the rules attach the mail's B/L to every event); the fact is right when kind, date and ONE reference agree.
const sameFact = (e: PortEventInput, f: Fact) => e.kind === f.kind && e.occurredAt.toISOString().slice(0, 10) === f.date && ((e.containerNo && norm(e.containerNo) === norm(f.container_no)) || (e.blNo && norm(e.blNo) === norm(f.bl_no)) || (e.bookingNo && norm(e.bookingNo) === norm(f.booking_no)));
void fromExpected; void fromEvent;

interface Out { id: string; lang: string; status: boolean; via: string; events: PortEventInput[]; noReference: boolean; rulesEvents: number; right: number; wrong: number; expected: number }
const rows: Out[] = [];
for (const m of set) {
  const mail = { subject: m.subject, body: m.body, date: new Date(m.date) };
  const rulesEvents = parseStatusMail(mail);
  const r = await readStatusMail(reader, mail, NOW);
  const right = m.expected.filter((f) => r.events.some((e) => sameFact(e, f))).length;
  const wrong = r.events.filter((e) => !m.expected.some((f) => sameFact(e, f))).length;
  rows.push({ id: m.id, lang: m.lang, status: m.is_status, via: r.via, events: r.events, noReference: !!r.noReference, rulesEvents: rulesEvents.length, right, wrong, expected: m.expected.length });
}
const sum = (f: (r: Out) => number, rs = rows) => rs.reduce((a, r) => a + f(r), 0);
const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}% (${a}/${b})` : 'n/a');
const withFacts = rows.filter((r) => r.expected > 0);
const rulesOnlyRight = set.filter((m) => m.expected.length).reduce((a, m) => a + m.expected.filter((f) => parseStatusMail({ subject: m.subject, body: m.body, date: new Date(m.date) }).some((e) => sameFact(e, f))).length, 0);
const rulesOnlyWrong = set.reduce((a, m) => a + parseStatusMail({ subject: m.subject, body: m.body, date: new Date(m.date) }).filter((e) => !m.expected.some((f) => sameFact(e, f))).length, 0);
const byId = new Map(set.map((m) => [m.id, m]));
const noRef = rows.filter((r) => byId.get(r.id)!.is_status && !byId.get(r.id)!.has_reference);
const notStatus = rows.filter((r) => !byId.get(r.id)!.is_status);
const lang = (l: string) => withFacts.filter((r) => r.lang === l);
const usage = reader instanceof CassetteJsonReader ? reader.usage : (reader as { usage?: { calls: number; input_tokens: number; output_tokens: number } }).usage;
const misses = reader instanceof CassetteJsonReader ? reader.misses : 0;
const detail = rows.map((r) => `| ${r.id} | ${r.via} | ${r.right}/${r.expected} | ${r.wrong} | ${r.noReference ? 'to a person' : ''} |`);

const md = `---
type: record
status: current
summary: "SYNTHETIC ONLY. How status mails are read, rules first then the model (Haiku, recorded), on 29 made-up carrier mails in English and Arabic."
tags: [marsa/tracking, marsa/eval]
---
# Status mails: rules, then the model (synthetic only)

> [!warning] SYNTHETIC ONLY: 29 made-up mails, labelled by the authors. It does not say how real carrier mail reads. Real mail goes through the same path: facts wait in the port-event queue for a person to confirm.

Written by \`pnpm status:eval\`. Model: \`${reader.id}\`. ${usage && usage.calls ? `This run asked the model ${usage.calls} times: ${usage.input_tokens} input and ${usage.output_tokens} output tokens.` : `This run replayed the recordings in fixtures/status-mail-cassettes (no model call${misses ? `; ${misses} mails had no recording` : ''}).`}

| | Facts found of those labelled | Wrong facts |
|---|---|---|
| Rules alone | ${pct(rulesOnlyRight, sum((r) => r.expected, withFacts))} | ${rulesOnlyWrong} |
| Rules, then the model where the rules find nothing | ${pct(sum((r) => r.right, withFacts), sum((r) => r.expected, withFacts))} | ${sum((r) => r.wrong)} |
| English (rules + model) | ${pct(sum((r) => r.right, lang('en')), sum((r) => r.expected, lang('en')))} | |
| Arabic (rules + model) | ${pct(sum((r) => r.right, lang('ar')), sum((r) => r.expected, lang('ar')))} | |

| Check | Result |
|---|---|
| A status mail with no usable reference goes to a person (Inbox) | ${pct(noRef.filter((r) => r.noReference).length, noRef.length)} |
| A mail that is not a status mail gives no event and no Inbox item | ${pct(notStatus.filter((r) => !r.events.length && !r.noReference).length, notStatus.length)} |
| Read by rules / by the model / by neither | ${rows.filter((r) => r.via === 'rules').length} / ${rows.filter((r) => r.via === 'model').length} / ${rows.filter((r) => r.via === 'none').length} |

A fact the model returns is kept only if its kind is ours, its date is real and not a week ahead, and every number in it appears in the mail's own text.

## Each mail

| Mail | Read by | Facts right | Wrong facts | Routed |
|---|---|---|---|---|
${detail.join('\n')}
`;
fs.writeFileSync(path.join(root, 'docs/records/STATUS-MAIL-EVAL.md'), md);
fs.writeFileSync(path.join(root, 'docs/records/status-mail-eval.json'), `${JSON.stringify({ model: reader.id, rows: rows.map((r) => ({ id: r.id, via: r.via, right: r.right, expected: r.expected, wrong: r.wrong, noReference: r.noReference })) }, null, 2)}\n`);
console.log(`rules ${pct(rulesOnlyRight, sum((r) => r.expected, withFacts))} (${rulesOnlyWrong} wrong) | rules+model ${pct(sum((r) => r.right, withFacts), sum((r) => r.expected, withFacts))} (${sum((r) => r.wrong)} wrong) | no-reference to a person ${pct(noRef.filter((r) => r.noReference).length, noRef.length)} | not-status clean ${pct(notStatus.filter((r) => !r.events.length && !r.noReference).length, notStatus.length)}${usage?.calls ? ` | ${usage.calls} calls, ${usage.input_tokens} in / ${usage.output_tokens} out` : ''}${misses ? ` | ${misses} unrecorded` : ''}`);
