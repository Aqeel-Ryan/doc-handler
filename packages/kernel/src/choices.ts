import type { Tx } from '@spot/db';
import { audit } from './audit.ts';

/**
 * ASK-ONCE CHOICES (decision 18; the second batch's decision 2; step 3d). Where companies differ in a way that is SAFE EITHER WAY, the product does not fix one answer: it asks the person the first time the choice
 * applies, keeps the answer for that person (user_choice, migration 0045), does not show it in settings, and changes it when the person asks Aqeel.
 *
 * This list is the only place a choice exists. Each has a question, its options and one line on what each option does, in English and Arabic. A choice is allowed only where EVERY option is safe and inside
 * DECISIONS.md. NEVER a choice (the owner's rule): Send by a person, approvals, role powers, visibility, sanctions and blocked-country checks, the no-customer-to-partner rule, the protection-document policy, the
 * checks of what was read, Owner policy, Admin settings, anything about price. A test (packages/kernel/test/choices.unit.test.ts) fails when a key, a question or an option names one of those.
 *
 * `consumer`: where the answer is used. 'built' = code reads it today; 'later' = the thing it controls does not exist yet (the choice is on the list, can be asked and answered, and is read the day that
 * step is built), with the step named.
 */
export interface ChoiceText { en: string; ar: string }
export interface ChoiceOption { value: string; label: ChoiceText; line: ChoiceText }
export interface ChoiceDef {
  n: number; key: string; question: ChoiceText; options: ChoiceOption[];
  /** What happens until the person has answered (and the answer the product used before the choice existed). */
  fallback: string;
  consumer: 'built' | `later: ${string}`;
  /** Where the screen asks it: 'reply' = the first reply or forward; 'common_reply' = the first reply to mail in the common mailbox; 'quotation' = the first quotation; 'customer_draft' = the first draft to a customer whose language is not known; 'won' = on the Booking card of the first RFQ the person has won; 'booking_draft' = on the first booking confirmation draft; 'plain_yes' = on the first customer answer that is a plain yes; 'whatsapp_quotation' = on the first quotation the person sends on WhatsApp; 'later' = the step is not built. */
  asked: 'reply' | 'common_reply' | 'quotation' | 'customer_draft' | 'later' | 'lcl_quotation' | 'won' | 'booking_draft' | 'plain_yes' | 'whatsapp_quotation' | 'whatsapp_link';
  /** Whose choice it is: 'works' (default) = a person who works RFQs (a coordinator, an Owner marked also a coordinator); 'manager' = a Manager (round 5.0: the WhatsApp updates of a Manager's approvals). */
  for?: 'works' | 'manager';
}
const o = (value: string, en: string, ar: string, lineEn: string, lineAr: string): ChoiceOption => ({ value, label: { en, ar }, line: { en: lineEn, ar: lineAr } });

/**
 * THE WHATSAPP UPDATES (round 5.0; decision 51; decision 67; the owner, 9 Dec 2026: "The per-kind alert switches become per-user switches: asked once when the person links WhatsApp, changed through Aqeel,
 * on the account page only when Aqeel is off"). One choice per alert kind the staff line can copy (packages/intake/src/staffline/templates.ts: COORDINATOR_KINDS and MANAGER_KINDS; a unit test keeps the two
 * lists equal), each on/off and off until answered (the staff line's 4.4 default). Asked on WhatsApp right after the link, one question at a time with quick replies (packages/intake/src/staffline/ask.ts).
 * What they control is only whether a COPY of an alert the person already gets in MARSA also goes to their own linked number: never an approval, a send, a price or who sees what.
 * The sanctions alert is never one of them (it never goes on the staff line: the owner's ruling, NEVER_ON_STAFF_LINE).
 */
export const WA_ALERT_PREFIX = 'wa_alert_';
/**
 * The kinds, in the order they are asked, with the end of the question ("Do you want a WhatsApp update ...") and the choice's key. The key is wa_alert_<kind>, except that the four approval kinds are keyed
 * by what happens (request_to_decide, request_still_waiting, manager_decided, request_withdrawn): a choice key never names approving (the forbidden list below, and "Aqeel never approves": the keys are
 * in the planner's tool line). Only the copy of the alert is switched; the approval itself is never touched.
 */
