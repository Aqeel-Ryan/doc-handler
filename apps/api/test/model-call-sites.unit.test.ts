// The structural proof of decisions 13 and 32 (G1, owner 5 Dec 2026): the model, the attachment reader and the image reader are reached only with an RFQ id, or with a person's click on
// "Make an RFQ from it". A source scan, like no-auto-send.unit.test.ts: a new call site that is in neither class fails here by name, and the test says what to do.
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const root = path.resolve(import.meta.dirname, '../../..');
const files: string[] = [];
(function walk(d: string) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    if (['node_modules', '.next', 'dist', 'reference', '.git', '.results', '.report', '.logs'].includes(e.name)) continue;
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p);
    else if (/\.(ts|tsx|mjs)$/.test(e.name) && !/[\\/]test[\\/]/.test(p) && !/\.test\.ts$/.test(p)) files.push(p);
  }
})(root);
const rel = (f: string) => path.relative(root, f);
const text = new Map(files.map((f) => [rel(f), fs.readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\/|(^|[^:])\/\/.*$/gm, '$1')]));
const where = (re: RegExp) => [...text].filter(([, t]) => re.test(t)).map(([f]) => f).sort();

/** Every file that calls the model (`readJson` with a task). Each one is reached only in the way written beside it: 'rfq' (an RFQ id is in hand) or 'click' (a person asked). */
const MODEL_SITES: Record<string, 'rfq' | 'click' | 'not mail'> = {
  'packages/intake/src/read/enquiry.ts': 'rfq',        // readEnquiry: called only from processInbound (below), which runs only for a mail the rules settled as an RFQ, or by a click
  'packages/signals/src/read/mood.ts': 'rfq',          // readMood: called with an rfqId, through the worker's hook for a customer mail linked to an RFQ
  'packages/sourcing/src/quote/read.ts': 'rfq',        // a partner's reply on an RFQ we asked
  'packages/vision/src/read.ts': 'rfq',                // image and scan readers: the intake's processInbound (RFQ or click) and the partner-reply reader (an RFQ)
  'packages/vision/src/enquiry.ts': 'rfq',
  'packages/aqeel/src/service/ask.ts': 'not mail',     // Aqeel answers a signed-in person's question; it has no tool that reads a mailbox (aqeel tools test)
  'packages/llm/src/record.ts': 'not mail',            // the recording tool of the model gate
};
/** The attachment, image and enquiry readers' own call words, and the only files that may call them. */
const READERS = /\b(?:readEnquiry|classifyMail|readAttachmentText|hooks\.readAttachment|hooks\.readImages|readEnquiryImages|deps\.readImages|readMood)\(/;
const READER_CALLERS: Record<string, string> = {
  'packages/intake/src/service/inbound.ts': 'processInbound only (checked below)',
  'packages/intake/src/read/enquiry.ts': 'the reader itself',
  'packages/intake/src/read/classify.ts': 'the classifier itself',
  'packages/sourcing/src/service/replies.ts': 'a partner reply on an RFQ',
  'packages/signals/src/read/mood.ts': 'the reader itself',
  'apps/worker/src/mood.ts': 'the mood hook: an RFQ id',
  'apps/worker/src/intake.ts': 'builds the readers the intake is given; calls none',
  'packages/vision/src/read.ts': 'the reader itself',
  'packages/vision/src/enquiry.ts': 'the reader itself',
  // round 4.3: the WhatsApp customer line. rfqFromChat reads a chat only when the rules settled it as an RFQ chat (sortChat: new_rfq) or a person pressed "Make an RFQ from it" (checked below)
  'packages/intake/src/whatsapp/process.ts': 'rfqFromChat only: a chat the rules settled as an RFQ chat, or a person\'s click',
};

describe('the model and the attachment readers are reached only with an RFQ id or a click (decisions 13 and 32)', () => {
  it('every file that calls the model is on the list, with how it is reached; a new one fails and must be added with its reason', () => {
    const found = where(/\.readJson\(\s*(?:\{|task\b|t\b)/).filter((f) => !f.startsWith('fixtures/') && !f.startsWith('tools/') && !/^evals\/(lib|run|[a-z]+\.eval)\.ts$/.test(f) && !f.startsWith('e2e/'));
    expect(found, 'a NEW model call site: add it to MODEL_SITES with "rfq" (an RFQ id is in hand) or "click" (a person asked), and a test that proves it').toEqual(Object.keys(MODEL_SITES).sort());
  });
  it('every file that calls one of the readers is on the list', () => {
    const found = where(READERS).filter((f) => !f.startsWith('fixtures/') && !f.startsWith('tools/') && !/^evals\/(lib|run|[a-z]+\.eval)\.ts$/.test(f) && !f.startsWith('e2e/'));   // the evaluation, evals/ and recording tools run on fixtures, never on a mailbox
    for (const f of found) expect(Object.keys(READER_CALLERS), `${f} calls a reader (enquiry, classifier, attachment, image, mood) and is not on READER_CALLERS: add it with the reason it is reached only with an RFQ id or a click`).toContain(f);
  });
  it('inside the intake, the readers run only in processInbound, and processInbound is reached only after the sorter\'s verdict (an RFQ), or by a person\'s click (force)', () => {
    const t = text.get('packages/intake/src/service/inbound.ts')!;
    const start = t.indexOf('async function processInbound');
    const end = t.indexOf('async function loadCandidates');
    expect(start).toBeGreaterThan(0); expect(end).toBeGreaterThan(start);
    const outside = t.slice(0, start) + t.slice(end);
    expect(READERS.test(outside), 'a reader is called outside processInbound').toBe(false);
    // processInbound has exactly two callers: handleInbound (after the `ordinary` and `possible` returns) and the person's own click (rfqFromCard, which passes {userId})
    const calls = [...t.matchAll(/processInbound\(/g)].map((m) => m.index!).filter((i) => i !== t.indexOf('async function processInbound') + 'async function '.length);
    expect(calls).toHaveLength(2);
    const handle = t.slice(t.indexOf('export async function handleInbound'), t.indexOf('async function storePossible'));
    const afterGuards = handle.indexOf("sorted.verdict === 'possible'");
    expect(afterGuards).toBeGreaterThan(0);
    expect(handle.indexOf('processInbound(')).toBeGreaterThan(afterGuards);
    expect(handle.indexOf("sorted.class === 'none'")).toBeGreaterThan(-1);
    const click = t.slice(t.indexOf('async function rfqFromCard'), t.indexOf('async function linkMail'));
    expect(/processInbound\([^;]*\{ userId \}/.test(click), 'the click path passes the person (force)').toBe(true);
    // the click routes themselves are person-only: makeRfqFromMail and makeRfqFromCard are imported by the inbox and triage routes only
    expect(where(/\bmakeRfqFrom(?:Mail|Card)\(/).filter((f) => !f.endsWith('inbound.ts'))).toEqual(where(/\bmakeRfqFrom(?:Mail|Card)\(/).filter((f) => /^apps\/api\/src\/modules\//.test(f)));
  });
  it('WhatsApp (round 4.3, decision 32): the enquiry reader runs on a chat only in rfqFromChat, which the sorter calls only for a chat the rules settled as an RFQ chat, and the inbox only on a person\'s click', () => {
    const t = text.get('packages/intake/src/whatsapp/process.ts')!;
    const fn = t.indexOf('export async function rfqFromChat');
    expect(fn).toBeGreaterThan(0);
    expect(READERS.test(t.slice(0, fn)), 'a reader is called outside rfqFromChat').toBe(false);
    const sorter = t.slice(t.indexOf('async function sortParty'), fn);
    const calls = [...sorter.matchAll(/rfqFromChat\(/g)];
    expect(calls).toHaveLength(1);
    expect(sorter.slice(0, calls[0]!.index!)).toMatch(/verdict\.verdict === 'new_rfq'\) \{\s*const made = await $/);
    // the sorter's own reading is the enquiry RULES (no reader is given to them)
    expect(sorter).toMatch(/const ectx = \{ reader: null,/);
    expect(where(/\brfqFromChat\(/).filter((f) => f !== 'packages/intake/src/whatsapp/process.ts')).toEqual(['apps/api/src/modules/inbox/chats.controller.ts']);
    const c = text.get('apps/api/src/modules/inbox/chats.controller.ts')!;
    expect(c).toMatch(/rfqFromChat\(tx, \{[^}]*by: req\.session\.id \}/);
  });
  it('the worker never calls a reader itself: only through the intake and the hooks that carry an RFQ id', () => {
    for (const f of [...text.keys()].filter((k) => k.startsWith('apps/worker/src/'))) {
      if (f === 'apps/worker/src/mood.ts' || f === 'apps/worker/src/intake.ts') continue;
      expect(READERS.test(text.get(f)!), f).toBe(false);
    }
  });
  it('the partner reply reader runs on a mail the sorter could not link ONLY from the link route, after a person chose the RFQ (decision 41); the "Link this mail" action exists nowhere else', () => {
    const ctl = text.get('apps/api/src/modules/inbox/inbox.controller.ts')!;
    expect(where(/\blinkedPartnerReader\(/)).toEqual(['apps/api/src/modules/inbox/inbox.controller.ts', 'apps/api/src/modules/inbox/link-partner.ts']);
    const start = ctl.indexOf("@Post(':mailboxId/messages/:id/link-rfq')");
    const end = ctl.indexOf('@Get(', start);
    expect(start).toBeGreaterThan(0);
    expect(ctl.slice(start, end)).toMatch(/linkPartnerReply\([\s\S]*linkedPartnerReader\(/);
    expect(ctl.slice(0, start) + ctl.slice(end)).not.toMatch(/linkedPartnerReader\(/);
    // the action: offered only in the partner_reply panel (one branch of the panel route) and rendered only by PartnerReplyBody
    expect(where(/'link_rfq'/)).toEqual(['apps/api/src/modules/inbox/inbox.controller.ts', 'apps/web/lib/inbox.ts']);
    expect(where(/data-testid="link-rfq"/)).toEqual(['apps/web/components/features/inbox/RfqPanel.tsx']);
    const panel = text.get('apps/web/components/features/inbox/RfqPanel.tsx')!;
    expect(panel.slice(0, panel.indexOf('function PartnerReplyBody'))).not.toMatch(/data-testid="link-rfq"/);
    expect(ctl.match(/'link_rfq'/g)).toHaveLength(1);
  });
});
