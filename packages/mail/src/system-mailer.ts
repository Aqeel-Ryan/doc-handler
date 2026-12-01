import nodemailer from 'nodemailer';
import type { SystemMailer } from '@marsa/access';

/**
 * Sends the account holder's own confirmation and password-reset emails over SMTP (SYSTEM_MAIL_URL, e.g. smtps://user:pass@host:465,
 * SYSTEM_MAIL_FROM). A separate sender from anyone's connected mailbox: it carries no shipment content and goes only to the address on
 * the account. Which SMTP service to use is the owner's choice (docs/reference/EXTERNAL_DEPENDENCIES.md).
 */
export function smtpSystemMailer(env: NodeJS.ProcessEnv = process.env): SystemMailer | null {
  const url = env.SYSTEM_MAIL_URL?.trim();
  if (!url) return null;
  const from = env.SYSTEM_MAIL_FROM?.trim() || 'MARSA <no-reply@localhost>';
  const transport = nodemailer.createTransport(url);
  return {
    id: 'smtp',
    async send(m) { await transport.sendMail({ from, to: m.to, subject: m.subject, text: m.text }); },
  };
}