export const WA_ALERT_KINDS: ReadonlyArray<{ kind: string; key: string; for: 'works' | 'manager'; en: string; ar: string }> = [
  { kind: 'rfq_new', key: 'wa_alert_rfq_new', for: 'works', en: 'when an RFQ is given to you?', ar: 'عندما يُسند إليكم طلب تسعير؟' },
  { kind: 'rfq_unclaimed', key: 'wa_alert_rfq_unclaimed', for: 'works', en: 'when an RFQ waits and nobody has claimed it?', ar: 'عندما ينتظر طلب تسعير دون أن يستلمه أحد؟' },
  { kind: 'mail_on_rfq', key: 'wa_alert_mail_on_rfq', for: 'works', en: 'when a new mail arrives on your RFQ?', ar: 'عندما يصل بريد جديد على طلب التسعير الخاص بكم؟' },
  { kind: 'partner_replied', key: 'wa_alert_partner_replied', for: 'works', en: 'when a partner replies on your RFQ?', ar: 'عندما يردّ شريك على طلب التسعير الخاص بكم؟' },
  { kind: 'customer_answered', key: 'wa_alert_customer_answered', for: 'works', en: 'when the customer answers on your RFQ?', ar: 'عندما يجيب العميل على طلب التسعير الخاص بكم؟' },
  { kind: 'review_open', key: 'wa_alert_review_open', for: 'works', en: 'when a reading on your RFQ needs your check?', ar: 'عندما تحتاج قراءة على طلب التسعير الخاص بكم إلى مراجعتكم؟' },
  { kind: 'draft_ready', key: 'wa_alert_draft_ready', for: 'works', en: 'when a draft is ready for you?', ar: 'عندما تكون مسودة جاهزة لكم؟' },
  { kind: 'chase_exhausted', key: 'wa_alert_chase_exhausted', for: 'works', en: 'when a partner has not replied after the last reminder?', ar: 'عندما لا يردّ شريك بعد آخر تذكير؟' },
  { kind: 'mail_unhandled', key: 'wa_alert_mail_unhandled', for: 'works', en: 'when a mail could not be read?', ar: 'عندما تتعذّر قراءة رسالة بريد؟' },
  { kind: 'approval_decided', key: 'wa_alert_manager_decided', for: 'works', en: 'when your manager has decided on your request?', ar: 'عندما يقرّر مديركم بشأن طلبكم؟' },
  { kind: 'approval_withdrawn', key: 'wa_alert_request_withdrawn', for: 'works', en: 'when an approval request no longer stands?', ar: 'عندما لا يعود طلب الموافقة قائماً؟' },
  { kind: 'colleague_answered', key: 'wa_alert_colleague_answered', for: 'works', en: 'when a colleague has answered your question?', ar: 'عندما يجيب زميل عن سؤالكم؟' },
  { kind: 'lcl_digest_ready', key: 'wa_alert_lcl_digest_ready', for: 'works', en: 'when your weekly LCL list is ready?', ar: 'عندما تكون قائمتكم الأسبوعية لطلبات LCL جاهزة؟' },
  { kind: 'approval_needed', key: 'wa_alert_request_to_decide', for: 'manager', en: 'when a request needs your approval?', ar: 'عندما يحتاج طلب إلى موافقتكم؟' },
  { kind: 'approval_reminder', key: 'wa_alert_request_still_waiting', for: 'manager', en: 'when a request still waits for your approval?', ar: 'عندما لا يزال طلب ينتظر موافقتكم؟' },
];
/** The choice key of an alert kind. A kind that is not on the list (the sanctions alert never is) gets a key no choice has, so it reads as never answered and off. */
export const waAlertKey = (kind: string): string => WA_ALERT_KINDS.find((k) => k.kind === kind)?.key ?? `${WA_ALERT_PREFIX}${kind}`;
export const isWaAlertKey = (key: string): boolean => key.startsWith(WA_ALERT_PREFIX);
function waAlertChoices(): ChoiceDef[] {
  return WA_ALERT_KINDS.map((k, i) => ({
    n: 12 + i, key: k.key, asked: 'whatsapp_link', consumer: 'built', fallback: 'off', for: k.for,
    question: { en: `Do you want a WhatsApp update ${k.en}`, ar: `هل تريدون تنبيهاً على واتساب ${k.ar}` },
    options: [o('on', 'Yes, send it', 'نعم، أرسلوه', 'A short update comes to your linked WhatsApp number, only while someone waits on you and in working hours.', 'يصل تنبيه قصير إلى رقم واتساب المرتبط بحسابكم، فقط عندما ينتظركم أحد وفي ساعات العمل.'),
      o('off', 'No, leave it off', 'لا، اتركوه مطفأً', 'Nothing of this kind comes on WhatsApp. It still shows in MARSA Spot.', 'لا يصل شيء من هذا النوع على واتساب، ويبقى ظاهراً في MARSA Spot.')],
  }));
}

