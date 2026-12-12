// The access-period rules live in @spot/kernel (so the mail package can use them too); re-exported here for the callers that already import them from @spot/access.
export {
  READ_ONLY_DAYS, REMINDER_DAYS, parseDay, isDay, dayOf, addDays, daysBetween, accessState, isOpenState, mayWrite, mayReadMail, maySignIn, reminderDue, CLOSED_TEXT, READ_ONLY_TEXT, SUSPENDED_TEXT, NOT_STARTED_TEXT, accessText, readAccessPeriod, readAccessState,
} from '@spot/kernel';
export type { AccessState, AccessPeriod, ReminderDay } from '@spot/kernel';
