// Confirm cards (AQEEL.md F). Aqeel never does an act: it builds a card, and the person's own click calls the normal route with the person's own session.
// This file writes only aqeel_card rows and audit entries. It imports no act and nothing that can send; the draft is read through the read-only draft view.
import type { Tx } from '@spot/db';
import { can } from '@spot/access';
import { createHash } from 'node:crypto';
import { addWorkingHours, askable, audit, choiceIsFor, choiceOf, savedChoice, validChoice } from '@spot/kernel';
import { companyCalendar, companyInfo } from '@spot/sourcing/service';
import { draftView } from '@spot/quoting/draft-view';
import { draftHref } from './links.ts';
import { LOST_REASONS } from '@spot/outcome';
import { t, type Lang } from '../text.ts';
import { loadVisibleRfq, mayEdit, ToolRefusal, type AqeelUser } from './context.ts';

export type CardAction = 'send' | 'claim' | 'pass_on' | 'extend' | 'outcome' | 'create_rfq' | 'change_choice';
export const CARD_MINUTES = 30;
export const CARD_HEADER = 'x-aqeel-card';
/** The only routes a card may name: exactly the ones the normal pages call. */
export const CARD_ROUTES: Readonly<Record<CardAction, { method: 'POST'; path: string; body: string[] }>> = {
  send: { method: 'POST', path: '/rfqs/:id/messages/:mid/send', body: ['content_hash'] },
  claim: { method: 'POST', path: '/rfqs/:id/claim', body: [] },
  pass_on: { method: 'POST', path: '/rfqs/:id/pass-on', body: ['toUserId'] },
  extend: { method: 'POST', path: '/rfqs/:id/sourcing/extend', body: ['hours'] },
  outcome: { method: 'POST', path: '/rfqs/:id/outcome', body: ['outcome', 'reason_code'] },
  create_rfq: { method: 'POST', path: '/rfqs', body: ['source', 'lane', 'cargo', 'customer'] },
  change_choice: { method: 'POST', path: '/me/choices/change', body: ['key', 'value'] },
};

export interface CardSpec { action: CardAction; rfqId?: string | null; messageId?: string | null; params?: Record<string, unknown> }
export interface CardView {
  id: string; action: CardAction; state: string; title: string; createdAt: string; expiresAt: string;
  rfq: { id: string; reference: string; customer: string | null } | null;
  /** Present only while the button may be pressed: call it with the person's session, the CSRF token and the header. */
  route: { method: 'POST'; path: string; body: Record<string, unknown>; headers: Record<string, string> } | null;
  facts: Array<{ label: string; value: string }>;
  send?: { to: string[]; cc: string[]; subject: string; body: string; attachments: string[]; mailbox: string | null; contentHash: string; editHref: string; messageId: string };
  disabledReason: string | null; resultStatus: number | null; resultCode: string | null; supersededBy: string | null;
}

const sha = (v: unknown) => createHash('sha256').update(JSON.stringify(v)).digest('hex');
interface Facts { rfq: Record<string, any> | null; digest: string | null; hash: string | null; blocked: string | null; facts: Array<{ label: string; value: string }>; send?: CardView['send']; body: Record<string, unknown>; path: string }