export const CHOICES: readonly ChoiceDef[] = [
  { n: 1, key: 'passed_on_moment', asked: 'won', consumer: 'built', fallback: 'partner_reply',
    question: { en: 'When should an RFQ move to "Passed on by me"?', ar: 'متى ينتقل طلب عرض السعر إلى «ما سلّمته»؟' },
    options: [o('partner_reply', 'After the partner replies', 'بعد رد الشريك', 'The RFQ moves as soon as the partner has answered.', 'ينتقل الطلب فور أن يردّ الشريك.'),
      o('confirmation_sent', 'After I send the booking confirmation', 'بعد إرسالي تأكيد الحجز', 'The RFQ stays with you until the booking confirmation is sent.', 'يبقى الطلب لديكم إلى أن يُرسل تأكيد الحجز.')] },
  { n: 2, key: 'shipper_details_in_booking', asked: 'booking_draft', consumer: 'built', fallback: 'with_contact',
    question: { en: 'In the booking confirmation, how much of the shipper should the partner see?', ar: 'في تأكيد الحجز، ما مقدار بيانات الشاحن التي يراها الشريك؟' },
    options: [o('with_contact', 'Name and contact details', 'الاسم وبيانات الاتصال', 'The partner gets the shipper’s name and how to reach them, only in the booking confirmation.', 'يحصل الشريك على اسم الشاحن وطريقة التواصل معه، في تأكيد الحجز فقط.'),
      o('name_only', 'Name only', 'الاسم فقط', 'The partner gets the shipper’s name and nothing else.', 'يحصل الشريك على اسم الشاحن فقط.')] },
  { n: 3, key: 'plain_yes_from_customer', asked: 'plain_yes', consumer: 'built', fallback: 'ask_me',
    question: { en: 'When a customer answers a quotation with a plain yes, what should happen?', ar: 'عندما يردّ العميل على عرض السعر بنعم صريحة، ماذا يحدث؟' },
    options: [o('ask_me', 'Ask me first', 'اسألوني أولاً', 'You are shown the yes and decide whether to record the RFQ as won.', 'تُعرض عليكم النعم وتقرّرون هل يُسجَّل الطلب مكسوباً.'),
      o('record_won', 'Record it as won at once', 'سجّلوه مكسوباً فوراً', 'A plain yes with no condition is recorded as won, and you can undo it.', 'تُسجَّل النعم الصريحة دون شرط مكسوبة، ويمكنكم التراجع.')] },
  { n: 4, key: 'partner_deadline_passed', asked: 'later', consumer: 'later: step 4 (sourcing close)', fallback: 'wait_for_me',
    question: { en: 'When the partners’ deadline passes, what should happen?', ar: 'عندما ينتهي الموعد المحدد للشركاء، ماذا يحدث؟' },
    options: [o('wait_for_me', 'Wait for me', 'انتظروني', 'The RFQ waits until you press Compare.', 'ينتظر الطلب حتى تضغطوا «قارنوا».'),
      o('compare_now', 'Compare the replies that came', 'قارنوا الردود الواصلة', 'The comparison opens by itself with the replies that arrived. Nothing is chosen or sent.', 'تُفتح المقارنة تلقائياً بالردود الواصلة. لا يُختار شيء ولا يُرسل شيء.')] },
  { n: 5, key: 'cc_common', asked: 'common_reply', consumer: 'built', fallback: 'yes',
    question: { en: 'When you reply to mail in the common mailbox, should the common mailbox be in Cc?', ar: 'عند الرد على بريد في صندوق البريد المشترك، هل يوضع صندوق البريد المشترك في النسخة (Cc)؟' },
    options: [o('yes', 'Yes, put it in Cc', 'نعم، ضعوه في النسخة', 'The common mailbox keeps a copy of the thread. You can remove it from one mail.', 'يحتفظ صندوق البريد المشترك بنسخة من المحادثة. يمكنكم حذفه من رسالة واحدة.'),
      o('no', 'No, leave it out', 'لا، اتركوه', 'Replies go from your own mailbox only.', 'تُرسل الردود من صندوق بريدكم وحده.')] },
  { n: 6, key: 'quotation_routing', asked: 'quotation', consumer: 'built', fallback: 'hide',
    question: { en: 'Should the quotation say how the cargo is routed (direct or with a transshipment)?', ar: 'هل يذكر عرض السعر مسار الشحنة (مباشر أم بنقل عبر ميناء وسيط)؟' },
    options: [o('show', 'Yes, show the routing', 'نعم، اذكروا المسار', 'The quotation says whether it is direct, when the partner told us.', 'يذكر عرض السعر هل هو مباشر، عندما يبيّن الشريك ذلك.'),
      o('hide', 'No, leave it out', 'لا، اتركوه', 'The quotation does not mention the routing.', 'لا يذكر عرض السعر المسار.')] },
  { n: 7, key: 'quotation_layout', asked: 'later', consumer: 'later: the quotation PDF layout (one total or lines)', fallback: 'lines',
    question: { en: 'Should the quotation show one total, or the lines?', ar: 'هل يعرض عرض السعر مجموعاً واحداً أم البنود؟' },
    options: [o('lines', 'The lines', 'البنود', 'Each charge is on its own line.', 'يظهر كل بند في سطر مستقل.'),
      o('total', 'One total', 'مجموع واحد', 'The customer sees one total per option.', 'يرى العميل مجموعاً واحداً لكل خيار.')] },
  { n: 8, key: 'draft_language_unknown', asked: 'customer_draft', consumer: 'built', fallback: 'en',
    question: { en: 'When the customer’s language is not known, which language should drafts be in?', ar: 'عندما لا تُعرف لغة العميل، بأي لغة تكون المسودات؟' },
    options: [o('en', 'English', 'الإنجليزية', 'The draft is in English.', 'تأتي المسودة بالإنجليزية.'),
      o('ar', 'Arabic', 'العربية', 'The draft is in Arabic.', 'تأتي المسودة بالعربية.'),
      o('both', 'English and Arabic', 'الإنجليزية والعربية', 'The draft is in both languages.', 'تأتي المسودة بالإنجليزية والعربية.')] },
  { n: 9, key: 'footer_on_replies', asked: 'reply', consumer: 'built', fallback: 'all',
    question: { en: 'Should your footer go on replies and forwards too?', ar: 'هل يوضع تذييلكم على الردود والرسائل المحوّلة أيضاً؟' },
    options: [o('all', 'Yes, on every mail', 'نعم، على كل رسالة', 'Your footer is under every mail you write.', 'يوضع تذييلكم أسفل كل رسالة تكتبونها.'),
      o('new_only', 'Only on new mail', 'على الرسائل الجديدة فقط', 'Replies and forwards go without it.', 'تُرسل الردود والرسائل المحوّلة بدونه.')] },
  { n: 10, key: 'lcl_digest', asked: 'lcl_quotation', consumer: 'built', fallback: 'off',
    question: { en: 'Do you want a weekly list of your own LCL RFQs, quoted and won, to send to one colleague?', ar: 'هل تريدون قائمة أسبوعية بطلبات LCL الخاصة بكم، التي عُرض سعرها أو كُسبت، لإرسالها إلى زميل واحد؟' },
    options: [o('on', 'Yes, prepare it each week', 'نعم، حضّروها كل أسبوع', 'Each week MARSA prepares a draft listing your own LCL RFQs, with volume, weight, ready date and stage, and no prices. You read it and send it yourself.', 'تُحضّر MARSA كل أسبوع مسودة بطلبات LCL الخاصة بكم مع الحجم والوزن وتاريخ الجاهزية والمرحلة، دون أسعار. تقرؤونها وترسلونها بأنفسكم.'),
      o('off', 'No, leave it off', 'لا، اتركوها مطفأة', 'Nothing is prepared.', 'لا يُحضَّر شيء.')] },
  // decision 69 (round 4.3): the WhatsApp follow-up template is a per-user switch, off by default (decision 51), changed through Aqeel (or on My choices while Aqeel is off). Read by the after-sales pass
  // (packages/outcome/src/service/aftersales.ts): when it is on, a follow-up is PREPARED as a draft after the customer-reminder wait time and a person presses Send. Nothing is sent by itself either way.
  { n: 11, key: 'whatsapp_follow_up', asked: 'whatsapp_quotation', consumer: 'built', fallback: 'off',
    question: { en: 'After you send a quotation on WhatsApp and the customer does not answer, should MARSA prepare a follow-up message for you?', ar: 'بعد أن ترسلوا عرض سعر عبر واتساب ولا يردّ العميل، هل تحضّر MARSA رسالة متابعة لكم؟' },
    options: [o('on', 'Yes, prepare it', 'نعم، حضّروها', 'After the usual wait, a short follow-up is prepared as a draft on WhatsApp. You read it and send it yourself.', 'بعد مدة الانتظار المعتادة، تُحضَّر متابعة قصيرة كمسودة على واتساب. تقرؤونها وترسلونها بأنفسكم.'),
      o('off', 'No, leave it off', 'لا، اتركوها مطفأة', 'No follow-up is prepared on WhatsApp.', 'لا تُحضَّر أي متابعة على واتساب.')] },
  ...waAlertChoices(),
];

