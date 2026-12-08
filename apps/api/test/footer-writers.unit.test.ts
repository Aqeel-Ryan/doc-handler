// Decision 36, step 3c part 2: EVERY rfq_message draft kind the product writes carries the sender's own footer, or is exempt for a stated reason. The kinds are read from the migrations (the latest CHECK on
// rfq_message.kind), the writers from the source (every INSERT INTO rfq_message), and this file fails when a kind has no writer that stamps the footer or a written reason, or when a writer is not listed.
// footer-writers.db.test.ts proves the behaviour of the writers a test can reach.
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const root = path.resolve(import.meta.dirname, '../../..');
const read = (f: string) => fs.readFileSync(path.join(root, f), 'utf8');

/** kind -> the writers that make a draft of it, each with the footer kind it stamps. `exempt` instead of writers: why this kind takes no footer. */
export const FOOTER_KINDS: Record<string, { writers: Array<{ file: string; fn: string; footerKinds: string[] }> } | { exempt: string }> = {
  customer_questions: { writers: [{ file: 'packages/intake/src/service/drafts.ts', fn: 'upsertQuestionsDraft', footerKinds: ['rfq.customer_questions'] }] },
  customer_reply: { writers: [{ file: 'packages/intake/src/inbox/compose.ts', fn: 'makeRfqMailDraft', footerKinds: ['rfq.${rfqKind}'] }] },
  rfq_forward: { writers: [{ file: 'packages/intake/src/inbox/compose.ts', fn: 'makeRfqMailDraft', footerKinds: ['rfq.${rfqKind}'] }] },
  colleague_question: { writers: [{ file: 'packages/intake/src/service/colleague.ts', fn: 'draftColleagueQuestion', footerKinds: ['rfq.colleague_question'] }] },
  quotation: { writers: [{ file: 'packages/quoting/src/quotation/service.ts', fn: 'makeQuotation', footerKinds: ['rfq.quotation'] }] },
  partner_request: { writers: [{ file: 'packages/sourcing/src/service/sourcing.ts', fn: 'draftForPartners', footerKinds: ['rfq.partner_request'] }] },
  partner_reminder: { writers: [
    { file: 'packages/sourcing/src/service/chase.ts', fn: 'chaseTick', footerKinds: ['rfq.partner_reminder'] },
    { file: 'packages/aqeel/src/service/tools.ts', fn: 'prepare_reminder', footerKinds: ['rfq.partner_reminder', 'rfq.customer_reminder'] },
  ] },
  customer_reminder: { writers: [
    { file: 'packages/outcome/src/service/aftersales.ts', fn: 'afterSalesTenant', footerKinds: ['rfq.customer_reminder'] },
    { file: 'packages/aqeel/src/service/tools.ts', fn: 'prepare_reminder', footerKinds: ['rfq.partner_reminder', 'rfq.customer_reminder'] },
  ] },
  partner_protection: { writers: [{ file: 'packages/outcome/src/service/booking.ts', fn: 'answerProtection', footerKinds: ['rfq.partner_protection'] }] },
  partner_booking: { writers: [{ file: 'packages/outcome/src/service/booking.ts', fn: 'draftBooking', footerKinds: ['rfq.partner_booking'] }] },
  handover: { writers: [{ file: 'packages/outcome/src/service/handover.ts', fn: 'draftHandoverMail', footerKinds: ['rfq.handover'] }] },
  partner_followup: { writers: [
    { file: 'packages/sourcing/src/service/replies.ts', fn: 'draftFollowup', footerKinds: ['rfq.partner_followup'] },
    { file: 'packages/sourcing/src/service/thread-reply.ts', fn: 'draftPartnerThreadReply', footerKinds: ['rfq.partner_followup'] },
  ] },
};

/**
 * Round 4.3: a draft that goes ONLY on WhatsApp carries no email footer (decision 36 is about mail; REVIEW-LATER 4.2 "no email footer on WhatsApp"). Each such writer is listed with its kind and must write the
 * draft with channel 'whatsapp' (the test below). The after-sales WhatsApp follow-up is inside afterSalesTenant, which is listed above for its email reminder.
 */
export const WHATSAPP_ONLY_WRITERS: Array<{ file: string; fn: string; kind: string }> = [
  { file: 'apps/api/src/modules/inbox/chats.controller.ts', fn: 'needDetailsDraft', kind: 'customer_questions' },
];

/** The kinds of the latest CHECK on rfq_message.kind, read from the migrations in order. */
function kindsInDatabase(): string[] {
  let last: string[] = [];
  for (const f of fs.readdirSync(path.join(root, 'packages/db/migrations')).filter((x) => x.endsWith('.sql')).sort()) {
    const m = /rfq_message_kind_check\s+CHECK\s*\(kind IN \(([^)]*)\)\)/.exec(read(`packages/db/migrations/${f}`)) ?? /kind\s+text NOT NULL CHECK \(kind IN \(([^)]*)\)\)/.exec(read(`packages/db/migrations/${f}`).slice(read(`packages/db/migrations/${f}`).indexOf('CREATE TABLE rfq_message') >= 0 ? read(`packages/db/migrations/${f}`).indexOf('CREATE TABLE rfq_message') : 1e9));
    if (m) last = [...m[1]!.matchAll(/'([a-z_]+)'/g)].map((x) => x[1]!);
  }
  return last;
}

const bodyOf = (file: string, fn: string): string => {
  const t = read(file);
  const start = t.search(new RegExp(`(?:function\\s+${fn}\\b|const\\s+${fn}\\b)`));
  expect(start, `${file}#${fn}`).toBeGreaterThanOrEqual(0);
  const next = t.slice(start + 1).search(/^(?:export\s+)?(?:async\s+)?function\s|^(?:export\s+)?const\s/m);
  return t.slice(start, next > 0 ? start + 1 + next : undefined);
};

