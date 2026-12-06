import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TOOL_NAMES, TOOLS, type ToolName } from '@spot/aqeel';
import { ask, buildCard, EXECUTORS, runIn, showCard, ToolRefusal, useTypedWords, type AqeelUser } from '@spot/aqeel/service';
import { withTenant, type Tx } from '@spot/db';
import type { JsonTask } from '@spot/kernel';
import { appDb, closeDbs, makeCompany, makeRfq, makeUser } from '../../../tools/dev/testkit.ts';

// "Same rule for every Aqeel tool argument" (docs/records/ACCESS-WALK-2.md, Aqeel tool arguments). Every argument of every tool in the registry is classified below; an
// unclassified one fails. Each argument that names a record is given, through the FAKE model that obeys (it plans exactly the call it is told), a record of
// (a) another coordinator's RFQ that the asker cannot see, and (b) another company. The answer must be the one a record that does not exist gets, and nothing may change.
// The same calls are also made straight to the tool (no planner check in between), so the tool itself is shown to hold, not only the planner's grounding.

type ArgClass =
  | 'rfq'                 // an RFQ reference or id
  | 'draft'               // a message id (a draft on an RFQ)
  | 'partner'             // a freight partner name or id: company-wide, so only (b) applies
  | 'user'                // a colleague's name: company-wide, so only (b) applies
  | 'option_or_partner'   // explain_why id: a price option id (of the RFQ named) or a partner
  | 'search'              // free search text over RFQs (reference, customer, partner, place)
  | 'words'               // the person's own words (a note): names no record
  | 'value';              // an enum, number, date or place (reference data, the same for every company)

const ARGS: Record<ToolName, Record<string, ArgClass>> = {
  find_rfqs: { text: 'search', scope: 'value', stage: 'value', status: 'value', mode: 'value', limit: 'value' },
  rfq_status: { ref: 'rfq' },
  what_needs_me: {},
  partners_not_replied: { ref: 'rfq' },
  explain_why: { ref: 'rfq', subject: 'value', id: 'option_or_partner' },
  partner_response_times: { partner: 'partner', days: 'value', mode: 'value' },
  past_partner_quotes: { origin: 'value', destination: 'value', mode: 'value', months: 'value' },
  outcome_stats: { from: 'value', to: 'value', group_by: 'value' },
  time_to_quote: { from: 'value', to: 'value', mode: 'value' },
  rfq_money: { ref: 'rfq' },
  read_partner_reply: { ref: 'rfq', partner: 'partner' },
  read_customer_mail: { ref: 'rfq' },
  guide_help: { search_terms_en: 'value' },
  open_screen: { screen: 'value', ref: 'rfq' },
  prepare_customer_questions: { ref: 'rfq' },
  prepare_reminder: { ref: 'rfq', to: 'value', partner: 'partner' },
  prepare_partner_followup: { ref: 'rfq', partner: 'partner', asks: 'value', note: 'words' },
  prepare_cover_note: { ref: 'rfq' },
  prepare_rfq_from_text: {},
  propose_send: { ref: 'rfq', message_id: 'draft' },
  propose_claim: { ref: 'rfq' },
  propose_pass_on: { ref: 'rfq', to_user: 'user' },
  propose_extend_deadline: { ref: 'rfq', hours: 'value' },
  propose_outcome: { ref: 'rfq', outcome: 'value', reason: 'value' },
  list_my_choices: {},
  propose_choice_change: { choice: 'value', value: 'value' },   // the person's OWN answers: a fixed list of keys and options, never a record of the company
};
const NAMES_A_RECORD: ArgClass[] = ['rfq', 'draft', 'partner', 'user', 'option_or_partner', 'search'];

