import type { Tx } from '@spot/db';
import { choiceOf, savedChoice, saveChoice, waAlertKey } from '@spot/kernel';
import { askButtonId, type AskAnswer } from './rules.ts';
import { kindsFor } from './templates.ts';
import type { StaffMessage } from './door.ts';

/**
 * ASKED ONCE, ON WHATSAPP (round 5.0; decision 51; the owner, 9 Dec 2026: "The per-kind alert switches become per-user switches: asked once when the person links WhatsApp, changed through Aqeel, on the
 * account page only when Aqeel is off"). Right after the link, the staff line asks the person's first unanswered update question (the ask-once choice wa_alert_<kind>), one at a time, with three quick
 * replies: "Yes, send it", "No", and "No to the rest". Each tap saves that answer (the same saveChoice as every ask-once answer) and the next question follows; nothing is asked twice. Until a kind is answered
 * it is OFF (the choice's fallback), so nothing goes to the phone that the person did not ask for. English only (decision 52), as every staff-line message.
 */
export interface AlertQuestion { kind: string; key: string; text: string; message: StaffMessage; left: number }

/** The person's kinds still unanswered, in the order they are asked. */
export async function unansweredKinds(tx: Tx, userId: string, who: { role: string; alsoCoordinator?: boolean }): Promise<string[]> {
  const out: string[] = [];
  for (const kind of kindsFor(who)) if (!(await savedChoice(tx, userId, waAlertKey(kind)))) out.push(kind);
  return out;
}

/** The next question to ask, as a message with its quick replies, or null when every kind of this person is answered. */
export async function nextAlertQuestion(tx: Tx, userId: string, who: { role: string; alsoCoordinator?: boolean }): Promise<AlertQuestion | null> {
  const left = await unansweredKinds(tx, userId, who);
  const kind = left[0];
  if (!kind) return null;
  const def = choiceOf(waAlertKey(kind))!;
  const text = `${def.question.en}\n${def.options.find((o) => o.value === 'on')!.line.en}`;
  const buttons = [{ id: askButtonId(kind, 'on'), title: 'Yes, send it' }, { id: askButtonId(kind, 'off'), title: 'No' }];
  if (left.length > 1) buttons.push({ id: askButtonId(kind, 'rest'), title: 'No to the rest' });
  return { kind, key: def.key, text, left: left.length, message: { kind: 'buttons', text, buttons } };
}

export type AskSaved = 'saved' | 'answered_before' | 'not_yours';
/**
 * A tapped quick reply: the person's OWN first answer only. A kind that is not the person's is refused; an answered one is left as it is (a change is made through Aqeel, or on the account page while Aqeel
 * is off). "No to the rest" answers OFF for every kind still unanswered (this one included).
 */
export async function answerAlertQuestion(tx: Tx, userId: string, who: { role: string; alsoCoordinator?: boolean }, kind: string, answer: AskAnswer, now: Date): Promise<AskSaved> {
  if (!kindsFor(who).includes(kind)) return 'not_yours';
  const actor = `user:${userId}`;
  if (answer === 'rest') {
    const left = await unansweredKinds(tx, userId, who);
    if (!left.includes(kind)) return 'answered_before';
    for (const k of left) await saveChoice(tx, { userId, key: waAlertKey(k), value: 'off', actor, at: now });
    return 'saved';
  }
  if (await savedChoice(tx, userId, waAlertKey(kind))) return 'answered_before';
  await saveChoice(tx, { userId, key: waAlertKey(kind), value: answer, actor, at: now });
  return 'saved';
}
