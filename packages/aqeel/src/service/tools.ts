// The 24 tools over the EXISTING services, with the person's own permissions and visibility. Read tools return our own fields in `data`; anything written outside the
// company goes in `untrusted` only. Prepare tools write drafts made from templates (never model prose). Act tools only build a card (cards.ts): they import no act.
import type { Tx } from '@spot/db';
import { can, canReviewSanctions } from '@spot/access';
import { ASKABLE, choiceIsFor, savedChoice, addTimeline, stampFooter, countText, loadPortResolver, portModeOfLane, rfqVisibleSql, workingMinutesBetween, type CountedNoun, type JsonReader, greetingName, assertNoPlaceholder } from '@spot/kernel';
import { cardVisibleSql, readerContext, rfqReadiness, upsertQuestionsDraft, pasteView } from '@spot/intake/service';
import { readPlainRequest } from '@spot/intake';
import { loadWorkList, WORK_PAGE_MAX, type TagCode } from '@spot/intake/inbox';
import { runWithUsage } from '@spot/llm';
import { companyCalendar, companyInfo, draftFollowup, editRequestDraft, listReplies, loadRfqContext, loadRfqLanes, matchPartners, partnerFollowupMessage, partnerReminderMessage, partnersStillHolding, toRequestInput, MAX_UNANSWERED_REMINDERS, type RequestLane } from '@spot/sourcing/service';
import { getComparison, getQuotation } from '@spot/quoting/service';
import { BOTH_DIVIDER, dayText, loadTemplate, renderTemplate, type TemplateLanguage } from '@spot/quoting/quotation';
import { LOST_REASONS } from '@spot/outcome';
import type { MailItem } from '@spot/mail';
import { SCREEN_PATH, type ToolName } from '../catalogue.ts';
import { searchGuides } from '../guides.ts';
import { resolveNames } from '../guide-names.ts';
import { insertNote } from '../polish.ts';
import type { KnownId } from '../plan.ts';
import type { Untrusted } from '../present.ts';
import { clipText, squash, t, typedSpan, UUID_RE, type Lang } from '../text.ts';
import { buildCard, CARD_HEADER, CARD_ROUTES, type CardSpec, type CardView } from './cards.ts';
import { loadVisibleRfq, mustWork, ToolRefusal, viewerOf, type AqeelUser, type Run } from './context.ts';
import { draftHref, rfqHref, screenHref } from './links.ts';

export interface Rec { type: 'rfq' | 'partner' | 'screen' | 'draft'; id: string; reference?: string; label: string; href: string }
export interface DraftOut { messageId: string; rfqId: string; reference: string; kind: string; href: string; to: string[]; subject: string; body: string; polished: boolean; canUseTypedWords: boolean }
export interface PolishRequest { messageId: string; rfqId: string; reference: string; note: string; lang: 'en' | 'ar' }
export interface ReadCard { read: unknown; card: CardView | null }
export interface ToolOut {
  data: unknown; lines: (data: any, lang: Lang) => string;
  records?: Rec[]; ids?: KnownId[]; untrusted?: Untrusted[]; cards?: CardView[]; drafts?: DraftOut[]; read?: ReadCard; polish?: PolishRequest;
  /** The presenter words this result; without it the lines are the answer. */
  present?: boolean; tainted?: boolean;
}
export interface ToolContext {
  tenantId: string; run: Run; user: AqeelUser; lang: Lang; now: Date; own: string; pasted: string | null; conversationId: string; reader: JsonReader | null;
  /** Round 4.4: where the question came from. On the WhatsApp staff line a few facts are left out (the sanctions count: the owner kept sanctions off the staff line). */
  channel?: 'app' | 'whatsapp';
  fetchOriginal?: (mailboxId: string, providerRef: string) => Promise<MailItem | null>;
}
type Args = Record<string, any>;
type Tool = (c: ToolContext, a: Args) => Promise<ToolOut>;

const actor = (u: AqeelUser) => `user:${u.id}`;
const n = (count: number, noun: CountedNoun, l: Lang) => countText(count, noun, l);
const list = (items: string[]) => items.map((x) => `- ${x}`).join('\n');
const iso = (d: unknown): string | null => (d ? new Date(d as string).toISOString().slice(0, 16).replace('T', ' ') : null);
// a link to an RFQ: its pane in the inbox for a person who works RFQs, its read-only page for a manager (links.ts)
const rfqRec = (u: AqeelUser, r: { id: string; reference: string }): Rec => ({ type: 'rfq', id: r.id, reference: r.reference, label: r.reference, href: rfqHref(u, r.id) });
const rfqId = (r: { id: string; reference: string }): KnownId => ({ type: 'rfq', id: r.id, ref: r.reference });
const about = (u: AqeelUser, r: { id: string; reference: string }) => ({ records: [rfqRec(u, r)], ids: [rfqId(r)] });
const one = <T>(v: T[]): T[] => [...new Map(v.map((x: any) => [x.id, x])).values()] as T[];

const STAGE: Record<string, [string, string]> = {
  new: ['To check', 'للمراجعة'], sourcing: ['Getting partner prices', 'بانتظار أسعار الشركاء'], compare: ['Compare the prices', 'مقارنة الأسعار'], quote: ['Quote the customer', 'إعداد عرض السعر للعميل'],
  awaiting: ['Waiting for the customer', 'بانتظار العميل'], closed: ['Closed', 'مغلق'], paused: ['Paused', 'متوقف مؤقتًا'], won: ['Won', 'تم الفوز'], lost: ['Lost', 'خسارة'], expired: ['Expired', 'منتهي الصلاحية'], cancelled: ['Cancelled', 'ملغى'],
};
const statusLabel = (r: { stage: string; status: string }, l: Lang) => t(l, ...(STAGE[r.status === 'open' ? r.stage : r.status] ?? ([r.stage, r.stage] as [string, string])));
const LANE_SQL = `(SELECT string_agg(coalesce(l.origin_locode, l.origin_text, '?') || ' > ' || coalesce(l.dest_locode, l.dest_text, '?'), ', ' ORDER BY l.seq) FROM rfq_lane l WHERE l.rfq_id = r.id)`;

async function partnerBy(tx: Tx, said: string): Promise<{ id: string; name: string; emails: string[]; language: 'en' | 'ar' }> {
  const rows = (await tx.query(`SELECT id, name, emails, language FROM freight_partner`)).rows;
  let hit = UUID_RE.test(said) ? rows.filter((p) => p.id === said) : rows.filter((p) => squash(p.name) === squash(said));
  if (!hit.length && !UUID_RE.test(said)) hit = rows.filter((p) => squash(p.name).includes(squash(said)));
  if (hit.length !== 1) throw new ToolRefusal(hit.length ? `More than one partner matches “${said}”: give the full name.` : `I could not find a partner “${said}”.`, hit.length ? `أكثر من شريك يطابق «${said}»: اكتب الاسم كاملًا.` : `لم أجد شريكًا باسم «${said}».`);
  return hit[0];
}

/** The draft as the person will read it on screen. */
async function draftOut(tx: Tx, user: AqeelUser, messageId: string, polished = false): Promise<DraftOut> {
  const m = (await tx.query(`SELECT m.id, m.rfq_id, m.kind, m.to_addrs, m.subject, m.body, r.reference FROM rfq_message m JOIN rfq r ON r.id = m.rfq_id AND r.tenant_id = m.tenant_id WHERE m.id = $1`, [messageId])).rows[0];
  return { messageId: m.id, rfqId: m.rfq_id, reference: m.reference, kind: m.kind, href: draftHref(user, m.rfq_id, m.kind), to: m.to_addrs, subject: m.subject, body: m.body, polished, canUseTypedWords: polished };
}
async function drafted(tx: Tx, user: AqeelUser, r: { id: string; reference: string }, messageId: string, polish?: PolishRequest): Promise<ToolOut> {
  const d = await draftOut(tx, user, messageId);
  return {
    data: { reference: r.reference, draft_kind: d.kind }, drafts: [d], polish, records: [rfqRec(user, r)], ids: [rfqId(r), { type: 'draft', id: messageId, ref: r.reference, note: d.kind }],
    lines: (_x, l) => t(l, `A draft is ready on ${r.reference}. Nothing was sent: read it and press Send yourself.`, `المسودة جاهزة على ${r.reference}. لم يُرسل شيء: اقرأها ثم اضغط إرسال بنفسك.`),
  };
}
async function card(c: ToolContext, tx: Tx, r: { id: string; reference: string } | null, spec: CardSpec): Promise<ToolOut> {
  const view = await buildCard(tx, c.user, spec, { conversationId: c.conversationId, now: c.now, lang: c.lang });
  return {
    data: { card: view.action, reference: r?.reference ?? null }, cards: [view], ...(r ? about(c.user, r) : {}),
    lines: (_x, l) => t(l, 'Read the card below. Nothing happens until you press the button.', 'اقرأ البطاقة أدناه. لا يحدث شيء حتى تضغط الزر.'),
  };
}

