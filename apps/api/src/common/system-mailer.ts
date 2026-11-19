import { ConsoleMailer, type SystemMailer } from '@marsa/access';
import { smtpSystemMailer } from '@marsa/mail/system';

/**
 * The sender for sign-in emails (confirm your address, reset your password). Production must have SYSTEM_MAIL_URL (the API refuses to
 * start without it, assertSafeAuthConfig). Outside production an unset URL prints the message, with its link, to the API log.
 * Tests replace it with a capturing mailer.
 */
let current: SystemMailer | null = null;
export const setSystemMailer = (m: SystemMailer | null) => { current = m; };
export function systemMailer(): SystemMailer {
  return (current ??= smtpSystemMailer() ?? new ConsoleMailer());
}
export const publicBaseUrl = () => (process.env.PUBLIC_BASE_URL ?? process.env.WEB_ORIGIN ?? 'http://localhost:3000').replace(/\/$/, '');