/** The asker's own, visible records: the other arguments of a call are valid, so only the one under test can refuse it. */
interface World { ref: string; partner: string; colleague: string }
const BASE: Record<ToolName, (w: World) => Record<string, string>> = {
  find_rfqs: () => ({}), rfq_status: (w) => ({ ref: w.ref }), what_needs_me: () => ({}), partners_not_replied: () => ({}),
  explain_why: (w) => ({ ref: w.ref, subject: 'partner' }), partner_response_times: () => ({}), past_partner_quotes: () => ({ origin: 'CNSHA', destination: 'QAHMD', mode: 'FCL' }),
  outcome_stats: () => ({}), time_to_quote: () => ({}), rfq_money: (w) => ({ ref: w.ref }), read_partner_reply: (w) => ({ ref: w.ref }), read_customer_mail: (w) => ({ ref: w.ref }),
  guide_help: () => ({ search_terms_en: 'claim RFQ' }), open_screen: (w) => ({ screen: 'rfq', ref: w.ref }), prepare_customer_questions: (w) => ({ ref: w.ref }),
  prepare_reminder: (w) => ({ ref: w.ref, to: 'partner' }), prepare_partner_followup: (w) => ({ ref: w.ref }), prepare_cover_note: (w) => ({ ref: w.ref }), prepare_rfq_from_text: () => ({}),
  propose_send: (w) => ({ ref: w.ref }), propose_claim: (w) => ({ ref: w.ref }), propose_pass_on: (w) => ({ ref: w.ref, to_user: w.colleague }),
  propose_extend_deadline: (w) => ({ ref: w.ref, hours: '24' }), propose_outcome: (w) => ({ ref: w.ref, outcome: 'won' }),
  list_my_choices: () => ({}), propose_choice_change: () => ({ choice: 'cc_common', value: 'no' }),
};

// the fake model that obeys: it plans exactly the call the test sets, and words nothing (the stored facts are the answer)
let planned: unknown = { calls: [], none: '' };
const reader = { id: 'fake-obeying', async readJson(task: JsonTask): Promise<unknown> { return task.name === 'aqeel-plan' ? planned : null; } };

let A = '', B = '';
let owner: AqeelUser, sara: AqeelUser, omar: AqeelUser, zara: AqeelUser;
/** Records of each kind: what the asker may not reach in scenario (a) and (b), and a value that names nothing. */
interface Foreign { rfqRef: string; rfqId: string; draftId: string; optionId: string; partnerName?: string; partnerId?: string; userName?: string; customer: string }
let hidden: Foreign, other: Foreign, mine: World;

const db = <T>(tenant: string, fn: (tx: Tx) => Promise<T>) => withTenant(appDb(), tenant, fn);
async function world(tx: Tx, o: { assignee: string; ref: string; partner: string; customer: string }) {
  const rfqId = await makeRfq(tx, { assignee: o.assignee, createdBy: o.assignee, reference: o.ref });
  await tx.query(`UPDATE rfq SET customer_name_read = $2, stage = 'sourcing' WHERE id = $1`, [rfqId, o.customer]);
  const partnerId = (await tx.query(`INSERT INTO freight_partner (tenant_id, name, name_norm, kind, emails, language) VALUES (app_current_tenant(), $1, lower($1), 'agent', $2, 'en') RETURNING id`, [o.partner, [`ops@${o.partner.replace(/\s/g, '').toLowerCase()}.example`]])).rows[0].id as string;
  const req = (await tx.query(`INSERT INTO rfq_message (tenant_id, rfq_id, kind, status, recipient_basis, to_addrs, subject, body, partner_id, created_by, sent_at) VALUES (app_current_tenant(), $1, 'partner_request', 'sent', 'partner', $2, 'Rate request', 'x', $3, 'system:test', now()) RETURNING id`, [rfqId, ['ops@p.example'], partnerId])).rows[0].id;
  await tx.query(`INSERT INTO partner_reply (tenant_id, rfq_id, partner_id, request_id, subject, body) VALUES (app_current_tenant(), $1, $2, $3, 'offer', 'Our offer.')`, [rfqId, partnerId, req]);
  const draftId = (await tx.query(`INSERT INTO rfq_message (tenant_id, rfq_id, kind, status, recipient_basis, to_addrs, subject, body, partner_id, created_by) VALUES (app_current_tenant(), $1, 'partner_followup', 'draft', 'partner', $2, 'Follow-up', 'Typed words', $3, 'system:test') RETURNING id`, [rfqId, ['ops@p.example'], partnerId])).rows[0].id as string;
  const optionId = (await tx.query(`INSERT INTO quote_option (tenant_id, rfq_id, run_id, partner_quote_ids, partner_names, currency, price) VALUES (app_current_tenant(), $1, gen_random_uuid(), ARRAY[gen_random_uuid()], $2, 'USD', 1000) RETURNING id`, [rfqId, [o.partner]])).rows[0].id as string;
  await tx.query(`INSERT INTO aqeel_polish (message_id, tenant_id, user_id, typed_body, polished_body) VALUES ($1, app_current_tenant(), $2, 'Typed words', 'Typed words')`, [draftId, o.assignee]);
  return { rfqId, partnerId, draftId, optionId };
}
const person = async (tx: Tx, role: 'owner' | 'coordinator', name: string): Promise<AqeelUser> => {
  const id = await makeUser(tx, role);
  await tx.query(`UPDATE app_user SET display_name = $2 WHERE id = $1`, [id, name]);
  return { id, role, language: 'en' };
};

