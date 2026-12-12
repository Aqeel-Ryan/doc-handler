import { CanActivate, ExecutionContext, Inject, Injectable } from '@nestjs/common';
import type { Response } from 'express';
import { rateLimit } from '@spot/db';
import { clientIp, type AuthedRequest } from './auth.guard.ts';
import { DEPS, type Deps } from './deps.ts';
import { Coded } from './errors.ts';

/**
 * Request limits, route by route (docs/records/HARDENING-LIMITS.md is the table). Runs after the sign-in check (AuthGuard is registered first), so a limit `per: 'user'` counts the
 * signed-in person; on a route without a session it counts the client address instead. The counter is the database one (@spot/db rateLimit: fixed windows shared by every instance).
 * A request over a limit gets 429 `rate_limited` with one plain sentence (en + ar in the web) and a Retry-After header; nothing it asked for is done.
 *
 * The routes are named `Controller.handler`, so no controller carries a decorator and a renamed handler fails apps/api/test/limits.db.test.ts by name.
 * SPOT_RATE_LIMIT_SCALE multiplies every max (tests and the browser stack sign in and ask far more often than a person: they raise it; production leaves it at 1).
 * Sign-in has its own, finer limits on failures (packages/access/src/signin-throttle.ts); the per-address ceiling here counts every attempt, right or wrong.
 */
export interface Limit { name: string; per: 'ip' | 'user'; max: number; windowMs: number }
const MIN = 60_000;
const signinPerIp = (): number => { const v = Number(process.env.SIGNIN_LIMIT_PER_10_MIN); return Number.isFinite(v) && v > 0 ? v : 60; };

