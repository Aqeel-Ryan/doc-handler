import { PROBLEM_TEXT, MailProblem, type ImapEndpoint, type ImapLogin } from './imap.ts';
import type { MailboxRow } from './mailbox-core.ts';
import { decryptJson } from './secret.ts';

/** An IMAP/SMTP mailbox row and how to reach it. The password is opened here only, bound to the row address. */
export interface ImapMailboxRow extends MailboxRow {
  imap_host: string; imap_port: number; imap_security: 'tls' | 'starttls'; smtp_host: string; smtp_port: number; smtp_security: 'tls' | 'starttls';
  username: string; password_ciphertext: string | null; preset: string | null; save_sent_copy: boolean; sent_folder: string | null;
}

export const imapEndpoint = (mb: Pick<ImapMailboxRow, 'imap_host' | 'imap_port' | 'imap_security'>): ImapEndpoint => ({ host: mb.imap_host, port: mb.imap_port, security: mb.imap_security });
export const smtpEndpoint = (mb: Pick<ImapMailboxRow, 'smtp_host' | 'smtp_port' | 'smtp_security'>): ImapEndpoint => ({ host: mb.smtp_host, port: mb.smtp_port, security: mb.smtp_security });

export const passwordBind = (mailboxId: string) => `mailbox.password:${mailboxId}`;

export function imapLogin(mb: Pick<ImapMailboxRow, 'id' | 'username' | 'password_ciphertext'>): ImapLogin {
  if (!mb.password_ciphertext) throw new MailProblem('auth', PROBLEM_TEXT.auth);
  return { username: mb.username, password: decryptJson<{ password: string }>(mb.password_ciphertext, passwordBind(mb.id)).password };
}