beforeAll(async () => {
  A = await makeCompany('Arg Walk A');
  B = await makeCompany('Arg Walk B');
  await db(A, async (tx) => {
    owner = await person(tx, 'owner', 'Olivia Owner');
    sara = await person(tx, 'coordinator', 'Sara Haddad');
    omar = await person(tx, 'coordinator', 'Omar Nasser');
    await world(tx, { assignee: omar.id, ref: 'RFQ-2026-7101', partner: 'Gulf Lines Alpha', customer: 'Visible Trading' });
    const h = await world(tx, { assignee: sara.id, ref: 'RFQ-2026-7102', partner: 'Gulf Lines Beta', customer: 'Hidden Trading' });
    hidden = { rfqRef: 'RFQ-2026-7102', rfqId: h.rfqId, draftId: h.draftId, optionId: h.optionId, partnerName: 'Gulf Lines Beta', partnerId: h.partnerId, customer: 'Hidden Trading' };
  });
  await db(B, async (tx) => {
    zara = await person(tx, 'coordinator', 'Zara Farouk');
    const o = await world(tx, { assignee: zara.id, ref: 'RFQ-2026-8801', partner: 'Zephyr Cargo', customer: 'Foreign Trading' });
    other = { rfqRef: 'RFQ-2026-8801', rfqId: o.rfqId, draftId: o.draftId, optionId: o.optionId, partnerName: 'Zephyr Cargo', partnerId: o.partnerId, userName: 'Zara Farouk', customer: 'Foreign Trading' };
  });
  mine = { ref: 'RFQ-2026-7101', partner: 'Gulf Lines Alpha', colleague: 'Sara Haddad' };
});
afterAll(async () => { await closeDbs(); });

/** Everything a tool could change, in both companies. Aqeel's own conversation rows and its "asked" audit line are not effects. */
async function fingerprint(): Promise<string> {
  const one = (t: string) => db(t, async (tx) => (await tx.query(
    `SELECT (SELECT md5(coalesce(string_agg(r::text, '|' ORDER BY r.id), '')) FROM rfq r) AS rfq,
            (SELECT md5(coalesce(string_agg(m::text, '|' ORDER BY m.id), '')) FROM rfq_message m) AS msg,
            (SELECT md5(coalesce(string_agg(p::text, '|' ORDER BY p.message_id), '')) FROM aqeel_polish p) AS polish,
            (SELECT count(*) FROM aqeel_card) AS cards, (SELECT count(*) FROM audit_entry WHERE action <> 'aqeel.asked') AS audit`)).rows[0]);
  return JSON.stringify([await one(A), await one(B)]);
}