const find_rfqs: Tool = (c, a) => c.run(async (tx) => {
  const vis = rfqVisibleSql(await viewerOf(tx, c.user), 1);
  const params: unknown[] = [c.user.id];
  const where = [vis];
  const add = (sql: (p: string) => string, v: unknown) => { params.push(v); where.push(sql(`$${params.length}`)); };
  if (a.scope === 'mine') where.push('r.assignee_id = $1::uuid');
  if (a.scope === 'unassigned') where.push('r.assignee_id IS NULL');
  if (a.status) add((p) => `r.status = ${p}`, a.status); else where.push(`r.status IN ('open', 'paused')`);
  if (a.stage) add((p) => `r.stage = ${p}`, a.stage);
  if (a.mode) add((p) => `EXISTS (SELECT 1 FROM rfq_lane x WHERE x.rfq_id = r.id AND x.mode = ${p})`, a.mode);
  if (a.text) add((p) => `(r.reference ILIKE ${p} OR c.name ILIKE ${p} OR r.customer_name_read ILIKE ${p} OR ${LANE_SQL} ILIKE ${p}
    OR EXISTS (SELECT 1 FROM rfq_lane x LEFT JOIN ref_unlocode o ON o.code = x.origin_locode LEFT JOIN ref_unlocode d ON d.code = x.dest_locode WHERE x.rfq_id = r.id AND (o.name ILIKE ${p} OR d.name ILIKE ${p} OR x.origin_text ILIKE ${p} OR x.dest_text ILIKE ${p}))
    OR EXISTS (SELECT 1 FROM rfq_message m JOIN freight_partner f ON f.id = m.partner_id WHERE m.rfq_id = r.id AND f.name ILIKE ${p}))`, `%${String(a.text).replace(/[%_\\]/g, '\\$&')}%`);
  const rows = (await tx.query(
    `SELECT r.id, r.reference, r.stage, r.status, r.updated_at, r.customer_name_read, c.name AS customer, c.name_confirmed, u.display_name AS assignee, ${LANE_SQL} AS lanes,
            (SELECT l.mode FROM rfq_lane l WHERE l.rfq_id = r.id ORDER BY l.seq LIMIT 1) AS mode, count(*) OVER () AS total
     FROM rfq r LEFT JOIN customer c ON c.id = r.customer_id AND c.tenant_id = r.tenant_id LEFT JOIN app_user u ON u.id = r.assignee_id AND u.tenant_id = r.tenant_id
     WHERE ${where.join(' AND ')} ORDER BY r.created_at DESC LIMIT ${Number(a.limit ?? 10)}`, params)).rows;
  const untrusted: Untrusted[] = [];
  const rfqs = rows.map((r) => {
    const confirmed = r.name_confirmed ? (r.customer as string) : null;
    if (!confirmed && (r.customer ?? r.customer_name_read)) untrusted.push({ source: 'customer_name_read', id: r.reference, text: String(r.customer ?? r.customer_name_read).slice(0, 200) });
    return { reference: r.reference, customer: confirmed, lanes: r.lanes, mode: r.mode, status: statusLabel(r as never, c.lang), assignee: r.assignee, updated: iso(r.updated_at) };
  });
  const total = Number(rows[0]?.total ?? 0);
  return {
    data: { total, rfqs }, untrusted, present: rows.length > 0, records: rows.map((r) => rfqRec(c.user, r as never)), ids: rows.map((r) => rfqId(r as never)),
    lines: (d, l) => d.rfqs.length ? `${n(d.total, 'rfq', l)}\n${list(d.rfqs.map((r: any) => [r.reference, r.customer, r.lanes, r.status].filter(Boolean).join(' · ')))}` : t(l, 'No RFQ matches that.', 'لا يوجد طلب مطابق.'),
  };
});

const rfq_status: Tool = (c, a) => c.run(async (tx) => {
  const r = await loadVisibleRfq(tx, c.user, a.ref);
  const readiness = await rfqReadiness(tx, r.id);
  const holding = await partnersStillHolding(tx, r.id);
  // W3 5.0 (2nd): a Manager on the staff line gets no person's name and no customer or missing-item text: counts only (the owner: "Nothing else")
  const bare = managerOnWhatsApp(c);
  const assignee = !bare && r.assignee_id ? (await tx.query(`SELECT display_name FROM app_user WHERE id = $1`, [r.assignee_id])).rows[0]?.display_name ?? null : null;
  const x = (await tx.query(
    `SELECT (SELECT count(*) FROM rfq_message WHERE rfq_id = $1 AND status = 'draft') AS drafts, (SELECT count(*) FROM rfq_message WHERE rfq_id = $1 AND kind = 'partner_request' AND status = 'sent') AS requests,
            (SELECT count(*) FROM partner_reply WHERE rfq_id = $1) AS replies, (SELECT count(*) FROM partner_quote WHERE rfq_id = $1 AND status IN ('received', 'selected')) AS quotes,
            (SELECT count(*) FROM lane_review WHERE rfq_id = $1 AND state = 'open') AS reviews, (SELECT count(*) FROM customer_quote WHERE rfq_id = $1 AND status = 'sent') AS quotation_sent`, [r.id])).rows[0];
  const waits: Array<{ kind: string; who?: string; items?: string[]; count?: number }> = [];
  if (r.status === 'open') {
    if (!r.assignee_id) waits.push({ kind: 'claim' });
    if (!readiness.partnerRequests.ok && r.stage === 'new') waits.push(bare ? { kind: 'missing', count: readiness.partnerRequests.missing.length } : { kind: 'missing', items: readiness.partnerRequests.missing.map((m) => m.text) });
    const asks = ((r.open_questions ?? []) as Array<{ text: string }>).map((q) => q.text);
    if (asks.length) waits.push(bare ? { kind: 'customer_questions', count: asks.length } : { kind: 'customer_questions', items: asks });
    if (Number(x.drafts)) waits.push({ kind: 'drafts', count: Number(x.drafts), who: assignee ?? undefined });
    // round 5.0: a Manager on the staff line gets no partner name (the owner: nothing beyond the reference, markup, selling price and credit days): the partners still holding are a count
    if (bare) { if (holding.length) waits.push({ kind: 'partners', count: holding.length }); } else for (const h of holding) waits.push({ kind: 'partner', who: h.name });
    if (Number(x.reviews)) waits.push({ kind: 'lane_review', count: Number(x.reviews) });
    if (Number(x.quotation_sent)) waits.push({ kind: 'customer_answer' });
  }
  const data = { reference: r.reference, status: statusLabel(r as never, c.lang), assignee, deadline: iso(r.rfq_deadline), drafts: Number(x.drafts), requests_sent: Number(x.requests), replies: Number(x.replies), quotes: Number(x.quotes), waits_on: waits };
  return {
    data, present: true, ...about(c.user, r as never),
    lines: (d, l) => {
      const say = (w: any): string => w.kind === 'claim' ? t(l, 'someone to claim it', 'من يستلمه') : w.kind === 'missing' ? `${t(l, 'missing', 'بيانات ناقصة')}: ${w.items ? w.items.join(' ') : w.count}` : w.kind === 'customer_questions' ? t(l, 'questions for the customer', 'أسئلة للعميل')
        : w.kind === 'drafts' ? `${t(l, 'drafts to send', 'مسودات للإرسال')}: ${n(w.count, 'draft', l)}` : w.kind === 'partner' ? `${t(l, 'a price from', 'سعر من')} ${w.who}` : w.kind === 'partners' ? `${t(l, 'prices from partners', 'أسعار من الشركاء')}: ${w.count}` : w.kind === 'lane_review' ? t(l, 'a second-lane review', 'مراجعة المسار الثاني') : t(l, 'the customer\'s answer', 'رد العميل');
      return `${d.reference}: ${d.status}${d.assignee ? ` · ${d.assignee}` : ''}\n${d.waits_on.length ? `${t(l, 'Waiting for', 'بانتظار')}:\n${list(d.waits_on.map(say))}` : t(l, 'Nothing is waiting.', 'لا شيء بالانتظار.')}`;
    },
  };
});

