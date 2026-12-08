// One question: cap check, planner, code runs the tools, presenter, store. The model is called outside any database transaction.
// Safety does not depend on the model: it can only name tools from the closed list, ids are checked, a turn that read mail writes no draft and no card, and nothing here can send.
import type { Db, Tx } from '@spot/db';
import { withTenant } from '@spot/db';
import { assertNoPlaceholder, audit, countText, type JsonReader, type JsonTask } from '@spot/kernel';
import { NotReady, RfqError } from '@spot/intake/service';
import { runWithUsage } from '@spot/llm';
import { QuotingError } from '@spot/quoting';
import { editRequestDraft, SourcingError } from '@spot/sourcing/service';
import type { MailItem } from '@spot/mail';
import { TOOLS, type NeverReason } from '../catalogue.ts';
import { neverAnswer, taintedDraftAnswer } from '../never.ts';
import { checkPlan, planTask, REGISTRY_CAP, type Call, type KnownId } from '../plan.ts';
import { answerTask, filterAnswer, parseAnswerJson, type Untrusted } from '../present.ts';
import { checkPolish, insertNote, polishTask } from '../polish.ts';
import { resolveNames, writtenName } from '../guide-names.ts';
import { hidesMoney, stripMoney, type Channel } from '../money.ts';
import { noModelAnswer, rulesPlan, STARTERS } from '../rules.ts';
import { appearsIn, languageOf, splitBulk, t, typedSpan, type Lang } from '../text.ts';
import type { CardView } from './cards.ts';
import { loadVisibleRfq, mayEdit, runIn, ToolRefusal, type AqeelUser } from './context.ts';
import { draftOut, EXECUTORS, type DraftOut, type PolishRequest, type ReadCard, type Rec, type ToolContext, type ToolOut } from './tools.ts';
import { screenHref } from './links.ts';
import { whatsappRefusal, whatsappVerdict } from '../whatsapp-tasks.ts';

export const TAINTED_NOT_KEPT = '(a summary of mail, not kept)';
/** Round 4.4 W3 (decision 33: WhatsApp text is kept only encrypted): a question asked and an answer given on the staff line are NOT kept as words in aqeel_message; only these markers, the ids and the tools. */
export const WHATSAPP_QUESTION_NOT_KEPT = '(asked on WhatsApp, not kept)';
export const WHATSAPP_ANSWER_NOT_KEPT = '(answered on WhatsApp, not kept)';
export const FRESH_MINUTES = 30;
export const QUESTION_MAX = 20_000;

export interface AqeelDeps { db: Db; reader: JsonReader | null; now: () => Date; fetchOriginal?: (db: Db, mailboxId: string, providerRef: string) => Promise<MailItem | null> }
export interface CapView { limit: number; used: number; left: number; reached: boolean; message: string | null; warning: string | null }
export interface AskResult {
  conversationId: string; messageId: string; answer: string; language: Lang; answeredBy: 'model' | 'rules' | 'fixed'; refused: NeverReason | null; tools: string[];
  records: Rec[]; cards: CardView[]; drafts: DraftOut[]; read: ReadCard | null; tainted: boolean; cap: CapView;
  /** The staff line only (channel 'whatsapp'): prepare calls that were NOT run. Each becomes a confirm button; the draft is written only when the person presses it (runDeferred). Empty in the app. */
  deferred: Call[];
}
export class AqeelOff extends Error { constructor() { super('Aqeel is switched off for your company.'); } }

