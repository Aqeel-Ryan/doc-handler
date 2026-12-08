// THE TASK TABLE OF THE STAFF LINE (decision 67; docs/records/WHATSAPP-RECONCILE.md section 5), as code. The SAME planner and the SAME frozen tools as the app (catalogue.ts, unchanged): this file only
// says what each tool may do when the question came on WhatsApp. Pure: no database, no model. packages/aqeel/test/whatsapp-tasks.unit.test.ts holds the table.
//  - 'run'   : a read, run as the person with their own visibility and role (rfqVisibleSql), exactly as in the app;
//  - 'defer' : a prepare tool. On WhatsApp NOTHING is written when the question is answered: the person gets a confirm button, and the draft is made only when they press it;
//  - an act tool (propose_*) runs as in the app: it only builds a confirm card, and the card becomes a confirm button; nothing happens until the press;
//  - 'no_send'   : propose_send. Sending a prepared mail stays in MARSA, where the draft can be read (the owner's order): never on WhatsApp;
//  - 'prices'    : a tool whose answer is money (a partner rate, cost, markup, price): only where the Owner allows prices on WhatsApp;
//  - 'role'      : not for this person's role (a Manager uses only the reads they may do in the app).
import type { ToolName } from './catalogue.ts';
import { t, type Lang } from './text.ts';

type Row = { on: 'yes' | 'button' | 'prices' | 'no'; manager: boolean };
export const WHATSAPP_TASKS: Readonly<Record<ToolName, Row>> = {
  find_rfqs: { on: 'yes', manager: true },
  rfq_status: { on: 'yes', manager: true },
  what_needs_me: { on: 'yes', manager: true },
  partners_not_replied: { on: 'yes', manager: false },
  explain_why: { on: 'yes', manager: false },
  partner_response_times: { on: 'yes', manager: false },
  past_partner_quotes: { on: 'prices', manager: false },
  outcome_stats: { on: 'yes', manager: false },
  time_to_quote: { on: 'yes', manager: false },
  rfq_money: { on: 'prices', manager: true },
  read_partner_reply: { on: 'prices', manager: false },
  read_customer_mail: { on: 'yes', manager: false },
  guide_help: { on: 'yes', manager: false },   // the record marks a Manager only on its rows 1, 2, 3 and 10
  open_screen: { on: 'yes', manager: false },
  prepare_customer_questions: { on: 'button', manager: false },
  prepare_reminder: { on: 'button', manager: false },
  prepare_partner_followup: { on: 'button', manager: false },
  prepare_cover_note: { on: 'button', manager: false },
  prepare_rfq_from_text: { on: 'yes', manager: false },   // it only READS the text and builds the create_rfq card: "Create RFQ" is the button, nothing is created before the press
  propose_send: { on: 'no', manager: false },
  propose_claim: { on: 'yes', manager: false },            // act tools build a card only; on WhatsApp the card is a confirm button
  propose_pass_on: { on: 'yes', manager: false },
  propose_extend_deadline: { on: 'yes', manager: false },
  propose_outcome: { on: 'yes', manager: false },
  // round 5.0 (decision 51): a Manager's own WhatsApp updates (the two approval alerts) are ask-once answers changed through Aqeel; on the staff line that is the Manager's only Aqeel. Only THEIR choices
  // (choiceIsFor: the card refuses any other), and the change is a confirm button that runs the app's own choices route as them
  list_my_choices: { on: 'yes', manager: true },
  propose_choice_change: { on: 'yes', manager: true },
};

export type WhatsAppVerdict = 'run' | 'defer' | 'no_send' | 'prices' | 'role';
/** What one planned call may do on the staff line, for this person, with the Owner's prices switch as it is now. */
export function whatsappVerdict(tool: ToolName, who: { role: string; alsoCoordinator?: boolean }, pricesOnWhatsapp: boolean): WhatsAppVerdict {
  const row = WHATSAPP_TASKS[tool];
  if (!row || row.on === 'no') return 'no_send';
  const coordinatorRules = who.role === 'coordinator' || (who.role === 'owner' && who.alsoCoordinator === true);
  if (!coordinatorRules && !(who.role === 'manager' && row.manager)) return 'role';
  if (row.on === 'prices' && !pricesOnWhatsapp) return 'prices';
  return row.on === 'button' ? 'defer' : 'run';
}

/** The fixed words for a call that does not run on WhatsApp (the model never writes them). */
export function whatsappRefusal(v: Exclude<WhatsAppVerdict, 'run' | 'defer'>, lang: Lang): string {
  if (v === 'no_send') return t(lang, 'Sending stays in MARSA Spot, where you read the draft first. Open it there and press Send.', 'يبقى الإرسال داخل MARSA Spot، حيث تقرأ المسودة أولًا. افتحها هناك واضغط إرسال.');
  if (v === 'prices') return t(lang, 'Prices are shown in the app.', 'تظهر الأسعار داخل التطبيق.');
  return t(lang, 'That is done in MARSA Spot by the coordinator who holds the RFQ.', 'يقوم بذلك في MARSA Spot المنسق الذي يتولى الطلب.');
}