/**
 * "What needs me": EXACTLY the inbox's "Needs me" list (THE ONE SOURCE, @spot/intake/inbox rfqWork; decisions 61, 62), sorted into the same buckets as before by the tag's code, so Aqeel and the
 * mail list can never disagree. Plus the two counts that are not RFQ rows: mail needing a person and (for a sanctions reviewer) open matches.
 */
const BUCKET_OF: Partial<Record<TagCode, string>> = {
  needs_send_requests: 'drafts_to_send', needs_send_reminder: 'drafts_to_send', needs_send_quotation: 'drafts_to_send', needs_booking: 'drafts_to_send',
  unassigned: 'unclaimed',
  needs_partner_reply_read: 'replies_unread', customer_answered: 'replies_unread', colleague_replied: 'replies_unread', approval_back: 'replies_unread',
  quotation_lapsing: 'quotations_expiring',
};
const what_needs_me: Tool = (c) => c.run(async (tx) => {
  const needs = await loadWorkList(tx, await viewerOf(tx, c.user), { folder: 'needs_me', limit: WORK_PAGE_MAX, now: c.now });
  const buckets: Record<string, Array<{ id: string; reference: string }>> = { drafts_to_send: [], unclaimed: [], replies_unread: [], quotations_expiring: [], other_steps: [] };
  for (const i of [...needs.items].sort((a, b) => a.reference.localeCompare(b.reference))) {
    const b = buckets[BUCKET_OF[i.work.tag.code] ?? 'other_steps']!;
    if (b.length < 20) b.push({ id: i.rfqId, reference: i.reference });
  }
  const mail = Number((await tx.query(`SELECT count(*) AS n FROM triage_item t WHERE state = 'open' AND t.kind = 'processing_failed' AND ${cardVisibleSql('t', 1)}`, [c.user.id])).rows[0].n);
  // round 4.4: never on WhatsApp (the owner: the sanctions alert stays off the staff line, as it would leave through Meta; the count would too)
  const sanctions = c.channel !== 'whatsapp' && canReviewSanctions(c.user) ? Number((await tx.query(`SELECT count(*) AS n FROM sanction_hit WHERE status = 'open'`)).rows[0].n) : null;
  const all = one(Object.values(buckets).flat());
  const data = { ...Object.fromEntries(Object.entries(buckets).map(([k, v]) => [k, v.map((r) => r.reference)])), mail_needing_a_person: mail, ...(sanctions === null ? {} : { sanctions_hits: sanctions }) };
  const NAMES: Record<string, [string, string]> = { drafts_to_send: ['Drafts to send', 'مسودات للإرسال'], unclaimed: ['Nobody has claimed', 'لم يستلمها أحد'], replies_unread: ['Replies and answers waiting for you', 'ردود وإجابات بانتظارك'], quotations_expiring: ['Quotations expiring soon', 'عروض تنتهي قريبًا'], other_steps: ['Other steps waiting for you', 'خطوات أخرى بانتظارك'] };
  return {
    data, present: false, records: all.map((x) => rfqRec(c.user, x)), ids: all.map(rfqId),
    lines: (d, l) => {
      const out = Object.entries(NAMES).filter(([k]) => d[k].length).map(([k, v]) => `${t(l, ...v)}: ${d[k].join(', ')}`);
      if (d.mail_needing_a_person) out.push(`${t(l, 'Mail needing a person', 'بريد يحتاج إلى شخص')}: ${n(d.mail_needing_a_person, 'mail', l)}`);
      if (d.sanctions_hits) out.push(`${t(l, 'Sanctions matches to review', 'مطابقات عقوبات للمراجعة')}: ${d.sanctions_hits}`);
      return out.length ? list(out) : t(l, 'Nothing is waiting for you right now.', 'لا يوجد شيء بانتظارك الآن.');
    },
  };
});

const partners_not_replied: Tool = (c, a) => c.run(async (tx) => {
  const only = a.ref ? await loadVisibleRfq(tx, c.user, a.ref) : null;
  const vis = rfqVisibleSql(await viewerOf(tx, c.user), 1);
  const rows = (await tx.query(
    `SELECT r.id, r.reference, p.id AS partner_id, p.name AS partner, m.sent_at, m.reminders_sent, m.chase_stopped_at, r.rfq_deadline
     FROM rfq_message m JOIN rfq r ON r.id = m.rfq_id AND r.tenant_id = m.tenant_id JOIN freight_partner p ON p.id = m.partner_id AND p.tenant_id = m.tenant_id
     WHERE ${vis} AND m.kind = 'partner_request' AND m.status = 'sent' AND r.status = 'open' AND ${only ? 'r.id = $2' : 'r.assignee_id = $1::uuid'}
       AND NOT EXISTS (SELECT 1 FROM partner_reply pr WHERE pr.rfq_id = m.rfq_id AND pr.partner_id = m.partner_id) ORDER BY r.reference, p.name LIMIT 50`, only ? [c.user.id, only.id] : [c.user.id])).rows;
  const data = { waiting: rows.map((r) => ({ reference: r.reference, partner: r.partner, asked: iso(r.sent_at), deadline: iso(r.rfq_deadline), reminders_sent: r.reminders_sent, chasing_stopped: !!r.chase_stopped_at && Number(r.reminders_sent) >= MAX_UNANSWERED_REMINDERS })) };
  return {
    data, records: one(rows.map((r) => rfqRec(c.user, r as never))), ids: [...rows.map((r) => rfqId(r as never)), ...rows.map((r): KnownId => ({ type: 'partner', id: r.partner_id, name: r.partner }))],
    lines: (d, l) => d.waiting.length ? list(d.waiting.map((w: any) => `${w.reference} · ${w.partner} · ${t(l, 'asked', 'أُرسل الطلب')} ${w.asked} · ${n(Number(w.reminders_sent), 'reminder', l)}`)) : t(l, 'No partner is holding a request without an answer.', 'لا يوجد شريك لم يرد على طلب مرسل.'),
  };
});

const explain_why: Tool = (c, a) => c.run(async (tx) => {
  const r = await loadVisibleRfq(tx, c.user, a.ref);
  if (a.subject === 'option') {
    const cmp = await getComparison(tx, r.id, { lang: c.lang });
    const options = cmp.options.filter((o) => !a.id || o.id === a.id || o.partners.some((p) => squash(p).includes(squash(a.id))))
      .map((o) => ({ partners: o.partners, complete: o.complete, eligible: o.eligible, lowest_price: o.suggested, why_incomplete: o.incompleteReasons.map((x) => x.text), why_not_eligible: o.eligible ? null : o.ineligibleReason, why_not_lowest_price: o.suggested ? null : o.notSuggestedReason }));
    return {
      data: { reference: r.reference, options }, present: options.length > 0, ...about(c.user, r as never),
      lines: (d, l) => d.options.length ? list(d.options.map((o: any) => `${o.partners.join(' + ')}: ${[...o.why_incomplete, o.why_not_eligible, o.why_not_lowest_price].filter(Boolean).join(' ') || t(l, 'no reason is stored against it', 'لا يوجد سبب مسجل')}`)) : t(l, 'No comparison is stored for this RFQ.', 'لا توجد مقارنة محفوظة لهذا الطلب.'),
    };
  }
  const wanted = a.id ? await partnerBy(tx, a.id) : null;
  const out: Array<{ lane: number; partner: string; matched: boolean; why: string }> = [];
  for (const lane of await loadRfqLanes(tx, r.id)) {
    const m = await matchPartners(tx, { mode: lane.mode, originLocode: lane.originLocode, destLocode: lane.destLocode, originText: lane.originText, destText: lane.destText });
    if (m.problem) { out.push({ lane: lane.seq, partner: '', matched: false, why: m.problem }); continue; }
    out.push(...m.nearMisses.map((x) => ({ lane: lane.seq, partner: x.name, matched: false, why: x.why })), ...m.matches.map((x) => ({ lane: lane.seq, partner: x.name, matched: true, why: x.reason })));
  }
  const partners = wanted ? out.filter((x) => x.partner === wanted.name || !x.partner) : out.slice(0, 20);
  if (wanted && !partners.length) partners.push({ lane: 1, partner: wanted.name, matched: false, why: 'It has no route between these two countries.' });
  return { data: { reference: r.reference, partners }, present: partners.length > 0, ...about(c.user, r as never), lines: (d, l) => d.partners.length ? list(d.partners.map((x: any) => `${x.partner} ${x.matched ? t(l, '(matched)', '(مطابق)') : t(l, '(not matched)', '(غير مطابق)')}: ${x.why}`)) : t(l, 'No partner has a route for this lane.', 'لا يوجد شريك لديه مسار لهذا الخط.') };
});

