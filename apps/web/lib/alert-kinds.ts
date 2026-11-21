/**
 * Every kind of alert the API can write (user_alert.kind). Each one has a title and a body in the dictionary, in English and Arabic (al_<kind>_title, al_<kind>_body),
 * and apps/web/test/alert-kinds.unit.test.ts fails if a kind is added to the database constraint without both, or if the Arabic is still English.
 */
export const ALERT_KINDS = ['shipment_deleted', 'arrival_moved', 'late_change', 'late_change_escalated', 'mail_handed_over', 'chase_escalated', 'customs_hold', 'milestone', 'sanctions_hit', 'bonded_due', 'rate_expiring', 'rule_alert', 'report_ready', 'task_assigned', 'draft_ready'] as const;
export type AlertKind = (typeof ALERT_KINDS)[number];
