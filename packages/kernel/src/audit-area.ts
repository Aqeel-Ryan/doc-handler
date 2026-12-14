/**
 * Which part of the audit log a person may read (docs/DECISIONS.md, role definitions): the Admin reads the SECURITY and setup events (users, sign-in, mailboxes, settings, integrations,
 * sign-in lock events); the Owner reads the BUSINESS events (RFQs, quotations, customers, partners, rates, markup, sanctions decisions, policy changes). Neither reads the other's.
 * The split is this one table, by the start of the action. The longest matching start wins. An action that no line matches belongs to NOBODY (default deny): a new audit action
 * must be added here, and packages/kernel/test/audit-area.unit.test.ts fails until it is.
 */
export type AuditArea = 'security' | 'business' | 'none';

export const AUDIT_AREAS: ReadonlyArray<readonly [prefix: string, area: AuditArea]> = [
  // security and setup: the Admin
  ['user.', 'security'], ['auth.', 'security'], ['mailbox.', 'security'], ['company.', 'security'], ['access.', 'security'], ['sample.', 'security'], ['aqeel.', 'security'],   // 'access.reminder' (round 7.1, decision 74): the access-end reminder, a set-up event the Admin reads
 
  ['settings.mfa_required', 'security'], ['settings.domain_', 'security'], ['settings.system_changed', 'security'],
  // the onboarding interview (round 6.3): the Admin's is a set-up event; the Owner's (below) a policy one. Data: the question ids and answer ids only
  ['settings.onboarding_admin_', 'security'],
  ['sanctions.list_imported', 'security'],
  // business: the Owner
  ['user.sanctions_reviewer_', 'business'],
  ['rfq.', 'business'], ['approval.', 'business'], ['approval.withdrawn', 'business'], ['quote.', 'business'], ['quotation.', 'business'], ['compare.', 'business'], ['customer.', 'business'], ['partner.', 'business'], ['partners.', 'business'],
  ['rates.', 'business'], ['fx.', 'business'], ['margin_rule.', 'business'], ['tariff.', 'business'], ['email_template.', 'business'], ['lane.', 'business'], ['review.', 'business'],
  ['sourcing.', 'business'], ['answer.', 'business'], ['amendment.', 'business'], ['handover.', 'business'], ['booking.', 'business'], ['protection.', 'business'], ['company_document.', 'business'], ['message.', 'business'], ['place.', 'business'], ['chase.', 'business'],
  ['sanctions.', 'business'], ['learning.', 'business'],
  // 'colleague.asked' / 'colleague.replied' / 'colleague.answered' (decision 48): a question to a colleague about an RFQ, and the coordinator's entered answer (codes only, never the answer's words): the Owner's business area like every RFQ act
  ['colleague.', 'business'],
  // the Owner's dataset export (decision 47): who exported the company's dataset, when, which classes and how many rows: a business event, read by the Owner
  ['dataset.', 'business'],
  ['settings.onboarding_owner_', 'business'],
  ['settings.policy_changed', 'business'], ['settings.holidays_replaced', 'business'], ['settings.assignment_rules_replaced', 'business'], ['settings.alias_', 'business'],
  // nobody: mail handling is the mailbox owner's own business; 'settings.changed' is the old single settings entry (policy and system mixed: neither reads it)
  ['triage.', 'none'], ['settings.changed', 'none'],
  // the one-off migration that cleared a stored 12% default markup (decision 19): the Owner's business, so the Owner can see it and undo it
  ['settings.default_markup_unset', 'business'],
  // the one-off migration that reset a stored time zone that was not an IANA name to UTC (one entry per company, data {from}): the Owner's business
  ['settings.timezone_reset', 'business'],
  // the one-off migration 0062 that retired three settings (decisions 54, 55, 56), one entry per company with its old value in data {from}: the Owner's business, so the Owner can read the old value and undo it
  ['settings.credit_cost_removed', 'business'], ['settings.quote_valid_days_removed', 'business'], ['settings.payment_terms_new_customer_removed', 'business'],
  // 'mail.sent_plain': ordinary mail a person sent from their own mailbox (step 3c): the mailbox and the COUNT of recipients and files, nothing else. Mail handling is the mailbox owner's own business: neither role reads it
  ['mail.', 'none'],
  // 'footer.updated': a person's own footer changed (the version and which parts, never the words): nobody else reads it, the Admin and the Owner included (DECISIONS 36)
  ['footer.', 'none'],
  // 'quote_template.updated': a person's own words for their quotation changed (never the words): as private as their footer (decision 82)
  ['quote_template.', 'none'],
  // 'margin.default_set', 'margin.customer_edited', 'margin.customer_removed' (decision 77): a coordinator's own margin memory; no figure is logged and nobody else reads it
  ['margin.', 'none'],
  // 'choice.saved': a person's own answer to an ask-once question (the key and the option, codes only): nobody else reads it (decision 18)
  ['choice.', 'none'],
  // 'lcl_digest.address_set' / 'lcl_digest.made': a person's own weekly digest (the week and the count, never the text): nobody else reads it (decision 50)
  ['lcl_digest.', 'none'],
  // the WhatsApp customer line (round 4.3): a customer number's STOP, opt-in and contact link, an RFQ made from a chat, a person's reply (the hash only, never the words), "Not for us": the Owner's business, as
  // the same acts on mail are. The line itself, its retention days (decision 33) and the purge counts: the Admin's setup and security, as mailboxes are
  ['whatsapp.', 'business'], ['whatsapp.line_', 'security'], ['whatsapp.retention_', 'security'], ['whatsapp.purged', 'security'],
  // round 4.4, the staff line: a person linking or unlinking their own number (and the code made for it) is a security and setup event, as a device is; a press and the alert switches are business
  ['whatsapp.link', 'security'], ['whatsapp.unlinked', 'security'],
  // round 5.2: the sealing of stored files and the key rotations ('keys.resealed', 'keys.files_sealed', 'keys.retired': the ring, the key ids and counts, never a key or a value): the Admin's security events
  ['keys.', 'security'],
];

/** The area of an action: the longest matching start, else 'none'. */
export function auditAreaOf(action: string): AuditArea {
  let best: readonly [string, AuditArea] | null = null;
  for (const r of AUDIT_AREAS) if (action.startsWith(r[0]) && (!best || r[0].length > best[0].length)) best = r;
  return best ? best[1] : 'none';
}

/** Is there a line in the table for this action (so it was classified on purpose, not by default)? */
export const isClassified = (action: string): boolean => AUDIT_AREAS.some(([p]) => action.startsWith(p));
