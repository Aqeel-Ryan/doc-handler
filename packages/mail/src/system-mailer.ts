import nodemailer from 'nodemailer';
import { FakeSystemMailer, type SystemMailer } from '@spot/kernel';

/**
 * The SYSTEM SENDER (round 7.2, decision 75): MARSA's own account mail (sign-up link, password-reset link, access-end reminder), sent from one address of MARSA's own, configured in .env.
 * It is not the mail of an RFQ or a quotation: it has no mailbox of a company, no attachments and no HTML, and nothing in it is company data (the texts are fixed in @spot/kernel system-mail.ts).
 * Exported as '@spot/mail/system' only; the Send route never imports it and it never imports the send door (apps/api/test/no-auto-send.unit.test.ts checks both).
 *
 * .env:  SYSTEM_MAIL_FROM  (the sending address, for example "MARSA Spot <no-reply@yourdomain.com>")
 *        SYSTEM_MAIL_SMTP_URL  (smtps://user:password@smtp.host:465 for implicit TLS, or smtp://user:password@smtp.host:587 which REQUIRES STARTTLS; user and password are URL-encoded)
 * The URL carries the password: it is never printed, logged or put in an error. Certificates are always checked (TLS 1.2 or later).
 * Without both values there is no system sender (systemMailerFromEnv returns null) and the product says so instead of pretending.
 */
export class SmtpSystemMailer implements SystemMailer {
  constructor(private readonly from: string, private readonly smtpUrl: string, private readonly timeoutMs = 20_000) {}

  async send(to: string, subject: string, text: string): Promise<void> {
    const u = new URL(this.smtpUrl);
    const implicit = u.protocol === 'smtps:';
    const tr = nodemailer.createTransport({
      host: u.hostname, port: u.port ? Number(u.port) : implicit ? 465 : 587, secure: implicit, requireTLS: !implicit, ignoreTLS: false,
      auth: u.username ? { user: decodeURIComponent(u.username), pass: decodeURIComponent(u.password) } : undefined,
      tls: { minVersion: 'TLSv1.2', rejectUnauthorized: true },
      connectionTimeout: this.timeoutMs, greetingTimeout: this.timeoutMs, socketTimeout: this.timeoutMs * 2,
      logger: false, debug: false, disableFileAccess: true, disableUrlAccess: true,
    });
    try {
      const info = await tr.sendMail({ from: this.from, to, subject, text });
      if (!info.accepted?.length) throw new Error('no recipient accepted');
    } catch (e) {
      // never pass the server's words on (they can echo the login)
      const code = (e as { code?: string }).code;
      throw new Error(`the system mail was not sent${code ? ` (${code})` : ''}`);
    } finally {
      tr.close();
    }
  }
}

/** True when the .env holds a sender (both values). */
export function systemMailConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  return !!(env.SYSTEM_MAIL_FROM?.trim() && env.SYSTEM_MAIL_SMTP_URL?.trim()) || env.SYSTEM_MAIL_FAKE === '1';
}

/** The sender the .env describes, or null when none is set up. SYSTEM_MAIL_FAKE=1 (a development setting that keeps messages in memory and sends nothing) is refused in production. */
export function systemMailerFromEnv(env: NodeJS.ProcessEnv = process.env): SystemMailer | null {
  if (env.SYSTEM_MAIL_FAKE === '1') {
    if ((env.NODE_ENV ?? '').trim().toLowerCase() === 'production') throw new Error('SYSTEM_MAIL_FAKE is a test setting and is refused in production');
    return new FakeSystemMailer();
  }
  const from = env.SYSTEM_MAIL_FROM?.trim(), url = env.SYSTEM_MAIL_SMTP_URL?.trim();
  if (!from || !url) return null;
  let u: URL;
  try { u = new URL(url); } catch { throw new Error('SYSTEM_MAIL_SMTP_URL is not a valid address (expected smtps://user:password@host:465 or smtp://user:password@host:587)'); }
  if (u.protocol !== 'smtps:' && u.protocol !== 'smtp:') throw new Error('SYSTEM_MAIL_SMTP_URL must start with smtps:// or smtp://');
  return new SmtpSystemMailer(from, url);
}
