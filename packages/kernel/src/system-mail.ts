/**
 * The SYSTEM SENDER's port and texts (round 7.2, decision 75). MARSA's own account mail only: a sign-up link, a password-reset link and an access-end reminder.
 * It is NOT the mail of an RFQ or a quotation and it never carries company data: every message is one plain sentence (and the link, where there is one). The texts are fixed here,
 * so nothing a person or a company typed can reach a system mail. The real sender (SMTP, configured from .env) lives in packages/mail/src/system-mailer.ts, exported as '@spot/mail/system';
 * the fake below records messages in memory for tests and is refused in production (assertSafeAuthConfig and systemMailerFromEnv).
 */
export type MailLanguage = 'en' | 'ar';

/** Plain text only, no attachments. `send` resolves when the mail server accepted it and throws when it did not. */
export interface SystemMailer {
  send(to: string, subject: string, text: string): Promise<void>;
}

export const INVITE_LINK_DAYS = 7;
export const RESET_LINK_MINUTES = 30;

export type SystemMailKind = 'invite' | 'reset' | 'access_end';
export interface SystemMailText { subject: string; text: string }

const TEXTS = {
  invite: {
    en: { subject: 'Set up your MARSA Spot account', sentence: `Open this link to set up your MARSA Spot account. It works once and expires in ${INVITE_LINK_DAYS} days.` },
    ar: { subject: 'إعداد حسابكم في MARSA Spot', sentence: `افتحوا هذا الرابط لإعداد حسابكم في MARSA Spot. يعمل مرة واحدة وتنتهي صلاحيته بعد ${INVITE_LINK_DAYS} أيام.` },
  },
  reset: {
    en: { subject: 'Choose a new password for MARSA Spot', sentence: `Open this link to choose a new password for your MARSA Spot account. It works once and expires in ${RESET_LINK_MINUTES} minutes.` },
    ar: { subject: 'اختيار كلمة مرور جديدة لـ MARSA Spot', sentence: `افتحوا هذا الرابط لاختيار كلمة مرور جديدة لحسابكم في MARSA Spot. يعمل مرة واحدة وتنتهي صلاحيته بعد ${RESET_LINK_MINUTES} دقيقة.` },
  },
} as const;

/** The mail of a link: ONE plain sentence, then the link on its own line. Nothing else (no company, no name, no role). */
export function linkMail(kind: 'invite' | 'reset', lang: MailLanguage, link: string): SystemMailText {
  const t = TEXTS[kind][lang === 'ar' ? 'ar' : 'en'];
  return { subject: t.subject, text: `${t.sentence}\n\n${link}\n` };
}

/** The access-end reminder: one plain sentence with the days left and a date (neither is company data). */
export function accessEndMail(lang: MailLanguage, endDate: string, daysLeft: number): SystemMailText {
  const n = Math.max(0, Math.round(daysLeft));
  if (lang === 'ar') {
    const when = n === 1 ? 'غدًا' : n === 2 ? 'بعد يومين' : n >= 3 && n <= 10 ? `بعد ${n} أيام` : `بعد ${n} يومًا`;
    return { subject: 'اقتراب نهاية الوصول إلى MARSA Spot', text: `ينتهي وصولكم إلى MARSA Spot ${when}، في ${endDate}.\n` };
  }
  return { subject: 'Your MARSA Spot access is ending', text: `Your MARSA Spot access ends ${n === 1 ? 'tomorrow' : `in ${n} days`}, on ${endDate}.\n` };
}

/** A fake sender for tests: keeps what it was asked to send, sends nothing. `failNext` makes the next send throw (a refused mail server). */
export class FakeSystemMailer implements SystemMailer {
  readonly sent: { to: string; subject: string; text: string }[] = [];
  failNext = false;
  async send(to: string, subject: string, text: string): Promise<void> {
    if (this.failNext) { this.failNext = false; throw new Error('the fake mail server refused the message'); }
    this.sent.push({ to, subject, text });
  }
  /** The link in the last message sent to an address (the token is the last path part), or null. */
  linkTo(to: string): string | null {
    const m = [...this.sent].reverse().find((x) => x.to === to);
    return m?.text.match(/https?:\/\/\S+/)?.[0] ?? null;
  }
}

/** The address the links point at: the public web address of this installation. */
export function webOrigin(env: NodeJS.ProcessEnv = process.env): string {
  return (env.WEB_ORIGIN || `http://127.0.0.1:${env.WEB_PORT ?? 3110}`).replace(/\/+$/, '');
}