describe('every kind of rfq_message draft has the footer, or a reason not to', () => {
  const kinds = kindsInDatabase();
  it('the kinds are read from the migrations (a floor, so a broken parse cannot pass everything)', () => {
    expect(kinds.length).toBeGreaterThanOrEqual(8);
    for (const k of ['quotation', 'partner_request', 'customer_questions', 'rfq_forward']) expect(kinds).toContain(k);
  });
  it('every kind is in the table and the table holds no kind that does not exist', () => {
    expect(Object.keys(FOOTER_KINDS).sort()).toEqual([...kinds].sort());
  });
  it('an exempt kind says why (a real sentence); every other kind names writers that call stampFooter with a footer kind for that message kind', () => {
    for (const [kind, v] of Object.entries(FOOTER_KINDS)) {
      if ('exempt' in v) { expect(v.exempt.length, kind).toBeGreaterThan(30); continue; }
      expect(v.writers.length, kind).toBeGreaterThan(0);
      for (const w of v.writers) {
        const body = bodyOf(w.file, w.fn);
        const stamped = [...body.matchAll(/stampFooter\(tx, [^,]+, ('rfq\.[a-z_]+'|footerKind), /g)].map((m) => m[1]!.replace(/'/g, ''));
        expect(stamped.length, `${w.file}#${w.fn} must call stampFooter`).toBeGreaterThan(0);
        // the footer kind stamped for this message kind: the literal one, or (makeRfqMailDraft) the one built from the kind it writes
        const ok = stamped.some((s) => s === 'footerKind' ? /`rfq\.\$\{rfqKind\}`/.test(body) && ['customer_reply', 'rfq_forward'].includes(kind) : s === `rfq.${kind}`);
        expect(ok, `${w.file}#${w.fn} stamps ${stamped.join(', ')} but writes ${kind}`).toBe(true);
      }
    }
  });
  it('every INSERT INTO rfq_message in the source is by a listed writer (a new writer must be added here with its footer, or exempted with a reason)', () => {
    const listed = new Set([...Object.values(FOOTER_KINDS).flatMap((v) => ('writers' in v ? v.writers.map((w) => `${w.file}#${w.fn}`) : [])), ...WHATSAPP_ONLY_WRITERS.map((w) => `${w.file}#${w.fn}`)]);
    const files: string[] = [];
    (function walk(d: string) {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        if (['node_modules', '.next', 'dist', 'reference', '.git', '.results', '.report', '.logs', 'test'].includes(e.name)) continue;
        const p = path.join(d, e.name);
        if (e.isDirectory()) walk(p); else if (/\.(ts|tsx|mjs)$/.test(e.name) && !/\.test\.ts$/.test(p)) files.push(p);
      }
    })(root);
    const found = new Set<string>();
    for (const f of files) {
      const t = fs.readFileSync(f, 'utf8');
      for (const m of t.matchAll(/INSERT INTO rfq_message\b/g)) {
        let name = '?';
        for (const h of t.slice(0, m.index!).matchAll(/^(?:export\s+)?(?:async\s+)?function\s+(\w+)|^(?:export\s+)?const\s+(\w+)\b|^ {2}(?:async\s+)?(?!(?:if|for|while|switch|return|await|catch|try)\b)(\w+)\s*\([^\n;]*\{\s*$/gm)) name = (h[1] ?? h[2] ?? h[3])!;
        found.add(`${path.relative(root, f)}#${name}`);
      }
    }
    expect([...found].filter((k) => !listed.has(k))).toEqual([]);
    expect([...listed].filter((k) => !found.has(k))).toEqual([]);
  });
  it('a WhatsApp-only writer writes its draft with channel whatsapp and stamps no footer (round 4.3)', () => {
    for (const w of WHATSAPP_ONLY_WRITERS) {
      const body = bodyOf(w.file, w.fn);
      expect(body, `${w.file}#${w.fn}`).toMatch(/INSERT INTO rfq_message[\s\S]*'whatsapp'/);
      expect(body.includes('stampFooter('), `${w.file}#${w.fn}`).toBe(false);
      expect(body, `${w.file}#${w.fn}`).toContain(`'${w.kind}'`);
    }
  });
  it('the plain (provider-draft) paths call applyFooter in every port, for the four kinds of ordinary mail', () => {
    for (const f of ['packages/mail/src/compose/graph.ts', 'packages/mail/src/compose/mime-compose.ts']) {
      const t = read(f);
      expect((t.match(/applyFooter\(/g) ?? []).length, f).toBeGreaterThanOrEqual(2);
      expect(t, f).toContain("'plain.new'");
      for (const k of ['plain.reply', 'plain.replyAll', 'plain.forward']) expect(t, f).toContain(`'${k}'`);
    }
    expect(read('apps/api/src/modules/inbox/compose.controller.ts')).toContain('footerObjects');
    // decision 42: a reply, reply all or forward the user writes on RFQ mail is plain mail like any other (the controller no longer makes RFQ drafts from the inbox)
    expect(read('apps/api/src/modules/inbox/compose.controller.ts')).not.toMatch(/draftPartnerThreadReply|makeRfqMailDraft/);
  });
  it('the ask-once choice 9 has ONE decision point, footerOnReplies, and it is used for every kind that is not new mail', () => {
    const k = read('packages/kernel/src/footer.ts');
    expect((k.match(/export async function footerOnReplies/g) ?? []).length).toBe(1);   // reads the person's saved answer (choice 9) through choiceValue
    expect(k).toMatch(/NEW_MAIL_KINDS\.includes\(kind\) && !\(await footerOnReplies\(userId, ctx\)\)/);
  });
});