const hours = (v: unknown) => (v === null || v === undefined ? null : Math.round(Number(v) * 10) / 10);

const partner_response_times: Tool = (c, a) => c.run(async (tx) => {
  const partner = a.partner ? await partnerBy(tx, a.partner) : null;
  const vis = rfqVisibleSql(await viewerOf(tx, c.user), 1);
  const days = Number(a.days ?? 90);
  const rows = (await tx.query(
    `WITH asked AS (
       SELECT m.partner_id, p.name, m.sent_at, (SELECT min(pr.received_at) FROM partner_reply pr WHERE pr.rfq_id = m.rfq_id AND pr.partner_id = m.partner_id) AS got
       FROM rfq_message m JOIN rfq r ON r.id = m.rfq_id AND r.tenant_id = m.tenant_id JOIN freight_partner p ON p.id = m.partner_id AND p.tenant_id = m.tenant_id
       WHERE ${vis} AND m.kind = 'partner_request' AND m.status = 'sent' AND m.sent_at > $2::timestamptz - make_interval(days => $3)
         AND ($4::uuid IS NULL OR m.partner_id = $4) AND ($5::text IS NULL OR EXISTS (SELECT 1 FROM rfq_lane l WHERE l.rfq_id = r.id AND l.mode = $5)))
     SELECT partner_id, name, count(*)::int AS asked, count(got)::int AS answered,
            percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM got - sent_at) / 3600) AS median,
            percentile_cont(0.9) WITHIN GROUP (ORDER BY extract(epoch FROM got - sent_at) / 3600) AS p90
     FROM asked GROUP BY partner_id, name ORDER BY median NULLS LAST, name LIMIT 20`, [c.user.id, c.now, days, partner?.id ?? null, a.mode ?? null])).rows;
  const data = { days, partners: rows.map((r) => ({ partner: r.name, asked: r.asked, answered: r.answered, median_hours: hours(r.median), p90_hours: hours(r.p90) })) };
  return { data, present: rows.length > 0, ids: rows.map((r): KnownId => ({ type: 'partner', id: r.partner_id, name: r.name })), records: [{ type: 'screen', id: 'partners', label: t(c.lang, 'Partners', 'الشركاء'), href: '/partners' }],
    lines: (d, l) => d.partners.length ? list(d.partners.map((x: any) => `${x.partner}: ${t(l, 'answered', 'رد على')} ${x.answered}/${x.asked}${x.median_hours === null ? '' : ` · ${t(l, 'median', 'الوسيط')} ${n(Math.round(x.median_hours), 'hour', l)}`}`)) : t(l, 'No sent request to measure in that period.', 'لا توجد طلبات مرسلة للقياس في هذه الفترة.') };
});

const past_partner_quotes: Tool = (c, a) => c.run(async (tx) => {
  const resolver = await loadPortResolver(tx);
  const place = (said: string): string => {
    if (/^[A-Z]{2}[A-Z2-9]{3}$/.test(said.toUpperCase()) && resolver.ref(said.toUpperCase())) return said.toUpperCase();
    const x = resolver.resolve(said, null, portModeOfLane(a.mode));
    if (x.status === 'known') return x.code;
    throw new ToolRefusal(`I am not sure which place “${said}” is. Give its name more fully or its code.`, `لست متأكدًا من المكان «${said}». اكتب اسمه كاملًا أو رمزه.`);
  };
  const origin = place(a.origin), destination = place(a.destination);
  const vis = rfqVisibleSql(await viewerOf(tx, c.user), 1);
  const rows = (await tx.query(
    `SELECT r.id, r.reference, p.id AS partner_id, coalesce(p.name, 'Rate sheet') AS partner, to_char(q.received_at, 'YYYY-MM-DD') AS received, q.unit, q.unit_amount, trim(q.currency) AS currency, to_char(q.valid_until, 'YYYY-MM-DD') AS valid_until, q.routing, q.status
     FROM partner_quote q JOIN rfq r ON r.id = q.rfq_id AND r.tenant_id = q.tenant_id JOIN rfq_lane l ON l.id = q.lane_id AND l.tenant_id = q.tenant_id LEFT JOIN freight_partner p ON p.id = q.partner_id AND p.tenant_id = q.tenant_id
     WHERE ${vis} AND l.origin_locode = $2 AND l.dest_locode = $3 AND l.mode = $4 AND q.received_at > $5::timestamptz - make_interval(months => $6) AND q.status <> 'superseded'
     ORDER BY q.received_at DESC LIMIT 15`, [c.user.id, origin, destination, a.mode, c.now, Number(a.months ?? 12)])).rows;
  const data = { origin, destination, mode: a.mode, found: rows.length, quotes: rows.map((r) => ({ reference: r.reference, partner: r.partner, received: r.received, unit: r.unit, unit_amount: r.unit_amount, currency: r.currency, valid_until: r.valid_until, routing: r.routing, status: r.status })) };
  return { data, present: rows.length > 0, records: one(rows.map((r) => rfqRec(c.user, r as never))), ids: rows.map((r) => rfqId(r as never)),
    lines: (d, l) => !d.found ? t(l, 'No earlier price for that route.', 'لا توجد أسعار سابقة لهذا المسار.') : !d.quotes ? t(l, 'Prices are shown in the app.', 'تظهر الأسعار داخل التطبيق.') : list(d.quotes.map((q: any) => `${q.received} · ${q.partner} · ${q.unit_amount} ${q.currency} ${q.unit.replace('_', ' ')} · ${q.reference}`)) };
});

const range = (a: Args, c: ToolContext) => ({ from: (a.from as string | undefined) ?? new Date(c.now.getTime() - 90 * 86400_000).toISOString().slice(0, 10), to: (a.to as string | undefined) ?? c.now.toISOString().slice(0, 10) });

const outcome_stats: Tool = (c, a) => c.run(async (tx) => {
  const vis = rfqVisibleSql(await viewerOf(tx, c.user), 1);
  const { from, to } = range(a, c);
  const group = a.group_by === 'mode' ? `(SELECT l.mode FROM rfq_lane l WHERE l.rfq_id = r.id ORDER BY l.seq LIMIT 1)` : a.group_by === 'month' ? `to_char(r.closed_at, 'YYYY-MM')` : `'all'`;
  const where = `${vis} AND r.status IN ('won', 'lost', 'expired', 'cancelled') AND r.closed_at >= $2::date AND r.closed_at < $3::date + 1`;
  const rows = (await tx.query(`SELECT ${group} AS grp, count(*) FILTER (WHERE r.status = 'won')::int AS won, count(*) FILTER (WHERE r.status = 'lost')::int AS lost, count(*) FILTER (WHERE r.status = 'expired')::int AS expired, count(*) FILTER (WHERE r.status = 'cancelled')::int AS cancelled FROM rfq r WHERE ${where} GROUP BY 1 ORDER BY 1`, [c.user.id, from, to])).rows;
  const reasons = (await tx.query(`SELECT o.reason_code, count(*)::int AS count FROM rfq r JOIN rfq_outcome o ON o.rfq_id = r.id AND o.tenant_id = r.tenant_id WHERE ${where} AND o.outcome = 'lost' AND o.reopened_at IS NULL GROUP BY 1 ORDER BY 2 DESC`, [c.user.id, from, to])).rows;
  const groups = rows.map((r) => ({ group: r.grp, won: r.won, lost: r.lost, expired: r.expired, cancelled: r.cancelled, win_rate_pct: r.won + r.lost + r.expired ? Math.round((100 * r.won) / (r.won + r.lost + r.expired)) : null }));
  const data = { from, to, groups, lost_reasons: reasons.map((x) => ({ reason: t(c.lang, LOST_REASONS.find((y) => y.code === x.reason_code)?.en ?? x.reason_code, LOST_REASONS.find((y) => y.code === x.reason_code)?.ar ?? x.reason_code), count: x.count })) };
  return { data, present: groups.length > 0, records: [{ type: 'screen', id: 'archive', label: t(c.lang, 'Archive', 'الأرشيف'), href: '/archive' }],
    lines: (d, l) => d.groups.length ? list(d.groups.map((g: any) => `${g.group === 'all' ? `${d.from} - ${d.to}` : g.group}: ${t(l, 'won', 'فوز')} ${g.won} · ${t(l, 'lost', 'خسارة')} ${g.lost} · ${t(l, 'expired', 'منتهي')} ${g.expired}${g.win_rate_pct === null ? '' : ` · ${g.win_rate_pct}%`}`)) : t(l, 'No RFQ was closed in that period.', 'لم يُغلق أي طلب في هذه الفترة.') };
});