export async function capState(tx: Tx, userId: string, now: Date, lang: Lang): Promise<CapView & { usdReached: boolean }> {
  const s = (await tx.query(`SELECT aqeel_daily_questions AS q, aqeel_daily_usd AS usd, timezone, (date_trunc('day', $1::timestamptz AT TIME ZONE timezone) AT TIME ZONE timezone) AS since FROM company_setting`, [now])).rows[0];
  if (!s) return { limit: 0, used: 0, left: 0, reached: true, usdReached: true, message: null, warning: null };   // fails closed
  const used = Number((await tx.query(`SELECT count(*) AS n FROM aqeel_question_log WHERE user_id = $1 AND asked_at >= $2`, [userId, s.since])).rows[0].n);
  const usd = Number((await tx.query(`SELECT coalesce(sum(cost), 0) AS c FROM llm_usage WHERE user_id = $1 AND at >= $2`, [userId, s.since])).rows[0].c);
  const limit = Number(s.q), usdReached = usd >= Number(s.usd), reached = used >= limit || usdReached;
  const left = reached ? 0 : limit - used;
  const city = String(s.timezone).split('/').pop()!.replace(/_/g, ' ');
  const message = !reached ? null : t(lang,
    `${usdReached && used < limit ? 'You have used today’s Aqeel allowance.' : `You have used your ${countText(limit, 'question', 'en')} for today.`} They start again at midnight (${city} time). You can still use the screens, and the buttons “What needs me today” and “My RFQs” still work. Ask your Owner if you need more.`,
    `${usdReached && used < limit ? 'استنفدت حصتك من عقيل لهذا اليوم.' : `استنفدت حصتك اليومية: ${countText(limit, 'question', 'ar')}.`} تتجدد عند منتصف الليل (بتوقيت ${city}). ما زال بإمكانك استخدام الشاشات، وزرا «ما الذي يحتاجني اليوم» و«طلباتي» يعملان. اطلب المزيد من المالك إن احتجت.`);
  const warning = !reached && left <= 10 ? t(lang, `${countText(left, 'question', 'en')} left today.`, `المتبقي اليوم: ${countText(left, 'question', 'ar', { case: 'nominative' })}.`) : null;
  return { limit, used, left, reached, usdReached, message, warning };
}

async function conversationFor(tx: Tx, userId: string, channel: Channel, now: Date): Promise<string> {
  const last = (await tx.query(`SELECT id FROM aqeel_conversation WHERE user_id = $1 AND channel = $2 AND last_at > $3::timestamptz - make_interval(mins => $4) ORDER BY last_at DESC LIMIT 1`, [userId, channel, now, FRESH_MINUTES])).rows[0];
  if (last) { await tx.query(`UPDATE aqeel_conversation SET last_at = $2 WHERE id = $1`, [last.id, now]); return last.id; }
  return (await tx.query(`INSERT INTO aqeel_conversation (tenant_id, user_id, channel, started_at, last_at) VALUES (app_current_tenant(), $1, $2, $3, $3) RETURNING id`, [userId, channel, now])).rows[0].id as string;
}

const SERVICE_ERRORS = [SourcingError, QuotingError, NotReady, RfqError];
const dedupe = <T extends { id: string; type: string }>(v: T[]): T[] => [...new Map(v.map((x) => [`${x.type}:${x.id}`, x])).values()];