/** Everything the person will see, read now, and why the button may not be pressed (null when it may). */
async function read(tx: Tx, user: AqeelUser, c: CardSpec, now: Date, lang: Lang): Promise<Facts> {
  const route = CARD_ROUTES[c.action];
  if (c.action === 'change_choice') {
    // an ask-once answer of THIS person: no RFQ. The card shows the question, what it is now and what it would become; the digest is the answer as it is now (it changes: the card is made again).
    const p = c.params ?? {};
    const def = choiceOf(String(p.key ?? ''));
    const to = def?.options.find((o) => o.value === p.value);
    const f: Facts = { rfq: null, digest: null, hash: null, blocked: null, facts: [], body: { key: p.key, value: p.value }, path: route.path };
    if (def && !askable(def)) { f.blocked = t(lang, 'That question is not asked yet, so there is nothing to change.', 'هذا السؤال لا يُطرح بعد، فلا شيء لتغييره.'); return f; }
    if (!def || !to || !validChoice(def.key, String(p.value))) { f.blocked = t(lang, 'That is not one of the choices.', 'هذا ليس من الخيارات.'); return f; }
    // round 5.0: a choice that is not this person's kind (a coordinator's question for a Manager, or the other way round) is never changed for them
    if (!choiceIsFor(def, user)) { f.blocked = t(lang, 'That question is not one of yours.', 'هذا السؤال ليس من أسئلتكم.'); return f; }
    const now_ = await savedChoice(tx, user.id, def.key);
    const cur = def.options.find((o) => o.value === now_);
    f.digest = sha([now_]);
    f.facts.push({ label: t(lang, 'Question', 'السؤال'), value: lang === 'ar' ? def.question.ar : def.question.en });
    f.facts.push({ label: t(lang, 'Now', 'الآن'), value: cur ? (lang === 'ar' ? cur.label.ar : cur.label.en) : t(lang, 'Not answered yet', 'لم تُجب بعد') });
    f.facts.push({ label: t(lang, 'Change to', 'التغيير إلى'), value: lang === 'ar' ? to.label.ar : to.label.en });
    f.facts.push({ label: t(lang, 'What it does', 'ما يفعله'), value: lang === 'ar' ? to.line.ar : to.line.en });
    if (now_ === to.value) f.blocked = t(lang, 'That is already your answer.', 'هذه هي إجابتكم بالفعل.');
    return f;
  }
  if (c.action === 'create_rfq') return { rfq: null, digest: null, hash: null, blocked: can(user, 'rfq.work') ? null : t(lang, 'You cannot create an RFQ.', 'لا يمكنك إنشاء طلب تسعير.'), facts: [], body: {}, path: route.path };
  const r = await loadVisibleRfq(tx, user, c.rfqId!);
  const base: Facts = { rfq: r, digest: null, hash: null, blocked: null, facts: [], body: {}, path: route.path.replace(':id', r.id).replace(':mid', c.messageId ?? '') };
  const no = (en: string, ar: string) => { base.blocked ??= t(lang, en, ar); };
  const fact = (en: string, ar: string, value: string) => base.facts.push({ label: t(lang, en, ar), value });
  const p = c.params ?? {};
  const open = r.status === 'open' || r.status === 'paused';
  const name = async (id: unknown) => (id ? ((await tx.query(`SELECT display_name, status FROM app_user WHERE id = $1`, [id])).rows[0] as { display_name: string; status: string } | undefined) : undefined);
  if (!can(user, 'rfq.work') || (c.action !== 'claim' && !mayEdit(user, r))) no('This RFQ is not yours to change.', 'هذا الطلب ليس من صلاحيتك تعديله.');
  if (c.action === 'claim') {
    base.digest = sha([r.assignee_id, r.status]);
    if (r.assignee_id || !open) no('This RFQ is no longer unassigned.', 'لم يعد هذا الطلب غير مستلم.');
  } else if (c.action === 'pass_on') {
    const to = await name(p.toUserId);
    base.digest = sha([r.assignee_id, to?.status ?? null]);
    base.body = { toUserId: p.toUserId };
    fact('Pass to', 'يُمرَّر إلى', to?.display_name ?? '?');
    if (r.assignee_id !== user.id) no('You can pass on only an RFQ that is yours.', 'يمكنك تمرير الطلب الذي بعهدتك فقط.');
    if (!to || to.status !== 'active') no('That person is not active.', 'هذا الشخص غير نشط.');
    if (r.assignee_id === p.toUserId) no('That person already has this RFQ.', 'هذا الطلب بعهدة هذا الشخص بالفعل.');
  } else if (c.action === 'extend') {
    base.digest = sha([r.rfq_deadline, r.stage, r.status]);
    base.body = { hours: p.hours };
    const from = r.rfq_deadline && new Date(r.rfq_deadline) > now ? new Date(r.rfq_deadline) : now;
    const next = addWorkingHours(from, Number(p.hours), await companyCalendar(tx));
    const zone = (await companyInfo(tx)).zone.zone;
    const day = (d: Date) => new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: zone }).format(d);
    fact('Current deadline', 'الموعد الحالي', r.rfq_deadline ? day(new Date(r.rfq_deadline)) : '-');
    fact('New deadline', 'الموعد الجديد', day(next));
    fact('Working hours added', 'ساعات العمل المضافة', String(p.hours));
    if (r.status !== 'open' || !['sourcing', 'compare'].includes(r.stage)) no('Only an open RFQ that is asking partners can wait longer.', 'يمكن تمديد المهلة فقط لطلب مفتوح ينتظر أسعار الشركاء.');
  } else if (c.action === 'outcome') {
    base.digest = sha([r.stage, r.status]);
    const reason = LOST_REASONS.find((x) => x.code === p.reason_code);
    base.body = { outcome: p.outcome, ...(reason ? { reason_code: reason.code } : {}) };
    fact('Outcome', 'النتيجة', p.outcome === 'won' ? t(lang, 'Won', 'تم الفوز') : t(lang, 'Lost', 'خسارة'));
    if (reason) fact('Reason', 'السبب', t(lang, reason.en, reason.ar));
    if (!open) no('This RFQ is already closed.', 'هذا الطلب مغلق بالفعل.');
  } else {
    const v = await draftView(tx, r.id, c.messageId!, now);
    if (!v) throw new ToolRefusal('That draft could not be found.', 'لم أجد هذه المسودة.');
    base.digest = sha([v.status]);
    base.hash = v.hash;
    base.body = { content_hash: v.hash };
    const mailbox = (await tx.query(`SELECT address FROM mailbox WHERE user_id = $1 AND kind = 'personal' AND status = 'connected' AND send_allowed ORDER BY connected_at LIMIT 1`, [user.id])).rows[0]?.address ?? null;
    base.send = { to: v.to, cc: v.cc, subject: v.subject, body: v.body, attachments: v.attachment ? [v.attachment.filename] : [], mailbox, contentHash: v.hash, editHref: draftHref(user, r.id, v.kind), messageId: v.id };
    if (!can(user, 'rfq.send')) no('You cannot send mail.', 'لا يمكنك إرسال البريد.');
    if (v.status !== 'draft') no('This message is no longer a draft.', 'لم تعد هذه الرسالة مسودة.');
    if (!v.to.length) no('The draft has no recipient yet. Open it and add one.', 'لا يوجد مستلم للمسودة بعد. افتحها وأضف مستلمًا.');
  }
  return base;
}

