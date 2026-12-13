import type { IconName } from '@/components/ui/Icon';
import { translate, uiText, type TrLang } from './tr';

/** What an alert looks like in the bell: a plain-words name and an icon for each kind the server writes. A kind we do not know still shows, as "Alert". */
export interface AlertKindView { label: string; icon: IconName }
export const ALERT_KINDS: Record<string, AlertKindView> = {
  rfq_new: { label: uiText('New RFQ for you'), icon: 'inbox' },
  rfq_unclaimed: { label: uiText('RFQ nobody has taken'), icon: 'clock' },
  mail_unhandled: { label: uiText('Mail still waiting for a person'), icon: 'mail' },
  mail_on_rfq: { label: uiText('New mail on your RFQ'), icon: 'mail' },
  partner_replied: { label: uiText('A partner answered'), icon: 'check' },
  review_open: { label: uiText('Needs a person to read'), icon: 'eye' },
  draft_ready: { label: uiText('Draft ready to review'), icon: 'fileText' },
  chase_exhausted: { label: uiText('Partner has not answered'), icon: 'alert' },
  sanctions: { label: uiText('Sanctions'), icon: 'shield' },
  quote_expiring: { label: uiText('Quotation about to expire'), icon: 'clock' },
  rfq_expired: { label: uiText('Quotation expired'), icon: 'alert' },
  account_locked: { label: uiText('Sign-in guessed at'), icon: 'alert' },
  customer_answered: { label: uiText('The customer answered'), icon: 'mail' },
  approval_needed: { label: uiText('Needs your approval'), icon: 'check' },
  approval_decided: { label: uiText('Your manager decided'), icon: 'check' },
  approval_reminder: { label: uiText('Still waiting for your approval'), icon: 'clock' },
  approval_withdrawn: { label: uiText('Your approval request no longer stands'), icon: 'alert' },
  colleague_answered: { label: uiText('A colleague replied'), icon: 'mail' },
  lcl_digest_ready: { label: uiText('Your weekly LCL list is ready'), icon: 'fileText' },
  access_ending: { label: uiText('Your access period is ending'), icon: 'clock' },   // round 7.1 (decision 74): 14, 7 and 1 days before the end date, for the Owner and the Admin
};
export const UNKNOWN_ALERT: AlertKindView = { label: uiText('Alert'), icon: 'bell' };
export const alertKind = (kind: string): AlertKindView => ALERT_KINDS[kind] ?? UNKNOWN_ALERT;

/**
 * The alert's own line. The server writes it in English (a reference and a short sentence); the sentences it always writes are shown in the reader's language, the references and
 * names inside them untouched. A line that matches none of them (a sanctions line, a deadline in a draft alert) is shown as written.
 */