export async function ask(deps: AqeelDeps, tenantId: string, user: AqeelUser, input: { question?: string; starter?: string; channel?: Channel }): Promise<AskResult> {
  const now = deps.now(), run = runIn(deps.db, tenantId), channel: Channel = input.channel ?? 'app';
  const starter = input.starter ? STARTERS.find((s) => s.key === input.starter) : undefined;
  const userLang: Lang = user.language === 'ar' ? 'ar' : 'en';
  const split = splitBulk((starter ? (userLang === 'ar' ? starter.ar : starter.en) : input.question ?? '').slice(0, QUESTION_MAX));
  const lang = starter ? userLang : languageOf(split.own, userLang);
  const ruled: Call | null = starter ? starter.call : split.pasted ? null : rulesPlan(split.own);

  // 1. the cap and the context, in one transaction that also reserves the question
  const start = await run(async (tx) => {
    const s = (await tx.query(`SELECT aqeel_enabled, whatsapp_prices_enabled, aqeel_polish_enabled FROM company_setting`)).rows[0];
    if (!s?.aqeel_enabled) throw new AqeelOff();
    await tx.query(`SELECT pg_advisory_xact_lock(hashtextextended($1::text, 27))`, [user.id]);
    const conversationId = await conversationFor(tx, user.id, channel, now);
    const history = (await tx.query(`SELECT role, text, refs, tainted FROM aqeel_message WHERE conversation_id = $1 AND created_at > $2::timestamptz - make_interval(mins => $3) ORDER BY seq DESC LIMIT 20`, [conversationId, now, FRESH_MINUTES])).rows.reverse();
    const cap = await capState(tx, user.id, now, lang);
    const useModel = !ruled && !!deps.reader && !cap.reached;
    if (useModel) await tx.query(`INSERT INTO aqeel_question_log (tenant_id, user_id, asked_at) VALUES (app_current_tenant(), $1, $2)`, [user.id, now]);
    await tx.query(`INSERT INTO aqeel_message (tenant_id, conversation_id, user_id, role, text, language, counted, created_at) VALUES (app_current_tenant(), $1, $2, 'user', $3, $4, $5, $6)`, [conversationId, user.id, channel === 'whatsapp' ? WHATSAPP_QUESTION_NOT_KEPT : split.shown.slice(0, 4000), lang, useModel, now]);
    return { conversationId, history, cap, useModel, pricesOnWhatsapp: !!s.whatsapp_prices_enabled, polishOn: s.aqeel_polish_enabled === true };
  });
  const known: KnownId[] = dedupe(start.history.flatMap((m) => (m.refs ?? []) as KnownId[])).slice(-REGISTRY_CAP);
  const lastTainted = [...start.history].reverse().find((m) => m.role === 'aqeel')?.tainted === true;

  /** A model call that can only help: any failure (no cassette, no key, the API) gives null and the rules answer. */
  const model = async (task: JsonTask): Promise<unknown> => {
    if (!deps.reader) return null;
    try { return await runWithUsage({ tenantId, userId: user.id }, () => deps.reader!.readJson(task)); } catch (e) { console.error(`[aqeel] ${task.name}: ${e instanceof Error ? e.name : 'failed'}`); return null; }
  };

  // 2. the plan
  let calls: Call[] = ruled ? [ruled] : [];
  let none: NeverReason | null = null;
  let answeredBy: AskResult['answeredBy'] = 'rules';
  const parts: string[] = [];
  if (start.useModel) {
    const raw = await model(planTask({ question: split.shown, today: now.toISOString().slice(0, 10), earlier: start.history.filter((m) => m.role === 'user' && m.text !== WHATSAPP_QUESTION_NOT_KEPT).map((m) => m.text as string), known }));   // the WhatsApp markers are not questions: the model never reads them
    const plan = checkPlan(raw, { own: split.own, known, pasted: !!split.pasted });
    if (plan) {
      answeredBy = 'model'; calls = plan.calls; none = plan.none;
      if (!none && !calls.length) {
        if (plan.dropped.length) parts.push(t(lang, 'I could not match that to a record. Give the RFQ reference or the full name.', 'لم أتمكن من ربط ذلك بسجل. اكتب مرجع الطلب أو الاسم كاملًا.'));
        else none = 'out_of_scope';
      }
    } else parts.push(noModelAnswer(lang));
  } else if (!ruled) parts.push(start.cap.reached ? start.cap.message! : noModelAnswer(lang));

  // 3. a turn that reads outside text writes no draft and no card; after such a turn a card needs the person to name its target
  let blockedByTaint = false;
  if (calls.some((c) => TOOLS[c.tool].readsOutside)) {
    const kept = calls.filter((c) => TOOLS[c.tool].kind === 'read');
    blockedByTaint = kept.length < calls.length;
    calls = kept;
  } else if (lastTainted) {
    const kept = calls.filter((c) => TOOLS[c.tool].kind !== 'act' || [c.args.ref, c.args.message_id].some((v) => typeof v === 'string' && appearsIn(v, split.own)));
    if (kept.length < calls.length) parts.push(t(lang, 'Name the RFQ in your message and ask again.', 'اذكر مرجع الطلب في رسالتك واطلب مرة أخرى.'));
    calls = kept;
  }
  let href: Rec | null = null;
  // 3b. THE STAFF LINE (decision 67; WHATSAPP-RECONCILE section 5, whatsapp-tasks.ts): the same plan, cut to what may happen on WhatsApp for this person. A prepare call is not run but deferred
  //     to a confirm button; propose_send never runs; a money tool runs only where the Owner allows prices on WhatsApp; a Manager runs only the reads they may do in the app. Fixed words, no model.
  const deferred: Call[] = [];
  if (channel === 'whatsapp') {
    calls = calls.filter((c) => {
      const v = whatsappVerdict(c.tool, user, start.pricesOnWhatsapp);
      if (v === 'run') return true;
      // a note is kept as the person TYPED it (cut from their own message, as the app's tool does), so the press can find it again in the same words
      if (v === 'defer') { const note = typeof c.args.note === 'string' ? typedSpan(c.args.note, split.own) : null; const { note: _n, ...rest } = c.args; deferred.push({ ...c, args: note ? { ...rest, note } : rest }); return false; }
      parts.push(whatsappRefusal(v, lang));
      if (v === 'no_send') href ??= { type: 'screen', id: 'send', label: t(lang, 'Open', 'فتح'), href: screenHref(user, '/rfqs') };
      return false;
    });
  }
  if (none) {
    const r = neverAnswer(none, lang);
    parts.push(r.text);
    if (r.href) href = { type: 'screen', id: none, label: t(lang, 'Open', 'فتح'), href: screenHref(user, r.href) };
    answeredBy = 'fixed';
  }

  // 4. code runs the tools
  const outs: Array<{ call: Call; out: ToolOut; data: unknown }> = [];
  const ctx: ToolContext = {
    tenantId, run, user, lang, now, own: split.own, pasted: split.pasted, conversationId: start.conversationId, reader: start.useModel ? deps.reader : null, channel,
    fetchOriginal: deps.fetchOriginal ? (m, r) => deps.fetchOriginal!(deps.db, m, r) : undefined,
  };
  for (const call of calls) {
    try {
      const out = await EXECUTORS[call.tool](ctx, call.args);
      outs.push({ call, out, data: stripMoney(call.tool, out.data, channel, start.pricesOnWhatsapp) });
    } catch (e) {
      if (e instanceof ToolRefusal) parts.push(e.say(lang));
      else if (SERVICE_ERRORS.some((k) => e instanceof k)) parts.push((e as Error).message);
      else { console.error('[aqeel] tool failed:', call.tool, e instanceof Error ? e.message : e); parts.push(t(lang, 'That did not work. Open the screen and try there.', 'لم ينجح ذلك. افتح الشاشة وحاول من هناك.')); }
    }
  }

  // 5. the words: the presenter for what is worth wording, the stored facts as they are otherwise
  const tainted = outs.some((o) => o.out.tainted);
  const present = outs.filter((o) => o.out.present && TOOLS[o.call.tool].kind === 'read');
  let worded: string | null = null;
  if (present.length && answeredBy === 'model') {
    // where prices are hidden, outside text (which may quote them) is not given to the model either
    const untrusted: Untrusted[] = present.flatMap((o) => (hidesMoney(channel, start.pricesOnWhatsapp) && TOOLS[o.call.tool].money.length ? [] : o.out.untrusted ?? []));
    const raw = parseAnswerJson(await model(answerTask({ question: split.shown, lang, results: present.map((o) => ({ tool: o.call.tool, data: o.data })), untrusted })));
    const guide = present.find((o) => o.call.tool === 'guide_help');
    // guide help: a name the model wrote itself means its words are dropped and the guide's own text is shown
    if (raw && !(guide && writtenName(raw.answer, JSON.stringify(guide.data), lang))) worded = filterAnswer(guide ? resolveNames(raw.answer, userLang) : raw.answer, present.map((o) => o.data), lang) || null;
  }
  if (worded) parts.unshift(worded);
  parts.push(...outs.filter((o) => !worded || !present.includes(o)).map((o) => o.out.lines(o.data, lang)));
  if (blockedByTaint) parts.push(taintedDraftAnswer(lang));

  // 6. polish the person's own note: only where the company setting aqeel_polish_enabled is on (default off, database only: SPOT-PLAN.md), and never in a turn
  //    that read outside text. Off, no polish model call is made and the note stays in the draft exactly as typed.
  const drafts = outs.flatMap((o) => o.out.drafts ?? []);
  for (const req of outs.map((o) => o.out.polish).filter((p): p is PolishRequest => !!p)) {
    if (!start.polishOn || tainted || !start.useModel) continue;
    const done = await polish(deps, tenantId, user, req, model);
    if (done) {
      const i = drafts.findIndex((d) => d.messageId === req.messageId);
      if (i >= 0) drafts[i] = done;
      parts.push(t(lang, 'I tidied the wording of your note. Read it; “Use my words as typed” puts your own back.', 'صغتُ ملاحظتك صياغة أنسب. اقرأها؛ زر «استخدم كلماتي كما كتبتها» يعيد نصك.'));
    }
  }

  // 7. store and record
  const answer = parts.filter(Boolean).join('\n\n') || noModelAnswer(lang);
  const records = dedupe([...outs.flatMap((o) => o.out.records ?? []), ...(href ? [href] : [])]).slice(0, 20);
  const ids = dedupe(outs.flatMap((o) => o.out.ids ?? [])).slice(0, REGISTRY_CAP);
  const cards = outs.flatMap((o) => o.out.cards ?? []);
  const tools = outs.map((o) => o.call.tool);
  // name shield (decision 28): the stored and shown answer holds no placeholder (a token the person typed, or one in our own records, is theirs)
  assertNoPlaceholder('Aqeel\'s answer', answer, [split.shown, JSON.stringify(outs.map((o) => o.data))]);
  const end = await run(async (tx) => {
    const cap = await capState(tx, user.id, now, lang);
    // the stored refs are our own ids and names; what the links need is rebuilt from them
    const messageId = (await tx.query(
      `INSERT INTO aqeel_message (tenant_id, conversation_id, user_id, role, text, language, refs, tools, card_ids, tainted, created_at) VALUES (app_current_tenant(), $1, $2, 'aqeel', $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
      [start.conversationId, user.id, channel === 'whatsapp' ? WHATSAPP_ANSWER_NOT_KEPT : tainted ? TAINTED_NOT_KEPT : answer.slice(0, 4000), lang, JSON.stringify(ids), tools, cards.map((c) => c.id), tainted, now])).rows[0].id as string;
    await audit(tx, { actor: 'system:aqeel', action: 'aqeel.asked', entity: 'aqeel_conversation', entityId: start.conversationId, data: { on_behalf_of: `user:${user.id}`, channel, tools, tainted, cap_left: cap.left } });
    return { messageId, cap };
  });
  const { usdReached: _u, ...cap } = end.cap;
  return { conversationId: start.conversationId, messageId: end.messageId, answer, language: lang, answeredBy, refused: none, tools, records, cards, drafts, read: outs.map((o) => o.out.read).find(Boolean) ?? null, tainted, cap, deferred };
}

/**
 * THE STAFF LINE'S PREPARE BUTTON, pressed (decision 67): runs ONE deferred prepare call as the person, now, with their role and visibility re-read by the tool itself (loadVisibleRfq, mustWork) and the
 * WhatsApp rule checked again (a role or the Owner's prices switch may have changed since the question). It writes the draft as the app's Aqeel would; nothing is sent (the person sends it in MARSA).
 * No model call: the note was the person's own words when the question was read, and polishing is never done here.
 */
export async function runDeferred(deps: AqeelDeps, tenantId: string, user: AqeelUser, call: Call, o: { own?: string } = {}): Promise<{ answer: string; records: Rec[]; drafts: DraftOut[]; ok: boolean }> {
  const now = deps.now(), run = runIn(deps.db, tenantId);
  const lang: Lang = user.language === 'ar' ? 'ar' : 'en';
  const start = await run(async (tx) => {
    const s = (await tx.query(`SELECT aqeel_enabled, whatsapp_prices_enabled FROM company_setting`)).rows[0];
    if (!s?.aqeel_enabled) throw new AqeelOff();
    return { conversationId: await conversationFor(tx, user.id, 'whatsapp', now), prices: !!s.whatsapp_prices_enabled };
  });
  const v = whatsappVerdict(call.tool, user, start.prices);
  if (v !== 'defer') return { answer: v === 'run' ? t(lang, 'That did not work. Open the screen and try there.', 'لم ينجح ذلك. افتح الشاشة وحاول من هناك.') : whatsappRefusal(v, lang), records: [], drafts: [], ok: false };
  // `own`: the person's note exactly as they typed it (kept sealed on the button until the press), so the tool cuts it from "their own words" as in the app
  const ctx: ToolContext = { tenantId, run, user, lang, now, own: o.own ?? '', pasted: null, conversationId: start.conversationId, reader: null, channel: 'whatsapp' };
  try {
    const out = await EXECUTORS[call.tool](ctx, call.args);
    const data = stripMoney(call.tool, out.data, 'whatsapp', start.prices);
    await run((tx) => audit(tx, { actor: 'system:aqeel', action: 'aqeel.prepared', entity: 'aqeel_conversation', entityId: start.conversationId, data: { on_behalf_of: `user:${user.id}`, channel: 'whatsapp', tool: call.tool } }));
    return { answer: out.lines(data, lang), records: out.records ?? [], drafts: out.drafts ?? [], ok: true };
  } catch (e) {
    if (e instanceof ToolRefusal) return { answer: e.say(lang), records: [], drafts: [], ok: false };
    if (SERVICE_ERRORS.some((k) => e instanceof k)) return { answer: (e as Error).message, records: [], drafts: [], ok: false };
    throw e;
  }
}

/** Any doubt (no answer, a changed figure or name, the partner guard, the draft moved on) leaves the person's own words. */
async function polish(deps: AqeelDeps, tenantId: string, user: AqeelUser, req: PolishRequest, model: (t: JsonTask) => Promise<unknown>): Promise<DraftOut | null> {
  const run = runIn(deps.db, tenantId);
  const stop = await run(async (tx) => (await tx.query(`SELECT aqeel_polish_enabled FROM company_setting`)).rows[0]?.aqeel_polish_enabled !== true || (await capState(tx, user.id, deps.now(), 'en')).usdReached);
  if (stop) return null;   // off (the default) or over the allowance: no model call
  const raw = (await model(polishTask({ note: req.note, lang: req.lang, reference: req.reference }))) as { text?: unknown } | null;
  // the draft's own fields: what the rewrite may name besides the note
  const own = (await run((tx) => tx.query(`SELECT subject, body, to_addrs FROM rfq_message WHERE id = $1`, [req.messageId]))).rows[0] as { subject: string | null; body: string; to_addrs: string[] } | undefined;
  const text = typeof raw?.text === 'string' ? raw.text.trim() : '';
  const check = text ? checkPolish(req.note, text, req.lang, [req.reference, own?.subject ?? '', String(own?.body ?? '').replace(req.note, ''), ...(own?.to_addrs ?? [])]) : { ok: false as const, why: 'no answer' };
  if (!check.ok || text === req.note) return null;
  try {
    return await withTenant(deps.db, tenantId, async (tx) => {
      const m = (await tx.query(`SELECT body FROM rfq_message WHERE id = $1 AND status = 'draft' FOR UPDATE`, [req.messageId])).rows[0];
      if (!m || !String(m.body).includes(req.note)) return null;
      const typed = String(m.body);
      const polished = insertNote(typed.replace(`\n\n${req.note}`, ''), text);
      assertNoPlaceholder('Aqeel\'s polish', polished, [typed]);   // name shield (decision 28): model output, restored by the gateway
      await editRequestDraft(tx, `user:${user.id}`, req.messageId, { body: polished });   // the partner guard runs on the result
      await tx.query(`INSERT INTO aqeel_polish (message_id, tenant_id, user_id, typed_body, polished_body) VALUES ($1, app_current_tenant(), $2, $3, $4)
        ON CONFLICT (message_id) DO UPDATE SET user_id = excluded.user_id, typed_body = excluded.typed_body, polished_body = excluded.polished_body, created_at = now()`, [req.messageId, user.id, typed, polished]);
      return draftOut(tx, user, req.messageId, true);
    });
  } catch (e) {
    if (e instanceof SourcingError) return null;
    throw e;
  }
}

/**
 * "Use my words as typed". 'not_found': no such note of this person, or its RFQ is no longer one they may see. 'not_yours': they may see it but no longer change it.
 * Null when there is nothing to put back because the draft changed since.
 */
export async function useTypedWords(deps: AqeelDeps, tenantId: string, user: AqeelUser, messageId: string): Promise<DraftOut | 'not_found' | 'not_yours' | null> {
  return withTenant(deps.db, tenantId, async (tx) => {
    const p = (await tx.query(`SELECT p.typed_body, p.polished_body, m.body, m.status, m.rfq_id FROM aqeel_polish p JOIN rfq_message m ON m.id = p.message_id AND m.tenant_id = p.tenant_id WHERE p.message_id = $1 AND p.user_id = $2 FOR UPDATE`, [messageId, user.id])).rows[0];
    if (!p) return 'not_found';
    const rfq = await loadVisibleRfq(tx, user, p.rfq_id).catch((e: unknown) => { if (e instanceof ToolRefusal) return null; throw e; });
    if (!rfq) return 'not_found';
    if (!mayEdit(user, rfq)) return 'not_yours';
    if (p.status !== 'draft' || p.body !== p.polished_body) return null;
    await editRequestDraft(tx, `user:${user.id}`, messageId, { body: p.typed_body });
    await tx.query(`DELETE FROM aqeel_polish WHERE message_id = $1`, [messageId]);
    return draftOut(tx, user, messageId);
  });
}