const TITLES: Record<CardAction, [string, string]> = {
  send: ['Send this email', 'إرسال هذه الرسالة'], claim: ['Claim this RFQ', 'استلام هذا الطلب'], pass_on: ['Pass this RFQ on', 'تمرير هذا الطلب'],
  extend: ['Give partners more time', 'منح الشركاء مهلة إضافية'], outcome: ['Record the outcome', 'تسجيل النتيجة'], create_rfq: ['Create this RFQ', 'إنشاء طلب التسعير هذا'], change_choice: ['Change this answer', 'تغيير هذه الإجابة'],
};

async function toView(tx: Tx, user: AqeelUser, row: Record<string, any>, f: Facts, lang: Lang): Promise<CardView> {
  const action = row.action as CardAction;
  const customer = f.rfq?.customer_id ? ((await tx.query(`SELECT name FROM customer WHERE id = $1`, [f.rfq.customer_id])).rows[0]?.name ?? null) : null;
  // a create_rfq body is never stored (it holds what was read from pasted text): its route goes out once, with the answer that built the card
  const live = row.state === 'pending' && !f.blocked && action !== 'create_rfq';
  return {
    id: row.id, action, state: row.state, title: t(lang, ...TITLES[action]), createdAt: new Date(row.created_at).toISOString(), expiresAt: new Date(row.expires_at).toISOString(),
    rfq: f.rfq ? { id: f.rfq.id, reference: f.rfq.reference, customer } : null,
    route: live ? { method: 'POST', path: f.path, body: f.body, headers: { [CARD_HEADER]: row.id } } : null,
    facts: f.facts, ...(f.send ? { send: f.send } : {}),
    disabledReason: row.state === 'pending' ? f.blocked : null, resultStatus: row.result_status, resultCode: row.result_code, supersededBy: row.superseded_by,
  };
}