const PATTERNS: Array<{ re: RegExp; text: string; vars: string[] }> = [
  // goes to the Admin (packages/access/src/lockout-notice.ts)
  { re: /^(.+): someone made (\d+) attempts? to sign in from (\d+) sources?; none got in and nobody was locked out\.$/, text: uiText('{person}: someone made {n|attempt} to sign in from {s|source}; none got in and nobody was locked out.'), vars: ['person', 'n', 's'] },
  { re: /^(\S+): a new RFQ for you\.$/, text: uiText('{ref}: a new RFQ for you.'), vars: ['ref'] },
  { re: /^(\S+): a new mail arrived on this RFQ\.$/, text: uiText('{ref}: a new mail arrived on this RFQ.'), vars: ['ref'] },
  { re: /^(\S+): a mail on this RFQ could not be read; please look at it\.$/, text: uiText('{ref}: a mail on this RFQ could not be read; please look at it.'), vars: ['ref'] },
  { re: /^(\S+): the customer's mail names a second leg; a second-lane review is open\.$/, text: uiText("{ref}: the customer's mail names a second leg; a second-lane review is open."), vars: ['ref'] },
  { re: /^(\S+): a price stops short of the destination; a second-lane review is open\.$/, text: uiText('{ref}: a price stops short of the destination; a second-lane review is open.'), vars: ['ref'] },
  { re: /^(\S+) has waited (\d+) working hours? and nobody has claimed it\.$/, text: uiText('{ref} has waited {n|workhour} and nobody has claimed it.'), vars: ['ref', 'n'] },
  { re: /^A mail could not be read\. Open your inbox: it is marked as a possible RFQ\.$/, text: uiText('A mail could not be read. Open your inbox: it is marked as a possible RFQ.'), vars: [] },
  { re: /^A mail that needs a person has waited (\d+) working hours? with no decision\.$/, text: uiText('A mail that needs a person has waited {n|workhour} with no decision.'), vars: ['n'] },
  { re: /^(\S+): (.+) has not answered after (\d+) reminders?\. Please call\.$/, text: uiText('{ref}: {partner} has not answered after {n|reminder}. Please call.'), vars: ['ref', 'partner', 'n'] },
  { re: /^(\S+): reminder (\d+) to (.+) is ready to review\.$/, text: uiText('{ref}: reminder {n} to {partner} is ready to review.'), vars: ['ref', 'n', 'partner'] },
  { re: /^(\S+): the reply from (.+) needs a person to read it\.$/, text: uiText('{ref}: the reply from {partner} needs a person to read it.'), vars: ['ref', 'partner'] },
  { re: /^(\S+): (.+) declined\.$/, text: uiText('{ref}: {partner} declined.'), vars: ['ref', 'partner'] },
  { re: /^(\S+): (.+) sent a quote\.$/, text: uiText('{ref}: {partner} sent a quote.'), vars: ['ref', 'partner'] },
  { re: /^(\S+): the quotation runs out on (\d{4}-\d{2}-\d{2})\.$/, text: uiText('{ref}: the quotation runs out on {date}.'), vars: ['ref', 'date'] },
  { re: /^(\S+): the quotation ran out with no answer, so the RFQ was closed as expired\.$/, text: uiText('{ref}: the quotation ran out with no answer, so the RFQ was closed as expired.'), vars: ['ref'] },
  { re: /^(\S+): a reminder to the customer is ready to review\.$/, text: uiText('{ref}: a reminder to the customer is ready to review.'), vars: ['ref'] },
  { re: /^(\S+): a possible sanctions match is waiting for review\.$/i, text: uiText('{ref}: a possible sanctions match is waiting for review.'), vars: ['ref'] },
  { re: /^(\S+): a sanctions match was confirmed and the RFQ is stopped\.$/i, text: uiText('{ref}: a sanctions match was confirmed and the RFQ is stopped.'), vars: ['ref'] },
  { re: /^(\S+): the customer said yes\.$/, text: uiText('{ref}: the customer said yes.'), vars: ['ref'] },
  { re: /^(\S+): the customer turned the quotation down\.$/, text: uiText('{ref}: the customer turned the quotation down.'), vars: ['ref'] },
  { re: /^(\S+): the customer asked a question\.$/, text: uiText('{ref}: the customer asked a question.'), vars: ['ref'] },
  { re: /^(\S+): the customer said yes with a condition\.$/, text: uiText('{ref}: the customer said yes with a condition.'), vars: ['ref'] },
  { re: /^(\S+): the customer wants a lower price or made an offer\.$/, text: uiText('{ref}: the customer wants a lower price or made an offer.'), vars: ['ref'] },
  { re: /^(\S+): the customer asks for a change\.$/, text: uiText('{ref}: the customer asks for a change.'), vars: ['ref'] },
  { re: /^(\S+): the customer asked to cancel\.$/, text: uiText('{ref}: the customer asked to cancel.'), vars: ['ref'] },
  { re: /^(\S+): the customer wrote something Spot could not read as an answer\.$/, text: uiText('{ref}: the customer wrote something Spot could not read as an answer.'), vars: ['ref'] },
  { re: /^(\S+): the customer answered\. Open the mail in the mailbox\.$/, text: uiText('{ref}: the customer answered. Open the mail in the mailbox.'), vars: ['ref'] },
];
const APPROVAL_PATTERNS: Array<{ re: RegExp; text: string; vars: string[] }> = [
  { re: /^(\S+) needs your approval: (?:markup|margin)\.$/, text: uiText('{ref} needs your approval: margin.'), vars: ['ref'] },
  { re: /^(\S+) needs your approval: credit terms\.$/, text: uiText('{ref} needs your approval: credit terms.'), vars: ['ref'] },
  { re: /^(\S+) needs your approval: skipping the protection document\.$/, text: uiText('{ref} needs your approval: skipping the protection document.'), vars: ['ref'] },
  { re: /^(\S+): your manager approved the request\.$/, text: uiText('{ref}: your manager approved the request.'), vars: ['ref'] },
  { re: /^(\S+): your manager declined the request\.$/, text: uiText('{ref}: your manager declined the request.'), vars: ['ref'] },
  { re: /^(\S+): the approval request no longer stands: the terms changed\.$/, text: uiText('{ref}: the approval request no longer stands: the terms changed.'), vars: ['ref'] },
  { re: /^(\S+): the approval request no longer stands: the quotation no longer needs it\.$/, text: uiText('{ref}: the approval request no longer stands: the quotation no longer needs it.'), vars: ['ref'] },
  { re: /^(\S+): the approval request no longer stands: the quotation was replaced\.$/, text: uiText('{ref}: the approval request no longer stands: the quotation was replaced.'), vars: ['ref'] },
  { re: /^(\S+): the approval request no longer stands: the quotation was withdrawn\.$/, text: uiText('{ref}: the approval request no longer stands: the quotation was withdrawn.'), vars: ['ref'] },
  { re: /^(\S+): the approval request no longer stands: Managers were switched off\.$/, text: uiText('{ref}: the approval request no longer stands: Managers were switched off.'), vars: ['ref'] },
  { re: /^(\S+): the approval request no longer stands: your manager was removed\.$/, text: uiText('{ref}: the approval request no longer stands: your manager was removed.'), vars: ['ref'] },
  { re: /^(\S+): the RFQ was passed on to you; the earlier request was cancelled\.$/, text: uiText('{ref}: the RFQ was passed on to you; the earlier request was cancelled.'), vars: ['ref'] },
  { re: /^(\S+) has waited (\d+) working hours? for your approval\.$/, text: uiText('{ref} has waited {n|workhour} for your approval.'), vars: ['ref', 'n'] },
];
PATTERNS.push(...APPROVAL_PATTERNS);
PATTERNS.push(
  { re: /^(\S+): a colleague replied\. Enter the answer on the RFQ\.$/, text: uiText('{ref}: a colleague replied. Enter the answer on the RFQ.'), vars: ['ref'] },
  { re: /^Your weekly LCL list for (\d{4}-\d{2}-\d{2}) is ready\. Open it as a draft in your mailbox\.$/, text: uiText('Your weekly LCL list for {date} is ready. Open it as a draft in your mailbox.'), vars: ['date'] },
);
export function alertLine(text: string, lang: TrLang): string {
  if (lang === 'en') return text;
  for (const p of PATTERNS) {
    const m = p.re.exec(text);
    if (m) return translate(p.text, lang, Object.fromEntries(p.vars.map((v, i) => [v, m[i + 1] ?? ''])));
  }
  return text;
}