const time_to_quote: Tool = (c, a) => c.run(async (tx) => {
  const vis = rfqVisibleSql(await viewerOf(tx, c.user), 1);
  const { from, to } = range(a, c);
  const cal = await companyCalendar(tx);
  const rows = (await tx.query(
    `SELECT r.created_at, (SELECT min(m.sent_at) FROM rfq_message m WHERE m.rfq_id = r.id AND m.kind = 'quotation' AND m.status = 'sent') AS quoted FROM rfq r
     WHERE ${vis} AND r.created_at >= $2::date AND r.created_at < $3::date + 1 AND ($4::text IS NULL OR EXISTS (SELECT 1 FROM rfq_lane l WHERE l.rfq_id = r.id AND l.mode = $4)) LIMIT 2000`, [c.user.id, from, to, a.mode ?? null])).rows.filter((r) => r.quoted);
  const pct = (v: number[], p: number) => { const s = [...v].sort((x, y) => x - y); if (!s.length) return null; const i = (s.length - 1) * p; return hours(s[Math.floor(i)]! + (s[Math.ceil(i)]! - s[Math.floor(i)]!) * (i - Math.floor(i))); };
  const cl = rows.map((r) => (new Date(r.quoted).getTime() - new Date(r.created_at).getTime()) / 3600_000), wk = rows.map((r) => workingMinutesBetween(new Date(r.created_at), new Date(r.quoted), cal) / 60);
  const data = { from, to, quoted: rows.length, median_hours: pct(cl, 0.5), p90_hours: pct(cl, 0.9), median_working_hours: pct(wk, 0.5), p90_working_hours: pct(wk, 0.9) };
  return { data, present: rows.length > 0, lines: (d, l) => d.quoted ? `${n(d.quoted, 'rfq', l)} · ${t(l, 'median', 'الوسيط')}: ${n(Math.round(d.median_working_hours), 'workhour', l)} (${n(Math.round(d.median_hours), 'hour', l)})` : t(l, 'No quotation was sent in that period.', 'لم يُرسل أي عرض سعر في هذه الفترة.') };
});

/**
 * A Manager on the staff line (round 5.0; the owner, 9 Dec 2026: "A Manager on WhatsApp with prices allowed sees the RFQ reference, markup, selling price and credit days. Nothing else."). Her money answer is
 * exactly those four (the same fields as the approval view, packages/intake/src/staffline/press.ts approvalView): no cost, no partner, no option price, no validity. In the app nothing changes.
 */