const specOf = (row: Record<string, any>): CardSpec => ({ action: row.action, rfqId: row.rfq_id, messageId: row.message_id, params: row.params });
const event = (tx: Tx, actor: string, action: string, id: string, data: Record<string, unknown>) => audit(tx, { actor, action, entity: 'aqeel_card', entityId: id, data });

/** The ONE thing an act tool may do. A card that may not be pressed is not made: the reason is the answer. */
export async function buildCard(tx: Tx, user: AqeelUser, spec: CardSpec, o: { conversationId: string | null; now: Date; lang: Lang }): Promise<CardView> {
  const f = await read(tx, user, spec, o.now, o.lang);
  if (f.blocked) throw new ToolRefusal(f.blocked, f.blocked);
  const row = (await tx.query(
    `INSERT INTO aqeel_card (tenant_id, user_id, conversation_id, action, rfq_id, message_id, params, content_hash, state_digest, created_at, expires_at)
     VALUES (app_current_tenant(), $1, $2, $3, $4, $5, $6, $7, $8, $9, $9::timestamptz + make_interval(mins => $10)) RETURNING *`,
    [user.id, o.conversationId, spec.action, f.rfq?.id ?? null, spec.messageId ?? null, JSON.stringify(spec.params ?? {}), f.hash, f.digest, o.now, CARD_MINUTES])).rows[0];
  await event(tx, 'system:aqeel', 'aqeel.card_created', row.id, { card: row.id, action: spec.action, target: spec.messageId ?? f.rfq?.id ?? null, on_behalf_of: `user:${user.id}` });
  return toView(tx, user, row, f, o.lang);
}

const own = async (tx: Tx, user: AqeelUser, id: string, lock = true) =>
  (await tx.query(`SELECT * FROM aqeel_card WHERE id = $1 AND user_id = $2${lock ? ' FOR UPDATE' : ''}`, [id, user.id])).rows[0] as Record<string, any> | undefined;

const mark = async (tx: Tx, row: Record<string, any>, state: string, extra: { by?: string } = {}) => {
  await tx.query(`UPDATE aqeel_card SET state = $2, superseded_by = coalesce($3, superseded_by) WHERE id = $1`, [row.id, state, extra.by ?? null]);
  row.state = state;
  if (extra.by) row.superseded_by = extra.by;
};

/**
 * A card as it is shown now: re-read from the records. Expired stays expired. A changed draft or changed facts supersede it and a NEW card is returned.
 * Another person's card is "not found" (null).
 */
export async function showCard(tx: Tx, user: AqeelUser, id: string, o: { now: Date; lang: Lang }): Promise<{ card: CardView; replaced: string | null } | null> {
  const row = await own(tx, user, id);
  if (!row) return null;
  const blank = (): Facts => ({ rfq: null, digest: null, hash: null, blocked: null, facts: [], body: {}, path: '' });
  let f: Facts;
  try { f = await read(tx, user, specOf(row), o.now, o.lang); } catch (e) {
    if (!(e instanceof ToolRefusal)) throw e;
    // the person can no longer open the record (passed on, closed): only a card still WAITING reads as expired; a finished one keeps what happened to it
    return { card: await toView(tx, user, { ...row, state: row.state === 'pending' ? 'expired' : row.state }, blank(), o.lang), replaced: null };
  }
  if (row.state === 'pending') {
    if (new Date(row.expires_at) <= o.now) { await mark(tx, row, 'expired'); await event(tx, 'system:aqeel', 'aqeel.card_expired', row.id, {}); }
    else if (row.action !== 'create_rfq' && !f.blocked && ((row.content_hash?.trim() ?? null) !== f.hash || (row.state_digest?.trim() ?? null) !== f.digest)) {
      const next = await buildCard(tx, user, specOf(row), { conversationId: row.conversation_id, ...o });
      await mark(tx, row, 'superseded', { by: next.id });
      await event(tx, 'system:aqeel', 'aqeel.card_superseded', row.id, { by: next.id });
      return { card: next, replaced: row.id };
    } else {
      row.expires_at = (await tx.query(`UPDATE aqeel_card SET expires_at = $2::timestamptz + make_interval(mins => $3) WHERE id = $1 RETURNING expires_at`, [row.id, o.now, CARD_MINUTES])).rows[0].expires_at;
    }
  }
  return { card: await toView(tx, user, row, f, o.lang), replaced: null };
}