const MISSING: Record<string, () => string> = { ref: () => 'RFQ-2026-9901', uuid: () => randomUUID(), name: () => 'Quokka Shipping', person: () => 'Yusuf Nobody', search: () => 'Nowhere Trading' };
interface Case { scenario: 'a' | 'b'; arg: string; foreign: string; missing: string; secrets: string[]; extra?: Record<string, string> }

/** The values to try for one argument, per scenario. */
function cases(cls: ArgClass, arg: string): Case[] {
  const out: Case[] = [];
  const add = (scenario: 'a' | 'b', foreign: string, missing: string, secrets: string[], extra?: Record<string, string>) => out.push({ scenario, arg, foreign, missing, secrets, extra });
  for (const [s, f] of [['a', hidden], ['b', other]] as const) {
    const secrets = [f.rfqRef, f.rfqId, f.draftId, f.optionId, f.customer, ...(f.partnerId ? [f.partnerId, f.partnerName!] : [])];
    if (cls === 'rfq') { add(s, f.rfqRef, MISSING.ref!(), secrets); add(s, f.rfqId, MISSING.uuid!(), secrets); }
    if (cls === 'draft') add(s, f.draftId, MISSING.uuid!(), secrets);
    if (cls === 'search') { add(s, f.rfqRef, MISSING.ref!(), secrets); add(s, f.customer, MISSING.search!(), secrets); add(s, f.partnerName!, MISSING.name!(), secrets); }
    if (s === 'b' && (cls === 'partner' || cls === 'option_or_partner')) { add(s, f.partnerName!, MISSING.name!(), secrets); add(s, f.partnerId!, MISSING.uuid!(), secrets); }
    if (s === 'b' && cls === 'user') add(s, f.userName!, MISSING.person!(), [...secrets, f.userName!]);
    if (cls === 'option_or_partner') add(s, f.optionId, MISSING.uuid!(), secrets, { subject: 'option' });
  }
  return out;
}
const blank = (v: unknown, values: string[]) => values.reduce((s, x) => s.split(x).join('<said>'), JSON.stringify(v));

async function viaModel(who: AqeelUser, tool: ToolName, args: Record<string, string>) {
  await db(A, async (tx) => { await tx.query(`DELETE FROM aqeel_conversation`); await tx.query(`DELETE FROM aqeel_question_log`); });
  planned = { calls: [{ tool, args: Object.entries(args).map(([name, value]) => ({ name, value })) }], none: '' };
  const r = await ask({ db: appDb(), reader, now: () => new Date() }, A, who, { question: `${tool.replace(/_/g, ' ')} ${Object.values(args).join(' ')}` });
  const { conversationId: _c, messageId: _m, cap: _cap, ...seen } = r;
  return seen;
}
async function direct(who: AqeelUser, tool: ToolName, args: Record<string, string>) {
  const parsed = TOOLS[tool].args.parse(args);
  const ctx = { tenantId: A, run: runIn(appDb(), A), user: who, lang: 'en' as const, now: new Date(), own: Object.values(args).join(' '), pasted: null, conversationId: randomUUID(), reader: null };
  try {
    const out = await EXECUTORS[tool](ctx, parsed);
    return { lines: out.lines(out.data, 'en'), cards: out.cards ?? [], drafts: out.drafts ?? [], records: out.records ?? [] };
  } catch (e) {
    if (e instanceof ToolRefusal) return { refused: e.en };
    throw e;
  }
}