export const LIMITS: Record<string, () => Limit[]> = {
  // without a session
  'AuthController.signIn': () => [{ name: 'signin', per: 'ip', max: signinPerIp(), windowMs: 10 * MIN }],
  'AuthController.mfa': () => [{ name: 'mfa', per: 'ip', max: 30, windowMs: 10 * MIN }],
  'AuthController.invite': () => [{ name: 'invite-view', per: 'ip', max: 60, windowMs: 10 * MIN }],
  // round 7.2: "Forgot password" asks per source here (the same limit whether the address has an account or not); per address it is limited inside the function, silently (packages/access/src/account-mail.ts)
  'AuthController.forgotPassword': () => [{ name: 'forgot-password', per: 'ip', max: 10, windowMs: 10 * MIN }],
  'AuthController.resetPassword': () => [{ name: 'reset-password', per: 'ip', max: 20, windowMs: 10 * MIN }],
  'AuthController.accept': () => [{ name: 'invite-accept', per: 'ip', max: 20, windowMs: 10 * MIN }],
  // a password or a code offered by someone signed in
  'TeamController.invite': () => [{ name: 'team-invite', per: 'user', max: 20, windowMs: 10 * MIN }],
  'TeamController.resetMfa': () => [{ name: 'team-mfa-reset', per: 'user', max: 10, windowMs: 10 * MIN }],
  'AuthController.password': () => [{ name: 'password-change', per: 'user', max: 10, windowMs: 10 * MIN }],
  'AuthController.mfaStart': () => [{ name: 'mfa-start', per: 'user', max: 10, windowMs: 10 * MIN }],
  'AuthController.mfaConfirm': () => [{ name: 'mfa-confirm', per: 'user', max: 10, windowMs: 10 * MIN }],
  'AuthController.mfaDisable': () => [{ name: 'mfa-disable', per: 'user', max: 10, windowMs: 10 * MIN }],
  // the model, and big bodies
  'AqeelController.ask': () => [{ name: 'aqeel-ask', per: 'user', max: 20, windowMs: MIN }, { name: 'aqeel-ask-hour', per: 'user', max: 300, windowMs: 60 * MIN }],
  'RfqsController.readImage': () => [{ name: 'read-image', per: 'user', max: 10, windowMs: 10 * MIN }],
  'SourcingController.paste': () => [{ name: 'reply-paste', per: 'user', max: 60, windowMs: 10 * MIN }],
  'SourcingController.reread': () => [{ name: 'reply-reread', per: 'user', max: 30, windowMs: 10 * MIN }],
  'RatesController.preview': () => [{ name: 'rates-upload', per: 'user', max: 30, windowMs: 10 * MIN }],
  'RatesController.create': () => [{ name: 'rates-upload', per: 'user', max: 30, windowMs: 10 * MIN }],
  'PartnersController.preview': () => [{ name: 'partners-import', per: 'user', max: 30, windowMs: 10 * MIN }],
  'PartnersController.import': () => [{ name: 'partners-import', per: 'user', max: 30, windowMs: 10 * MIN }],
  'SanctionsController.importFile': () => [{ name: 'sanctions-import', per: 'user', max: 10, windowMs: 60 * MIN }],
  // the Owner's dataset export (decision 47): builds the whole company's data, so three an hour
  'DatasetController.export': () => [{ name: 'dataset-export', per: 'user', max: 3, windowMs: 60 * MIN }],
  // approvals: a person asking or deciding (reads are not limited)
  'ApprovalsController.ask': () => [{ name: 'approval-ask', per: 'user', max: 60, windowMs: 10 * MIN }],
  'ApprovalsController.withdraw': () => [{ name: 'approval-withdraw', per: 'user', max: 60, windowMs: 10 * MIN }],
  'ApprovalsController.approve': () => [{ name: 'approval-decide', per: 'user', max: 60, windowMs: 10 * MIN }],
  'ApprovalsController.decline': () => [{ name: 'approval-decide', per: 'user', max: 60, windowMs: 10 * MIN }],
  // mail: sending (the mailbox also has its hourly cap) and connecting (each try reaches out to a mail server)
  'SendController.send': () => [{ name: 'send', per: 'user', max: 30, windowMs: 10 * MIN }],
  'SendController.markSent': () => [{ name: 'send-decide', per: 'user', max: 60, windowMs: 10 * MIN }],
  'SendController.release': () => [{ name: 'send-decide', per: 'user', max: 60, windowMs: 10 * MIN }],
  // the inbox (live from the provider): each read asks the provider, so reads are limited per person; each change is a click of a person
  'InboxController.mailboxes': () => [{ name: 'inbox-list', per: 'user', max: 120, windowMs: MIN }],
  'InboxController.folders': () => [{ name: 'inbox-list', per: 'user', max: 120, windowMs: MIN }],
  'InboxController.messages': () => [{ name: 'inbox-list', per: 'user', max: 120, windowMs: MIN }],
  'InboxController.message': () => [{ name: 'inbox-open', per: 'user', max: 240, windowMs: MIN }],
  // 3b: the open inbox asks "what changed" every 60 s and when the window gets focus: one tab is 1 a minute (plus focus events), two tabs 4 a minute is sized in, and 10 a minute leaves room for focus switching
  'InboxController.changes': () => [{ name: 'inbox-changes', per: 'user', max: 10, windowMs: MIN }],
  'InboxController.panel': () => [{ name: 'inbox-open', per: 'user', max: 240, windowMs: MIN }],
  'InboxController.bunch': () => [{ name: 'inbox-bunch', per: 'user', max: 60, windowMs: MIN }],
  'InboxController.work': () => [{ name: 'inbox-list', per: 'user', max: 120, windowMs: MIN }],
  'InboxController.rfqs': () => [{ name: 'inbox-list', per: 'user', max: 120, windowMs: MIN }],
  'InboxController.makeRfq': () => [{ name: 'inbox-make-rfq', per: 'user', max: 30, windowMs: 10 * MIN }],
  // round 4.3: the WhatsApp customer line. Meta's webhook (no session: counted by address; Meta delivers in bursts) and a person's chat presses
  'WhatsAppWebhookController.receive': () => [{ name: 'wa-webhook', per: 'ip', max: 600, windowMs: MIN }],
  'WhatsAppWebhookController.handshake': () => [{ name: 'wa-handshake', per: 'ip', max: 30, windowMs: 10 * MIN }],
  'ChatsController.chats': () => [{ name: 'inbox-list', per: 'user', max: 120, windowMs: MIN }],
  'ChatsController.chat': () => [{ name: 'inbox-open', per: 'user', max: 240, windowMs: MIN }],
  'ChatsController.reply': () => [{ name: 'wa-reply', per: 'user', max: 60, windowMs: 10 * MIN }],
  'ChatsController.makeRfq': () => [{ name: 'inbox-make-rfq', per: 'user', max: 30, windowMs: 10 * MIN }],
  'ChatsController.optIn': () => [{ name: 'inbox-change', per: 'user', max: 300, windowMs: 10 * MIN }],
  'ChatsController.contact': () => [{ name: 'inbox-change', per: 'user', max: 300, windowMs: 10 * MIN }],
  'ChatsController.notForUs': () => [{ name: 'inbox-change', per: 'user', max: 300, windowMs: 10 * MIN }],
  'ChatsController.notForUsUndo': () => [{ name: 'inbox-change', per: 'user', max: 300, windowMs: 10 * MIN }],
  'ChatsController.needDetails': () => [{ name: 'inbox-change', per: 'user', max: 300, windowMs: 10 * MIN }],
  'ChatsController.media': () => [{ name: 'inbox-attachment', per: 'user', max: 60, windowMs: MIN }],
  'ChatsController.readMedia': () => [{ name: 'read-image', per: 'user', max: 10, windowMs: 10 * MIN }],
  // round 4.4: the staff line's link code (a person's own; 10 minutes each) and the switches on the account page
  'MeWhatsAppController.code': () => [{ name: 'wa-link-code', per: 'user', max: 10, windowMs: 10 * MIN }],
  'MeWhatsAppController.alerts': () => [{ name: 'wa-alert-switch', per: 'user', max: 120, windowMs: 10 * MIN }],
  'InboxController.notForUs': () => [{ name: 'inbox-change', per: 'user', max: 300, windowMs: 10 * MIN }],
  'InboxController.notForUsUndo': () => [{ name: 'inbox-change', per: 'user', max: 300, windowMs: 10 * MIN }],
  'InboxController.thread': () => [{ name: 'inbox-open', per: 'user', max: 240, windowMs: MIN }],
  'InboxController.attachment': () => [{ name: 'inbox-attachment', per: 'user', max: 60, windowMs: MIN }],
  'InboxController.markRead': () => [{ name: 'inbox-change', per: 'user', max: 300, windowMs: 10 * MIN }],
  'InboxController.markUnread': () => [{ name: 'inbox-change', per: 'user', max: 300, windowMs: 10 * MIN }],
  'InboxController.flag': () => [{ name: 'inbox-change', per: 'user', max: 300, windowMs: 10 * MIN }],
  'InboxController.unflag': () => [{ name: 'inbox-change', per: 'user', max: 300, windowMs: 10 * MIN }],
  'InboxController.archive': () => [{ name: 'inbox-change', per: 'user', max: 300, windowMs: 10 * MIN }],
  // composing (step 3c): every route is a person's click. Sending has a modest limit of its own (the provider's own limits sit on top); drafts and files are limited so a loop cannot flood the provider
  'ComposeController.reply': () => [{ name: 'compose-start', per: 'user', max: 60, windowMs: 10 * MIN }],
  'ComposeController.replyAll': () => [{ name: 'compose-start', per: 'user', max: 60, windowMs: 10 * MIN }],
  'ComposeController.forward': () => [{ name: 'compose-start', per: 'user', max: 60, windowMs: 10 * MIN }],
  'ComposeController.newDraft': () => [{ name: 'compose-start', per: 'user', max: 60, windowMs: 10 * MIN }],
  'ComposeController.getDraft': () => [{ name: 'compose-draft', per: 'user', max: 300, windowMs: 10 * MIN }],
  'ComposeController.saveDraft': () => [{ name: 'compose-draft', per: 'user', max: 300, windowMs: 10 * MIN }],
  'ComposeController.deleteDraft': () => [{ name: 'compose-draft', per: 'user', max: 300, windowMs: 10 * MIN }],
  'ComposeController.attach': () => [{ name: 'compose-attach', per: 'user', max: 40, windowMs: 10 * MIN }],
  'ComposeController.detach': () => [{ name: 'compose-draft', per: 'user', max: 300, windowMs: 10 * MIN }],
  'ComposeController.send': () => [{ name: 'compose-send', per: 'user', max: 60, windowMs: 10 * MIN }],   // 60 (owner's answer, 5 Dec 2026; was 20)
  'ComposeController.sendNew': () => [{ name: 'compose-send', per: 'user', max: 20, windowMs: 10 * MIN }],
  // the person's own footer (step 3c part 2): reads and the live preview are limited per person; every change is a click
  'FooterController.get': () => [{ name: 'footer-read', per: 'user', max: 120, windowMs: MIN }],
  'FooterController.preview': () => [{ name: 'footer-preview', per: 'user', max: 120, windowMs: MIN }],
  'FooterController.put': () => [{ name: 'footer-change', per: 'user', max: 60, windowMs: 10 * MIN }],
  'FooterController.logo': () => [{ name: 'footer-logo', per: 'user', max: 20, windowMs: 10 * MIN }],
  'FooterController.removeLogo': () => [{ name: 'footer-change', per: 'user', max: 60, windowMs: 10 * MIN }],
  'FooterController.remove': () => [{ name: 'footer-change', per: 'user', max: 60, windowMs: 10 * MIN }],
  'SendController.refresh': () => [{ name: 'send-decide', per: 'user', max: 60, windowMs: 10 * MIN }],
  // the ask-once choices (step 3d): reading what is pending, and a person's answer
  'InboxController.linkRfq': () => [{ name: 'inbox-make-rfq', per: 'user', max: 30, windowMs: 10 * MIN }],
  'ChoicesController.pending': () => [{ name: 'choice-read', per: 'user', max: 120, windowMs: MIN }],
  'ChoicesController.mine': () => [{ name: 'choice-read', per: 'user', max: 120, windowMs: MIN }],
  'ChoicesController.change': () => [{ name: 'choice-change', per: 'user', max: 60, windowMs: 10 * MIN }],
  'ChoicesController.set': () => [{ name: 'choice-change', per: 'user', max: 60, windowMs: 10 * MIN }],
  'ComposeHintsController.hints': () => [{ name: 'inbox-list', per: 'user', max: 120, windowMs: MIN }],
  'NoticesController.list': () => [{ name: 'inbox-list', per: 'user', max: 120, windowMs: MIN }],
  'NoticesController.seen': () => [{ name: 'inbox-change', per: 'user', max: 300, windowMs: 10 * MIN }],
  'MailboxController.allowManage': () => [{ name: 'mailbox-oauth', per: 'user', max: 20, windowMs: 10 * MIN }],
  'MailboxController.revokeManage': () => [{ name: 'mailbox-oauth', per: 'user', max: 20, windowMs: 10 * MIN }],
  'MailboxController.imap': () => [{ name: 'mailbox-connect', per: 'user', max: 10, windowMs: 10 * MIN }],
  'MailboxController.start': () => [{ name: 'mailbox-oauth', per: 'user', max: 20, windowMs: 10 * MIN }],
  'MailboxController.callback': () => [{ name: 'mailbox-oauth-callback', per: 'user', max: 20, windowMs: 10 * MIN }],
};
export const RATE_LIMITED = 'Too many requests in a short time. Wait a few minutes, then try again.';

const scale = (): number => { const v = Number(process.env.SPOT_RATE_LIMIT_SCALE); return Number.isFinite(v) && v >= 1 ? v : 1; };

@Injectable()
export class RateLimitGuard implements CanActivate {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const limits = LIMITS[`${ctx.getClass().name}.${ctx.getHandler().name}`]?.();
    if (!limits) return true;
    const req = ctx.switchToHttp().getRequest<AuthedRequest>();
    const now = this.deps.now();
    for (const l of limits) {
      const who = l.per === 'user' && req.session ? `user:${req.session.id}` : `ip:${clientIp(req)}`;
      const n = await rateLimit.hit(this.deps.db, `route:${l.name}:${who}`, l.windowMs, now);
      if (n > l.max * scale()) {
        const retry = Math.max(1, Math.ceil((Math.floor(now.getTime() / l.windowMs) * l.windowMs + l.windowMs - now.getTime()) / 1000));
        ctx.switchToHttp().getResponse<Response>().setHeader('Retry-After', String(retry));
        throw new Coded(429, 'rate_limited', RATE_LIMITED, { retryAfterSeconds: retry });
      }
    }
    return true;
  }
}
