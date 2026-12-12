import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { SAMPLE_NO_MAILBOX, SAMPLE_NO_WHATSAPP } from '@spot/kernel';
import { Coded } from './errors.ts';
import type { AuthedRequest } from './auth.guard.ts';

/**
 * SAMPLE MODE (round 7.5): the routes that would connect something real, or send mail to someone, are refused for a sample company with one plain sentence (403 `sample_company`): a real mailbox
 * (IMAP, Google, Microsoft: connecting, changing or removing one), a WhatsApp line, and invitations (an invitation is an email to an address the person typed). This is the plain answer; it is NOT the
 * protection: the database refuses a real mailbox or a WhatsApp connection for a sample company (migration 0079 triggers), and the ports themselves (mail doors, send door, WhatsApp send, model gateway) refuse
 * a sample company whatever a route says. Registered after AuthGuard; a request with no session is not its business. Reads are never refused here.
 */
const NO_CHANGE: Array<{ path: RegExp; text: string }> = [
  { path: /^\/mailboxes(\/.*)?$/, text: SAMPLE_NO_MAILBOX },
  { path: /^\/settings\/whatsapp(\/.*)?$/, text: SAMPLE_NO_WHATSAPP },
  { path: /^\/team\/invites(\/.*)?$/, text: 'This is a sample company: nothing is sent from it, so no one can be invited to it.' },
];
/** GET routes that start a mailbox sign-in with a real provider (they redirect to Google or Microsoft): refused too. */
const CHANGES_BY_GET = /^\/mailboxes\/(google|microsoft)\/(start|callback)$/;

export function sampleRefusal(method: string, path: string): string | null {
  const p = path.split('?')[0]!;
  const read = ['GET', 'HEAD', 'OPTIONS'].includes(method.toUpperCase());
  for (const r of NO_CHANGE) if (r.path.test(p) && (!read || CHANGES_BY_GET.test(p))) return r.text;
  return null;
}

@Injectable()
export class SampleGuard implements CanActivate {
  canActivate(ctx: ExecutionContext): boolean {
    const req = ctx.switchToHttp().getRequest<AuthedRequest>();
    if (!req.session?.sample) return true;
    const why = sampleRefusal(req.method, String(req.path ?? req.url));
    if (why) throw new Coded(403, 'sample_company', why);
    return true;
  }
}