export const CHOICE_KEYS = CHOICES.map((c) => c.key);
/** A choice may be asked, listed as pending or saved only when what it controls exists (decision 18, owner 6 Dec 2026): its consumer is built. The others wait for their step. */
export const askable = (c: ChoiceDef): boolean => c.consumer === 'built';
export const ASKABLE: readonly ChoiceDef[] = CHOICES.filter(askable);
/** The choices Aqeel's planner names (all of them: its tool line is built from this list, so adding a choice changes the recorded planner prompt: a recording run). */
export const PLANNER_CHOICES: readonly ChoiceDef[] = CHOICES;
export const choiceOf = (key: string): ChoiceDef | undefined => CHOICES.find((c) => c.key === key);
/** Is this choice this person's? 'works': a coordinator or an Owner marked also a coordinator; 'manager': a Manager. Anyone else has none. */
export const choiceIsFor = (c: ChoiceDef, who: { role: string; alsoCoordinator?: boolean }): boolean =>
  (c.for ?? 'works') === 'manager' ? who.role === 'manager' : who.role === 'coordinator' || (who.role === 'owner' && who.alsoCoordinator === true);
/** Whether `value` is one of the options of `key`. */
export const validChoice = (key: string, value: string): boolean => !!choiceOf(key)?.options.some((x) => x.value === value);