/** "Show again" on an expired, refused or superseded card: a fresh card from the records as they are. */
export async function showAgain(tx: Tx, user: AqeelUser, id: string, o: { now: Date; lang: Lang }): Promise<{ card: CardView; replaced: string } | null> {
  const row = await own(tx, user, id);
  if (!row || row.action === 'create_rfq' || row.state === 'confirmed' || row.state === 'used') return null;
  const next = await buildCard(tx, user, specOf(row), { conversationId: row.conversation_id, ...o });
  await mark(tx, row, 'superseded', { by: next.id });
  return { card: next, replaced: row.id };
}

export async function dismissCard(tx: Tx, user: AqeelUser, id: string): Promise<boolean> {
  const row = await own(tx, user, id);
  if (!row) return false;
  if (row.state === 'pending') { await mark(tx, row, 'dismissed'); await event(tx, `user:${user.id}`, 'aqeel.card_dismissed', row.id, {}); }
  return true;
}

export type Claim = { kind: 'none' } | { kind: 'claimed'; id: string } | { kind: 'refused'; code: string; message: string };
/**
 * The check at confirm time, BEFORE the normal route runs. 'none' = the header names no card of this person for this route and target: the request is an ordinary one, with no label.
 * Otherwise the card must still be pending, in time, about the same facts and the same body; it is then used up (one use).
 */
export async function claimCard(tx: Tx, user: AqeelUser, id: string, r: { action: CardAction; rfqId?: string; messageId?: string; body: Record<string, unknown> }, o: { now: Date; lang: Lang }): Promise<Claim> {
  const row = await own(tx, user, id);
  if (!row || row.action !== r.action || (row.rfq_id && row.rfq_id !== r.rfqId) || (r.messageId && row.message_id !== r.messageId)) return { kind: 'none' };
  const refused = (code: string, en: string, ar: string): Claim => ({ kind: 'refused', code, message: t(o.lang, en, ar) });
  if (row.state !== 'pending') return refused('card_used', 'This card can no longer be used.', 'لم يعد بالإمكان استخدام هذه البطاقة.');
  if (new Date(row.expires_at) <= o.now) { await mark(tx, row, 'expired'); return refused('card_expired', 'This card expired. Show it again.', 'انتهت صلاحية البطاقة. اعرضها من جديد.'); }
  if (row.action !== 'create_rfq') {
    let f: Facts;
    try { f = await read(tx, user, specOf(row), o.now, o.lang); } catch (e) { if (e instanceof ToolRefusal) return refused('card_stale', e.en, e.ar); throw e; }
    if ((row.content_hash?.trim() ?? null) !== f.hash || (row.state_digest?.trim() ?? null) !== f.digest) return refused('card_stale', 'This changed since you read it. Read the new card.', 'تغيّر هذا منذ قرأته. اقرأ البطاقة الجديدة.');
    const wanted = f.body, got = r.body ?? {};
    if (Object.keys({ ...wanted, ...got }).some((k) => (wanted[k] ?? null) !== (got[k] ?? null))) return refused('card_mismatch', 'This is not what the card shows.', 'هذا لا يطابق ما تعرضه البطاقة.');
  }
  await tx.query(`UPDATE aqeel_card SET state = 'used', used_at = $2 WHERE id = $1`, [row.id, o.now]);
  return { kind: 'claimed', id: row.id };
}

export async function finishCard(tx: Tx, user: AqeelUser, id: string, status: number, code: string | null): Promise<void> {
  const ok = status >= 200 && status < 300;
  const r = await tx.query(`UPDATE aqeel_card SET state = $2, result_status = $3, result_code = $4 WHERE id = $1 AND user_id = $5 AND state = 'used' RETURNING action, rfq_id`, [id, ok ? 'confirmed' : 'refused', status, code, user.id]);
  if (r.rowCount) await event(tx, `user:${user.id}`, ok ? 'aqeel.card_confirmed' : 'aqeel.card_refused', id, { via: `aqeel:${id}`, action: r.rows[0].action, rfq: r.rows[0].rfq_id, status, code });
}