const managerOnWhatsApp = (c: ToolContext): boolean => c.channel === 'whatsapp' && c.user.role === 'manager';
const rfq_money: Tool = (c, a) => c.run(async (tx) => {
  const r = await loadVisibleRfq(tx, c.user, a.ref);
  const q = (await getQuotation(tx, r.id)).current;
  if (managerOnWhatsApp(c)) {
    const terms = q ? (await tx.query(`SELECT terms FROM customer_quote WHERE id = $1`, [q.id])).rows[0]?.terms : null;
    const days = terms && typeof terms === 'object' && typeof terms.days === 'number' ? terms.days as number : null;
    const data: Record<string, unknown> = { reference: r.reference, margin_pct: q?.marginPct ?? null, sell: q?.sell ?? null, currency: q?.currency ?? null, credit_days: days };
    return { data, ...about(c.user, r as never), lines: (d, l) => [
      String(d.reference),
      d.margin_pct != null ? `${t(l, 'Markup', 'هامش الربح')}: ${d.margin_pct}%` : null,
      d.sell != null && d.currency ? `${t(l, 'Selling price', 'سعر البيع')}: ${d.currency} ${Number(d.sell).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : null,   // the approval view's form (staffline/press.ts): "USD 936.00"
      d.credit_days != null ? `${t(l, 'Credit days', 'أيام الائتمان')}: ${d.credit_days}` : null,
    ].filter(Boolean).join('\n') + (d.margin_pct == null && d.sell == null ? ` ${t(l, 'has no quotation yet.', 'لا يوجد له عرض سعر بعد.')}` : '') };
  }
  let data: Record<string, unknown> = { reference: r.reference };
  if (q) data = { ...data, quotation_status: q.status, version: q.version, cost: q.cost, margin_pct: q.marginPct, sell: q.sell, currency: q.currency, valid_until: q.validUntil };
  else {
    const cmp = await getComparison(tx, r.id, { lang: c.lang });
    const chosen = cmp.options.find((o) => o.id === cmp.chosenOptionId);
    data = { ...data, quotation_status: null, chosen_partners: chosen?.partners ?? null, option_price: chosen?.price ?? null, currency: chosen?.currency ?? null, valid_until: chosen?.validUntil ?? null };
  }
  return { data, ...about(c.user, r as never), lines: (d, l) => d.sell !== undefined ? `${d.reference}: ${t(l, 'cost', 'التكلفة')} ${d.cost} ${d.currency} · ${t(l, 'markup', 'هامش الربح')} ${d.margin_pct}% · ${t(l, 'selling price', 'سعر البيع')} ${d.sell} ${d.currency} · ${t(l, 'valid until', 'صالح حتى')} ${d.valid_until}`
    : d.option_price != null ? `${d.reference}: ${t(l, 'chosen price', 'السعر المختار')} ${d.option_price} ${d.currency} (${d.chosen_partners.join(' + ')}). ${t(l, 'No quotation yet.', 'لا يوجد عرض سعر بعد.')}` : 'currency' in d ? `${d.reference}: ${t(l, 'no price is chosen yet.', 'لم يُختر سعر بعد.')}` : t(l, 'Prices are shown in the app.', 'تظهر الأسعار داخل التطبيق.') };
});

const read_partner_reply: Tool = (c, a) => c.run(async (tx) => {
  const r = await loadVisibleRfq(tx, c.user, a.ref);
  const partner = a.partner ? await partnerBy(tx, a.partner) : null;
  const replies = (await listReplies(tx, r.id)).filter((x) => !partner || x.partner_id === partner.id).slice(0, 3);
  const data = { reference: r.reference, replies: replies.map((x) => ({ partner: x.partner_name, received: iso(x.received_at), outcome: x.outcome, read_by: x.read_by, files: x.files.length, quotes: x.quotes.map((q) => ({ currency: q.currency, unit_amount: q.unit_amount, unit: q.unit })) })) };
  const untrusted: Untrusted[] = replies.flatMap((x) => [{ source: 'partner_reply', id: x.id, text: clipText(`Subject: ${x.subject ?? ''}\n${x.body}`, 2000) }, ...(x.files.length ? [{ source: 'partner_file_names', id: x.id, text: x.files.map((f) => f.filename).join(', ') }] : [])]);
  return {
    data, untrusted, tainted: replies.length > 0, present: replies.length > 0, records: [rfqRec(c.user, r as never)], ids: [rfqId(r as never), ...replies.map((x): KnownId => ({ type: 'partner', id: x.partner_id, name: x.partner_name }))],
    lines: (d, l) => d.replies.length ? `${list(d.replies.map((x: any) => `${x.partner} · ${x.received} · ${x.outcome}`))}\n${t(l, 'Open the RFQ to read the reply.', 'افتح الطلب لقراءة الرد.')}` : t(l, 'No partner reply is stored on this RFQ.', 'لا يوجد رد من شريك على هذا الطلب.'),
  };
});

const read_customer_mail: Tool = async (c, a) => {
  const found = await c.run(async (tx) => {
    const r = await loadVisibleRfq(tx, c.user, a.ref);
    // only a mail of the common mailbox or of the person's own mailbox; never another person's, never a partner's
    const row = (await tx.query(
      `SELECT l.mailbox_id, l.provider_ref FROM inbound_ledger l JOIN mailbox m ON m.id = l.mailbox_id AND m.tenant_id = l.tenant_id
       WHERE l.rfq_id = $1 AND l.provider_ref IS NOT NULL AND (m.kind = 'common' OR m.user_id = $2) AND coalesce(l.intent, '') NOT LIKE 'partner_reply%'
         AND EXISTS (SELECT 1 FROM rfq_mail_ref x WHERE x.rfq_id = l.rfq_id AND x.mailbox_id = l.mailbox_id AND x.provider_id = l.provider_ref AND x.role = 'customer')
       ORDER BY l.received_at DESC NULLS LAST LIMIT 1`, [r.id, c.user.id])).rows[0] as { mailbox_id: string; provider_ref: string } | undefined;
    return { r, row };
  });
  const item = found.row && c.fetchOriginal ? await c.fetchOriginal(found.row.mailbox_id, found.row.provider_ref).catch(() => null) : null;
  const r = found.r as { id: string; reference: string };
  return {
    data: { reference: r.reference, found: !!item, received: item ? iso(item.receivedAt) : null }, tainted: !!item, present: !!item, ...about(c.user, r),
    untrusted: item ? [{ source: 'customer_mail', id: r.reference, text: clipText(`Subject: ${item.subject}\n${item.text}`, 4000) }] : [],
    lines: (d, l) => d.found ? t(l, `The latest customer mail on ${d.reference} arrived ${d.received}. Open the RFQ or your mailbox to read it.`, `وصلت آخر رسالة من العميل على ${d.reference} في ${d.received}. افتح الطلب أو بريدك لقراءتها.`) : t(l, 'I cannot fetch a customer mail for this RFQ from your mailbox or the common one.', 'لا أستطيع جلب رسالة من العميل لهذا الطلب من بريدك أو البريد المشترك.'),
  };
};

const guide_help: Tool = async (c, a) => {
  const passages = searchGuides(`${a.search_terms_en} ${c.own}`);
  const viewer: Lang = c.user.language === 'ar' ? 'ar' : 'en';
  return {
    data: { passages: passages.map((p) => ({ screen: p.screen, heading: p.heading, text: p.text, route: p.route })) }, present: passages.length > 0,
    records: [...new Map(passages.filter((p) => !p.route.includes('<')).map((p) => [p.route, { type: 'screen' as const, id: p.route, label: resolveNames(p.screen, viewer), href: p.route }])).values()],
    // the names are the viewer's own: they are what is written on their screen
    lines: (d, l) => d.passages.length ? resolveNames(`${d.passages[0].screen}: ${d.passages[0].heading}\n${d.passages[0].text}`, viewer) : t(l, 'The guides do not cover this.', 'لا تغطي الأدلة هذا السؤال.'),
  };
};

const open_screen: Tool = (c, a) => c.run(async (tx) => {
  const screen = a.screen as keyof typeof SCREEN_PATH;
  // the catalogue's addresses are frozen; the place each one is today is the person's own (the board and the Possible RFQ list are in the inbox now: links.ts)
  let href = screenHref(c.user, SCREEN_PATH[screen]), label: string = screen.replace(/_/g, ' ');
  let r: { id: string; reference: string } | null = null;
  if (screen === 'rfq') {
    if (!a.ref) throw new ToolRefusal('Say which RFQ: give its reference.', 'حدد الطلب: اكتب مرجعه.');
    const found = await loadVisibleRfq(tx, c.user, a.ref);
    r = { id: found.id, reference: found.reference };
    href = rfqHref(c.user, r.id); label = r.reference;
  }
  return { data: { screen, label, href }, records: [r ? rfqRec(c.user, r) : { type: 'screen', id: screen, label, href }], ids: r ? [rfqId(r)] : [], lines: (d, l) => t(l, `Here is the link: ${d.label}.`, `إليك الرابط: ${d.label}.`) };
});

const prepare_customer_questions: Tool = (c, a) => c.run(async (tx) => {
  const r = await loadVisibleRfq(tx, c.user, a.ref);
  mustWork(c.user, r);
  const id = await upsertQuestionsDraft(tx, r.id, actor(c.user));
  if (!id) return { data: { reference: r.reference, nothing: true }, ...about(c.user, r as never), lines: (d, l) => t(l, `There is nothing to ask the customer on ${d.reference}.`, `لا يوجد ما يُسأل العميل عنه في ${d.reference}.`) };
  return drafted(tx, c.user, r as never, id);
});

const prepare_reminder: Tool = (c, a) => c.run(async (tx) => {
  const r = await loadVisibleRfq(tx, c.user, a.ref);
  mustWork(c.user, r);
  if (r.status !== 'open') throw new ToolRefusal(`${r.reference} is not open.`, `${r.reference} ليس مفتوحًا.`);
  const company = await companyInfo(tx);
  if (a.to === 'customer') {
    const open = (await tx.query(`SELECT id FROM rfq_message WHERE rfq_id = $1 AND kind = 'customer_reminder' AND status = 'draft' LIMIT 1`, [r.id])).rows[0];
    if (open) return drafted(tx, c.user, r as never, open.id);
    const q = (await tx.query(
      `SELECT q.language, to_char(q.valid_until, 'YYYY-MM-DD') AS valid_until, m.to_addrs, m.cc_addrs, m.recipient_basis, m.rfc_message_id, m.references_ids, m.mailbox_id,
              (SELECT name FROM customer x WHERE x.id = $2) AS customer_name, (SELECT name FROM customer_contact k WHERE k.id = $3) AS contact_name, (SELECT signature FROM app_user WHERE id = $4) AS signature,
              (SELECT string_agg(coalesce(o.name, l.origin_text, l.origin_locode, '?') || ' to ' || coalesce(d.name, l.dest_text, l.dest_locode, '?'), ', ' ORDER BY l.seq) FROM rfq_lane l LEFT JOIN ref_unlocode o ON o.code = l.origin_locode LEFT JOIN ref_unlocode d ON d.code = l.dest_locode WHERE l.rfq_id = $1) AS route
       FROM customer_quote q JOIN rfq_message m ON m.id = q.message_id AND m.tenant_id = q.tenant_id WHERE q.rfq_id = $1 AND q.status = 'sent' ORDER BY q.version DESC LIMIT 1`, [r.id, r.customer_id, r.contact_id, c.user.id])).rows[0];
    if (!q || !q.to_addrs?.length) throw new ToolRefusal('No quotation was sent on this RFQ, so there is nothing to remind the customer about.', 'لم يُرسل عرض سعر على هذا الطلب، فلا يوجد ما نذكّر العميل به.');
    const langs: TemplateLanguage[] = q.language === 'both' ? ['en', 'ar'] : [q.language === 'ar' ? 'ar' : 'en'];
    const vars = { customer_name: greetingName(q.contact_name, q.customer_name), reference: r.reference, route: q.route ?? '', valid_until: dayText(q.valid_until), signature: String(q.signature ?? '').trim(), company_name: company.name };
    const parts = [];
    for (const l of langs) parts.push(renderTemplate('customer_reminder', l, vars, await loadTemplate(tx, 'customer_reminder', l)));
    assertNoPlaceholder('a draft', parts.flatMap((p) => [p.subject, p.body]));   // name shield (decision 28): no placeholder in a draft
    const id = (await tx.query(
      `INSERT INTO rfq_message (tenant_id, rfq_id, kind, status, recipient_basis, to_addrs, cc_addrs, subject, body, language, in_reply_to, references_ids, mailbox_id, created_by)
       VALUES (app_current_tenant(), $1, 'customer_reminder', 'draft', $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id`,
      [r.id, q.recipient_basis, q.to_addrs, q.cc_addrs, parts[0]!.subject, parts.map((p) => p.body).join(`\n\n${BOTH_DIVIDER}\n\n`), q.language, q.rfc_message_id, [...(q.references_ids ?? []), ...(q.rfc_message_id ? [q.rfc_message_id] : [])], q.mailbox_id, actor(c.user)])).rows[0].id as string;
    await stampFooter(tx, id, 'rfq.customer_reminder', c.user.id);   // the person's own footer, beside the words
    await addTimeline(tx, { rfqId: r.id, actor: actor(c.user), kind: 'draft.created', data: { kind: 'customer_reminder' } });
    return drafted(tx, c.user, r as never, id);
  }
  const partner = a.partner ? await partnerBy(tx, a.partner) : null;
  const holding = (await partnersStillHolding(tx, r.id)).filter((h) => !partner || h.partner_id === partner.id);
  if (holding.length !== 1) throw new ToolRefusal(holding.length ? `Say which partner: ${holding.map((h) => h.name).join(', ')}.` : 'No partner is holding an unanswered request there.', holding.length ? `حدد الشريك: ${holding.map((h) => h.name).join('، ')}.` : 'لا يوجد شريك لديه طلب لم يرد عليه.');
  const who = holding[0]!.partner_id;
  const open = (await tx.query(`SELECT id FROM rfq_message WHERE rfq_id = $1 AND partner_id = $2 AND kind = 'partner_reminder' AND status = 'draft' LIMIT 1`, [r.id, who])).rows[0];
  if (open) return drafted(tx, c.user, r as never, open.id);
  const m = (await tx.query(`SELECT m.lane_id, m.lane_ids, m.subject, m.language, coalesce(m.sent_at, m.updated_at) AS sent_at, m.reminders_sent, m.mailbox_id, p.name, p.emails FROM rfq_message m JOIN freight_partner p ON p.id = m.partner_id AND p.tenant_id = m.tenant_id WHERE m.rfq_id = $1 AND m.partner_id = $2 AND m.kind = 'partner_request' AND m.status = 'sent' ORDER BY m.sent_at DESC LIMIT 1`, [r.id, who])).rows[0];
  const ctx = await loadRfqContext(tx, r.id, m.lane_id);
  const laneIds = (m.lane_ids as string[] | null) ?? [];
  const lanes = laneIds.length > 1 ? await lanesFor(tx, r.id, laneIds) : undefined;
  const language = m.language === 'ar' ? 'ar' : 'en';
  const msg = partnerReminderMessage({ reference: ctx.reference, lane: toRequestInput(ctx.facts).lane, lanes, partner: { name: m.name }, company: company.name, requestedOn: new Date(m.sent_at), step: Number(m.reminders_sent) + 1, language, requestSubject: m.subject || null });
  assertNoPlaceholder('a draft', [msg.subject, msg.body]);   // name shield (decision 28)
  const id = (await tx.query(
    `INSERT INTO rfq_message (tenant_id, rfq_id, kind, recipient_basis, to_addrs, subject, body, language, mailbox_id, partner_id, lane_id, created_by)
     VALUES (app_current_tenant(), $1, 'partner_reminder', 'partner', $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`, [r.id, m.emails, msg.subject, msg.body, language, m.mailbox_id, who, m.lane_id, actor(c.user)])).rows[0].id as string;
  await stampFooter(tx, id, 'rfq.partner_reminder', c.user.id);   // the person's own footer, beside the words
  await addTimeline(tx, { rfqId: r.id, actor: actor(c.user), kind: 'draft.created', data: { kind: 'partner_reminder', partner_id: who } });
  return drafted(tx, c.user, r as never, id);
});

const lanesFor = async (tx: Tx, rfq: string, ids: string[]): Promise<RequestLane[]> =>
  (await loadRfqLanes(tx, rfq)).filter((l) => ids.includes(l.id)).map((l) => ({ mode: l.mode, origin: { name: l.originName, locode: l.originLocode ?? '' }, destination: { name: l.destName, locode: l.destLocode ?? '' }, equipment: l.equipment }));

const prepare_partner_followup: Tool = (c, a) => c.run(async (tx) => {
  const r = await loadVisibleRfq(tx, c.user, a.ref);
  mustWork(c.user, r);
  const partner = a.partner ? await partnerBy(tx, a.partner) : null;
  const replies = (await tx.query(`SELECT x.id, x.partner_id, p.name, x.request_id FROM partner_reply x JOIN freight_partner p ON p.id = x.partner_id AND p.tenant_id = x.tenant_id WHERE x.rfq_id = $1 AND ($2::uuid IS NULL OR x.partner_id = $2) ORDER BY x.received_at DESC`, [r.id, partner?.id ?? null])).rows;
  const names = [...new Set(replies.map((x) => x.name as string))];
  if (names.length !== 1) throw new ToolRefusal(names.length ? `Say which partner: ${names.join(', ')}.` : 'No reply from that partner is stored on this RFQ.', names.length ? `حدد الشريك: ${names.join('، ')}.` : 'لا يوجد رد من هذا الشريك على هذا الطلب.');
  const rep = replies[0]!;
  // the note exactly as the person typed it: cut from their own message, never the planner's copy of it (which may differ in case or punctuation)
  const note = typeof a.note === 'string' ? (typedSpan(a.note, c.own) ?? undefined) : undefined;
  // the service makes (or refreshes) the one open follow-up to this partner, to the partner's stored addresses only
  const made = await draftFollowup(tx, actor(c.user), rep.id, note ?? (a.asks?.length ? 'follow-up' : undefined));
  const p = (await tx.query(`SELECT name, language FROM freight_partner WHERE id = $1`, [rep.partner_id])).rows[0];
  const req = rep.request_id ? (await tx.query(`SELECT subject, lane_id, lane_ids FROM rfq_message WHERE id = $1`, [rep.request_id])).rows[0] : undefined;
  const ctx = await loadRfqContext(tx, r.id, req?.lane_id ?? null);
  const language = p.language === 'ar' ? 'ar' : 'en';
  const asks = (a.asks?.length ? a.asks : made.asks) as typeof made.asks;
  const msg = partnerFollowupMessage({ reference: ctx.reference, lane: toRequestInput(ctx.facts).lane, lanes: req?.lane_ids?.length > 1 ? await lanesFor(tx, r.id, req.lane_ids) : undefined, partner: { name: p.name }, company: (await companyInfo(tx)).name, language, asks, requestSubject: req?.subject ?? null });
  const base = asks.length ? msg.body : msg.body.replace(/\n[^\n]*(confirm:|بما يلي:)\n\n/, '\n');
  // the person's own words go in; editRequestDraft runs the check that keeps the customer away from the partner, and refuses the whole turn if it fails
  await editRequestDraft(tx, actor(c.user), made.messageId, { body: note ? insertNote(base, note) : base });
  return drafted(tx, c.user, r as never, made.messageId, note ? { messageId: made.messageId, rfqId: r.id, reference: r.reference, note, lang: language } : undefined);
});

const prepare_cover_note: Tool = (c, a) => c.run(async (tx) => {
  const r = await loadVisibleRfq(tx, c.user, a.ref);
  mustWork(c.user, r);
  const m = (await tx.query(`SELECT message_id FROM customer_quote WHERE rfq_id = $1 AND status = 'draft' ORDER BY version DESC LIMIT 1`, [r.id])).rows[0];
  // a quotation needs a markup a person confirmed in the RFQ's pane: Aqeel never makes one
  if (!m?.message_id) return { data: { reference: r.reference, no_quotation: true }, ...about(c.user, r as never), lines: (d, l) => t(l, `There is no quotation draft on ${d.reference} yet. Choose a price and confirm the markup in the RFQ pane in the inbox (Compare prices, then Set the price); the cover message is written with it.`, `لا توجد مسودة عرض سعر على ${d.reference} بعد. اختر السعر وأكّد هامش الربح في لوحة الطلب في صندوق الوارد («قارنوا الأسعار» ثم «حدّدوا السعر»)، وتُكتب رسالة التغطية معها.`) };
  return drafted(tx, c.user, r as never, m.message_id);
});

const prepare_rfq_from_text: Tool = async (c) => {
  if (!c.pasted) throw new ToolRefusal('Paste the request text in the same message.', 'الصق نص الطلب في الرسالة نفسها.');
  if (!can(c.user, 'rfq.work')) throw new ToolRefusal('You cannot create an RFQ.', 'لا يمكنك إنشاء طلب تسعير.');
  return c.run(async (tx) => {
    const ctx = await readerContext(tx);
    const pr = await runWithUsage({ tenantId: c.tenantId, userId: c.user.id }, () => readPlainRequest({ from: null, fromName: null, subject: '', body: c.pasted!.slice(0, 20000) }, { reader: c.reader, resolver: ctx.resolver, companyCountry: ctx.companyCountry, volumetricDivisor: ctx.volumetricDivisor, today: c.now, isInsideAddress: ctx.isInside }));
    const view = pasteView(pr);
    const place = (p: any) => ({ locode: p?.status === 'known' ? (p.code as string) : null, text: (p?.text ?? p?.name ?? null) as string | null });
    const o = place(view.lane.origin), d = place(view.lane.dest);
    const clean = (x: Record<string, unknown>) => Object.fromEntries(Object.entries(x).filter(([, v]) => v !== null && v !== undefined && v !== ''));
    const body = view.lane.mode ? {
      source: 'paste', lane: { mode: view.lane.mode, originText: o.text, originLocode: o.locode, destText: d.text, destLocode: d.locode, equipment: view.lane.equipment },
      cargo: clean(view.cargo as Record<string, unknown>), ...(view.customerName || view.contactEmail ? { customer: clean({ name: view.customerName, email: view.contactEmail, contactName: view.contactName }) } : {}),
      ...(view.mentionedEmails.length ? { mentionedEmails: view.mentionedEmails } : {}),
    } : null;
    let made: CardView | null = null;
    if (body) {
      made = await buildCard(tx, c.user, { action: 'create_rfq' }, { conversationId: c.conversationId, now: c.now, lang: c.lang });
      // the pasted words are never kept: the body goes to the browser with this answer only
      made = { ...made, route: { method: 'POST', path: CARD_ROUTES.create_rfq.path, body, headers: { [CARD_HEADER]: made.id } } };
    }
    return {
      data: { read: true, mode: view.lane.mode }, read: { read: view, card: made }, cards: made ? [made] : [], records: [{ type: 'screen', id: 'new_rfq', label: t(c.lang, 'New RFQ', 'طلب تسعير جديد'), href: '/rfqs/new' }],
      lines: (_x, l) => body ? t(l, 'I read the pasted text. Check the fields, then press Create RFQ. Nothing is created until you do.', 'قرأتُ النص الملصق. راجع الحقول ثم اضغط «إنشاء الطلب». لا يُنشأ شيء قبل ذلك.') : t(l, 'I could not tell the mode of transport from the text. Open New RFQ and paste it there.', 'لم أتمكن من تحديد وسيلة النقل من النص. افتح «طلب تسعير جديد» والصقه هناك.'),
    };
  });
};

const propose_send: Tool = (c, a) => c.run(async (tx) => {
  let messageId = a.message_id as string | undefined;
  let r: Record<string, any>;
  if (messageId) {
    const m = (await tx.query(`SELECT rfq_id FROM rfq_message WHERE id = $1`, [messageId])).rows[0];
    if (!m) throw new ToolRefusal('That draft could not be found.', 'لم أجد هذه المسودة.');
    r = await loadVisibleRfq(tx, c.user, m.rfq_id).catch(() => { throw new ToolRefusal('That draft could not be found.', 'لم أجد هذه المسودة.'); });
  } else {
    if (!a.ref) throw new ToolRefusal('Say which draft: give the RFQ reference.', 'حدد المسودة: اكتب مرجع الطلب.');
    r = await loadVisibleRfq(tx, c.user, a.ref);
    const drafts = (await tx.query(`SELECT m.id, m.kind, p.name FROM rfq_message m LEFT JOIN freight_partner p ON p.id = m.partner_id AND p.tenant_id = m.tenant_id WHERE m.rfq_id = $1 AND m.status = 'draft' ORDER BY m.created_at DESC`, [r.id])).rows;
    if (!drafts.length) throw new ToolRefusal(`There is no draft on ${r.reference}.`, `لا توجد مسودة على ${r.reference}.`);
    if (drafts.length > 1) return {
      data: { reference: r.reference, drafts: drafts.map((d) => ({ kind: d.kind, partner: d.name })) }, records: [rfqRec(c.user, r as never)], ids: [rfqId(r as never), ...drafts.map((d): KnownId => ({ type: 'draft', id: d.id, ref: r.reference, note: `${d.kind}${d.name ? ` ${d.name}` : ''}` }))],
      lines: (d, l) => `${t(l, 'There is more than one draft. Say which one', 'يوجد أكثر من مسودة. حدد أيّها')}:\n${list(d.drafts.map((x: any) => `${x.kind.replace(/_/g, ' ')}${x.partner ? ` · ${x.partner}` : ''}`))}`,
    };
    messageId = drafts[0]!.id;
  }
  return card(c, tx, r as never, { action: 'send', rfqId: r.id, messageId });
});

const propose_claim: Tool = (c, a) => c.run(async (tx) => { const r = await loadVisibleRfq(tx, c.user, a.ref); return card(c, tx, r as never, { action: 'claim', rfqId: r.id }); });

const propose_pass_on: Tool = (c, a) => c.run(async (tx) => {
  const r = await loadVisibleRfq(tx, c.user, a.ref);
  const want = squash(a.to_user);
  const users = (await tx.query(`SELECT id, display_name, handle FROM app_user WHERE status = 'active' AND (role = 'coordinator' OR (role = 'owner' AND also_coordinator))`)).rows;
  let hit = users.filter((u) => squash(u.display_name) === want || (u.handle && squash(u.handle) === want));
  if (!hit.length) hit = users.filter((u) => String(u.display_name).split(/\s+/).some((w: string) => squash(w) === want));
  if (hit.length !== 1) throw new ToolRefusal(hit.length ? `More than one person is called “${a.to_user}”: give the full name.` : `There is no active person called “${a.to_user}”.`, hit.length ? `أكثر من شخص باسم «${a.to_user}»: اكتب الاسم كاملًا.` : `لا يوجد شخص نشط باسم «${a.to_user}».`);
  return card(c, tx, r as never, { action: 'pass_on', rfqId: r.id, params: { toUserId: hit[0]!.id } });
});

const propose_extend_deadline: Tool = (c, a) => c.run(async (tx) => { const r = await loadVisibleRfq(tx, c.user, a.ref); return card(c, tx, r as never, { action: 'extend', rfqId: r.id, params: { hours: a.hours } }); });

const propose_outcome: Tool = (c, a) => c.run(async (tx) => {
  const r = await loadVisibleRfq(tx, c.user, a.ref);
  if (a.outcome === 'lost' && !a.reason) throw new ToolRefusal(`A lost RFQ needs a reason. Say one of: ${LOST_REASONS.map((x) => x.en).join('; ')}.`, `الطلب الخاسر يحتاج إلى سبب. اختر: ${LOST_REASONS.map((x) => x.ar).join('؛ ')}.`);
  return card(c, tx, r as never, { action: 'outcome', rfqId: r.id, params: { outcome: a.outcome, reason_code: a.outcome === 'lost' ? a.reason : null } });
});

const list_my_choices: Tool = (c) => c.run(async (tx) => {
  const rows: Array<{ choice: string; question: string; answer: string; options: string[] }> = [];
  for (const d of ASKABLE.filter((x) => choiceIsFor(x, c.user))) {   // round 5.0: only the person's own kind of choices (a Manager's are the two approval updates)
    const v = await savedChoice(tx, c.user.id, d.key);
    if (!v) continue;
    rows.push({ choice: d.key, question: c.lang === 'ar' ? d.question.ar : d.question.en, answer: (c.lang === 'ar' ? d.options.find((o) => o.value === v)?.label.ar : d.options.find((o) => o.value === v)?.label.en) ?? v, options: d.options.map((o) => o.value) });
  }
  return { data: { choices: rows, none: rows.length === 0 }, lines: (_x, l) => (rows.length ? rows.map((r) => `${r.question} ${r.answer}`).join('\n') : t(l, 'You have not answered any of the questions MARSA asks once.', 'لم تجيبوا عن أي من الأسئلة التي يطرحها MARSA مرة واحدة.')) };
});

const propose_choice_change: Tool = (c, a) => c.run(async (tx) => card(c, tx, null, { action: 'change_choice', params: { key: a.choice, value: a.value } }));

export const EXECUTORS: Record<ToolName, Tool> = {
  find_rfqs, rfq_status, what_needs_me, partners_not_replied, explain_why, partner_response_times, past_partner_quotes, outcome_stats, time_to_quote, rfq_money, read_partner_reply, read_customer_mail, guide_help, open_screen,
  prepare_customer_questions, prepare_reminder, prepare_partner_followup, prepare_cover_note, prepare_rfq_from_text, propose_send, propose_claim, propose_pass_on, propose_extend_deadline, propose_outcome, list_my_choices, propose_choice_change,
};
export { draftOut };
