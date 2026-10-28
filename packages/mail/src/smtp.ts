import net from 'node:net';
import tls from 'node:tls';
import nodemailer from 'nodemailer';
import { extraCa, MailProblem, PROBLEM_TEXT, type ImapLogin, type Security } from './imap.ts';
import { BlockedHost, isProduction, resolveGuarded } from './net-guard.ts';

/**
 * SMTP for IMAP mailboxes (nodemailer, MIT-0). TLS required: implicit TLS (465) or STARTTLS (587, and
 * the connection is refused if the server does not upgrade). Certificates are always checked against the
 * typed server name. Through the network guard, pinned to the checked address. No logging.
 *
 * This file only VERIFIES a sign-in (EHLO + AUTH, nothing sent). Sending lives in send-door.ts, which only
 * the "Send now" route imports.
 */

export interface SmtpEndpoint { host: string; port: number; security: Security }

export interface SmtpOptions { env?: NodeJS.ProcessEnv; ca?: string | null; timeoutMs?: number }

export async function smtpTransport(ep: SmtpEndpoint, login: ImapLogin, opts: SmtpOptions = {}) {
  let address: string;
  try { address = await resolveGuarded(ep.host, opts.env); } catch (e) {
    throw e instanceof BlockedHost && /private|not allowed/.test(e.message) ? new MailProblem('blocked', PROBLEM_TEXT.blocked) : new MailProblem('unreachable', e instanceof BlockedHost ? e.message : PROBLEM_TEXT.unreachable);
  }
  const host = ep.host.toLowerCase();
  const ca = isProduction(opts.env) ? null : (opts.ca ?? extraCa(opts.env));
  const t = opts.timeoutMs ?? 20_000;
  return nodemailer.createTransport({
    host: address, port: ep.port, secure: ep.security === 'tls', requireTLS: ep.security === 'starttls', ignoreTLS: false,
    servername: net.isIP(host) ? undefined : host,
    name: login.username.split('@')[1] || 'localhost',
    auth: { user: login.username, pass: login.password },
    tls: { minVersion: 'TLSv1.2', rejectUnauthorized: true, ...(ca ? { ca } : {}), checkServerIdentity: (_h: string, cert: tls.PeerCertificate) => tls.checkServerIdentity(host, cert) },
    connectionTimeout: t, greetingTimeout: t, socketTimeout: t * 3,
    logger: false, debug: false, disableFileAccess: true, disableUrlAccess: true,
  });
}

/** Maps nodemailer errors to plain words. Never passes the error text on (it can echo the conversation). */
export function smtpProblem(e: unknown): MailProblem {
  if (e instanceof MailProblem) return e;
  const err = e as { code?: string; responseCode?: number; message?: string; cause?: { code?: string } };
  const code = `${err.code ?? ''} ${err.cause?.code ?? ''} ${err.message ?? ''}`;
  if (err.code === 'EAUTH' || err.responseCode === 535 || err.responseCode === 534) return new MailProblem('auth', PROBLEM_TEXT.auth);
  if (/CERT|SELF_SIGNED|UNABLE_TO_VERIFY|UNABLE_TO_GET_ISSUER|ALTNAME|HOSTNAME/.test(code)) return new MailProblem('certificate', PROBLEM_TEXT.certificate);
  if (/ETLS|STARTTLS/i.test(code)) return new MailProblem('tls_required', PROBLEM_TEXT.tls_required);
  return new MailProblem('unreachable', PROBLEM_TEXT.unreachable);
}

/** Signs in to the SMTP server and signs out. Sends nothing. */
export async function smtpVerify(ep: SmtpEndpoint, login: ImapLogin, opts: SmtpOptions = {}): Promise<void> {
  const tr = await smtpTransport(ep, login, opts);
  try { await tr.verify(); } catch (e) { throw smtpProblem(e); } finally { tr.close(); }
}
