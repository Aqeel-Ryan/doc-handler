import nodemailer from 'nodemailer';

/**
 * Sends a person's OWN alerts and daily digest to THEIR OWN verified address, when they asked for that on the Account page (docs/reference/DECISIONS.md D-52). A separate sender from the sign-in
 * mailer and from anyone's connected mailbox. The recipient is always read from the person's account by the caller (never from an alert, a document or a mail), the text is a reference and a
 * short line, never a document or an attachment, and nothing here can send to a customer or any outside party. Imported only by the worker's notice pass (apps/worker/src/notices.ts).
 * SMTP: NOTICE_MAIL_URL, else the sign-in mailer's SYSTEM_MAIL_URL (the same service); From: NOTICE_MAIL_FROM, else SYSTEM_MAIL_FROM.
 */
export interface NoticeMailer { readonly id: string; send(m: { to: string; subject: string; text: string }): Promise<void> }

export function smtpNoticeMailer(env: NodeJS.ProcessEnv = process.env): NoticeMailer | null {
  const url = (env.NOTICE_MAIL_URL ?? env.SYSTEM_MAIL_URL)?.trim();
  if (!url) return null;
  const from = (env.NOTICE_MAIL_FROM ?? env.SYSTEM_MAIL_FROM)?.trim() || 'MARSA <no-reply@localhost>';
  const transport = nodemailer.createTransport(url);
  return { id: 'smtp', async send(m) { await transport.sendMail({ from, to: m.to, subject: m.subject, text: m.text }); } };
}