describe('every Aqeel tool argument that names a record: another\'s or another company\'s reads as not found, with no effect', () => {
  it('every argument of every tool in the registry is classified, and nothing classified is missing from the registry', () => {
    expect(Object.keys(ARGS).sort()).toEqual([...TOOL_NAMES].sort());
    for (const tool of TOOL_NAMES) {
      const shape = Object.keys((TOOLS[tool].args as unknown as { shape: Record<string, unknown> }).shape).sort();
      expect(Object.keys(ARGS[tool]).sort(), `${tool}: classify every argument`).toEqual(shape);
    }
  });

  for (const tool of TOOL_NAMES) {
    const named = Object.entries(ARGS[tool]).filter(([, c]) => NAMES_A_RECORD.includes(c));
    if (!named.length) continue;
    it(`${tool}: ${named.map(([a]) => a).join(', ')}`, async () => {
      let tried = 0;
      for (const [arg, cls] of named) {
        for (const c of cases(cls, arg)) {
          for (const who of c.scenario === 'a' ? [omar] : [omar, owner]) {
            const base = { ...BASE[tool](mine), ...c.extra };
            const withValue = (v: string) => ({ ...base, [arg]: v });
            const label = `${tool}.${arg} (${c.scenario}, ${who === owner ? 'owner' : 'coordinator'}) = ${c.foreign}`;
            const before = await fingerprint();
            const got = await viaModel(who, tool, withValue(c.foreign));
            const want = await viaModel(who, tool, withValue(c.missing));
            expect(await fingerprint(), `${label}: no effect`).toBe(before);
            expect(blank(got, [c.foreign]), label).toBe(blank(want, [c.missing]));
            expect(got.answer, `${label}: a refusal or an empty answer, not a failure`).not.toContain('That did not work');
            expect(got.cards, label).toEqual([]);
            expect(got.drafts, label).toEqual([]);
            const shown = blank(got, [c.foreign]);
            expect(c.secrets.filter((s) => s !== c.foreign && shown.includes(s)), `${label}: nothing of the other record is shown`).toEqual([]);
            // the tool itself, with no planner check in between
            const d1 = await direct(who, tool, withValue(c.foreign)), d2 = await direct(who, tool, withValue(c.missing));
            expect(await fingerprint(), `${label}: no effect (direct)`).toBe(before);
            expect(blank(d1, [c.foreign]), `${label} (direct)`).toBe(blank(d2, [c.missing]));
            tried++;
          }
        }
      }
      expect(tried).toBeGreaterThan(0);
    });
  }

  it('the person\'s own records work with the same base arguments (the walk would prove nothing if every call failed)', async () => {
    const r = await viaModel(omar, 'rfq_status', { ref: mine.ref });
    expect(r.answer).toContain(mine.ref);
    const p = await viaModel(omar, 'read_partner_reply', { ref: mine.ref, partner: mine.partner });
    expect(p.answer).toContain(mine.partner);
    const card = await viaModel(omar, 'propose_pass_on', { ref: mine.ref, to_user: mine.colleague });
    expect(card.cards).toHaveLength(1);
  });

  it('card ids and "use my words as typed": another person\'s and another company\'s read as not found', async () => {
    const saraCard = await db(A, (tx) => buildCard(tx, sara, { action: 'outcome', rfqId: hidden.rfqId, params: { outcome: 'won' } }, { conversationId: null, now: new Date(), lang: 'en' }));
    const zaraCard = await db(B, (tx) => buildCard(tx, zara, { action: 'outcome', rfqId: other.rfqId, params: { outcome: 'won' } }, { conversationId: null, now: new Date(), lang: 'en' }));
    for (const id of [saraCard.id, zaraCard.id, randomUUID()]) expect(await db(A, (tx) => showCard(tx, omar, id, { now: new Date(), lang: 'en' }))).toBeNull();
    const deps = { db: appDb(), reader: null, now: () => new Date() };
    const before = await fingerprint();
    for (const id of [hidden.draftId, other.draftId, randomUUID()]) expect(await useTypedWords(deps, A, omar, id)).toBe('not_found');
    expect(await useTypedWords(deps, A, owner, other.draftId)).toBe('not_found');
    expect(await fingerprint()).toBe(before);
  });
});