/** What the code that reads a choice runs in: a tenant transaction, or a function that opens one (the plain path, where only the mailbox is at hand). */
export interface ChoiceContext { tx?: Tx; run?: <T>(f: (tx: Tx) => Promise<T>) => Promise<T> }

/** The saved answer, or null when the person has not answered. */
export async function savedChoice(tx: Tx, userId: string, key: string): Promise<string | null> {
  if (!choiceOf(key)) return null;
  const v = (await tx.query(`SELECT value FROM user_choice WHERE user_id = $1 AND key = $2`, [userId, key])).rows[0]?.value as string | undefined;
  return v && validChoice(key, v) ? v : null;
}
/** THE decision point of a choice: the saved answer, else what the product did before the choice existed (`fallback`). Without a database at hand it is the fallback. */
export async function choiceValue(ctx: ChoiceContext, userId: string, key: string): Promise<string> {
  const def = choiceOf(key);
  if (!def) throw new Error(`not an ask-once choice: ${key}`);
  const read = async (tx: Tx) => (await savedChoice(tx, userId, key)) ?? def.fallback;
  if (ctx.tx) return read(ctx.tx);
  if (ctx.run) return ctx.run(read);
  return def.fallback;
}
/** The person's answer, saved (or changed: a change applies to what is done from then on). Only a key and an option of the list; the audit holds the two codes, never any text. */
export async function saveChoice(tx: Tx, a: { userId: string; key: string; value: string; actor: string; /** when (the caller's clock); default the database's */ at?: Date }): Promise<void> {
  if (!validChoice(a.key, a.value)) throw new Error('not an option of that choice');
  await tx.query(
    `INSERT INTO user_choice (tenant_id, user_id, key, value, answered_at) VALUES (app_current_tenant(), $1, $2, $3, coalesce($4::timestamptz, now()))
     ON CONFLICT (tenant_id, user_id, key) DO UPDATE SET value = EXCLUDED.value, answered_at = EXCLUDED.answered_at`, [a.userId, a.key, a.value, a.at ?? null]);
  await audit(tx, { actor: a.actor, action: 'choice.saved', entity: 'user_choice', entityId: a.userId, data: { key: a.key, value: a.value } });
}
