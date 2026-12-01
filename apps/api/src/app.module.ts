import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import 'reflect-metadata';
import { Module, type DynamicModule } from '@nestjs/common';
import { CodedErrorFilter } from './common/coded-errors.ts';
import { APP_GUARD, APP_INTERCEPTOR, NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { assertSafeAuthConfig } from '@marsa/access';
import type { Deps } from '@marsa/module-consistency';
import { obs, withContext } from '@marsa/platform';
import { AuthGuard, DEPS } from './common/auth.guard.ts';
import { PermissionGuard } from './common/permission.guard.ts';
import { PortController } from './modules/tracking/port.controller.ts';
import { BookingsController } from './modules/bookings/bookings.controller.ts';
import { InboxController } from './modules/inbox/inbox.controller.ts';
import { ModuleHomeController } from './modules/tasks/module-home.controller.ts';
import { TasksController } from './modules/tasks/tasks.controller.ts';
import { ModuleGuard } from './common/module.guard.ts';
import { ViewerInterceptor } from './common/visibility.ts';
import { AuditController } from './modules/audit/audit.controller.ts';
import { AuthController } from './modules/auth/auth.controller.ts';
import { DocumentsController } from './modules/documents/documents.controller.ts';
import { FindingsController } from './modules/findings/findings.controller.ts';
import { HomeController } from './modules/home/home.controller.ts';
import { MailDropController } from './modules/mail-drop/mail-drop.controller.ts';
import { JobsController } from './modules/jobs/jobs.controller.ts';
import { DepartmentController } from './modules/jobs/department.controller.ts';
import { SalesController } from './modules/jobs/sales.controller.ts';
import { AccountsController } from './modules/jobs/accounts.controller.ts';
import { TransportController } from './modules/jobs/transport.controller.ts';
import { LifecycleController } from './modules/lifecycle/lifecycle.controller.ts';
import { ImapMailboxController } from './modules/mailbox/imap-mailbox.controller.ts';
import { MailboxController } from './modules/mailbox/mailbox.controller.ts';
import { PeopleController } from './modules/people/people.controller.ts';
import { RequirementsController } from './modules/requirements/requirements.controller.ts';
import { CustomsCountryController } from './modules/jobs/customs-country.controller.ts';
import { PaymentsController } from './modules/jobs/payments.controller.ts';
import { CustomsAuditController } from './modules/jobs/customs-audit.controller.ts';
import { SendController } from './modules/send/send.controller.ts';
import { SEND_JOB_MESSAGE, type SendJobMessage } from './modules/whatsapp/draft-approval.ts';
import { SettingsController } from './modules/settings/settings.controller.ts';
import { EmailTemplatesController } from './modules/settings/email-templates.controller.ts';
import { ShipmentsController } from './modules/shipments/shipments.controller.ts';
import { SystemController } from './modules/system/system.controller.ts';
import { TeamController } from './modules/team/team.controller.ts';
import { CompanyDepartmentsController } from './modules/team/company-departments.controller.ts';
import { CompanyAccountController } from './modules/team/company-account.controller.ts';
import { TriageController } from './modules/jobs/triage.controller.ts';
import { LateController } from './modules/jobs/late.controller.ts';
import { TariffController } from './modules/jobs/tariff.controller.ts';
import { OperatorController } from './modules/operator/operator.controller.ts';
import { TrackingController } from './modules/tracking/tracking.controller.ts';
import { ExpectedDocumentsController } from './modules/documents/expected-documents.controller.ts';
import { FollowupsController } from './modules/documents/followups.controller.ts';
import { HubController } from './modules/hub/hub.controller.ts';
import { EntryController } from './modules/jobs/entry.controller.ts';
import { DemoController } from './modules/demo/demo.controller.ts';
import { OnboardingController } from './modules/home/onboarding.controller.ts';
import { BillingController } from './modules/home/billing.controller.ts';
import { OperatorBillingController } from './modules/operator/operator-billing.controller.ts';
import { NoticesController } from './modules/notices/notices.controller.ts';
import { AlexController } from './modules/alex/alex.controller.ts';
import { InsightsController } from './modules/home/insights.controller.ts';
import { PurchaseController } from './modules/jobs/purchase.controller.ts';
import { RatesController } from './modules/jobs/rates.controller.ts';
import { SanctionsController } from './modules/jobs/sanctions.controller.ts';
import { WhatsappController } from './modules/whatsapp/whatsapp.controller.ts';
import { trustProxySetting } from './trust-proxy.ts';

/** Every controller; apps/api/test/routes.unit.test.ts checks each route declares its permission. */
export const CONTROLLERS = [
  SystemController, AuthController, HomeController, ShipmentsController, DocumentsController, FindingsController, SettingsController, EmailTemplatesController, AuditController,
  RequirementsController, CustomsCountryController, PaymentsController, CustomsAuditController, TeamController, CompanyDepartmentsController, CompanyAccountController, OperatorController, TriageController, LateController, TariffController, PeopleController, MailDropController, MailboxController, ImapMailboxController, SendController, LifecycleController,
  TrackingController, JobsController, SalesController, DepartmentController, TransportController, AccountsController, WhatsappController, TasksController, ModuleHomeController, InboxController, BookingsController, PortController, SanctionsController, RatesController, PurchaseController, InsightsController, AlexController, NoticesController, BillingController, OperatorBillingController, OnboardingController, DemoController, ExpectedDocumentsController, FollowupsController, HubController, EntryController,
];

@Module({})
class ApiModule {
  static with(deps: Deps): DynamicModule {
    return {
      module: ApiModule,
      controllers: CONTROLLERS,
      providers: [{ provide: DEPS, useValue: deps }, SendController, { provide: SEND_JOB_MESSAGE, useFactory: (c: SendController): SendJobMessage => (req, id, body) => c.sendJobMessage(req, id, body), inject: [SendController] }, { provide: APP_GUARD, useClass: AuthGuard }, { provide: APP_GUARD, useClass: PermissionGuard }, { provide: APP_GUARD, useClass: ModuleGuard }, { provide: APP_INTERCEPTOR, useClass: ViewerInterceptor }],
    };
  }
}

/** Collapses ids and tokens in a path so the log line never carries one: /invites/9f2c… becomes /invites/:id. */
export const logPath = (p: string): string => p.split('?')[0]!.replace(/\/[0-9a-f]{8}-[0-9a-f-]{27,}/gi, '/:id').replace(/\/[A-Za-z0-9_-]{24,}/g, '/:token').replace(/\/\d{4,}/g, '/:n');
function requestObservability(req: { method: string; originalUrl?: string; url: string; headers: Record<string, string | string[] | undefined>; tenantId?: string }, res: { setHeader(k: string, v: string): void; statusCode: number; on(e: 'finish', f: () => void): void }, next: () => void) {
  const given = String(req.headers['x-request-id'] ?? '');
  const requestId = /^[A-Za-z0-9._-]{8,64}$/.test(given) ? given : randomUUID();
  res.setHeader('X-Request-Id', requestId);
  // The API serves JSON and files, never pages: nothing may sniff, frame or cache a response (a document or a person's data must not sit in a shared cache).
  res.setHeader('X-Content-Type-Options', 'nosniff'); res.setHeader('Content-Security-Policy', "frame-ancestors 'none'"); res.setHeader('Cache-Control', 'no-store'); res.setHeader('Referrer-Policy', 'no-referrer');
  const t0 = performance.now();
  withContext({ requestId }, () => {
    res.on('finish', () => withContext({ requestId, tenantId: req.tenantId ?? null }, () => obs().log(res.statusCode >= 500 ? 'error' : 'info', 'request', { method: req.method, path: logPath(req.originalUrl ?? req.url), status: res.statusCode, ms: Math.round(performance.now() - t0) })));
    next();
  });
}

export async function createApp(deps: Deps) {
  assertSafeAuthConfig();
  const app = await NestFactory.create<NestExpressApplication>(ApiModule.with(deps), { logger: ['error', 'warn', 'log'], rawBody: true });
  // The web server proxies browser calls; trust its X-Forwarded-For only from loopback, or the hops TRUST_PROXY names on Cloud Run (rate limits per client).
  app.set('trust proxy', trustProxySetting(process.env.TRUST_PROXY));
  app.useGlobalFilters(new CodedErrorFilter());   // message codes beside the English (D-63)
  app.disable('x-powered-by');   // do not announce the framework
  app.enableCors({ origin: process.env.WEB_ORIGIN ?? 'http://localhost:3000', credentials: true });
  // A forwarded email arrives as JSON with the raw message in it: this one route takes a larger body than the default (everything else keeps the default limit).
  // (express is a dependency of @nestjs/platform-express, so it is found from there.)
  const expressJson = (createRequire(createRequire(import.meta.url).resolve('@nestjs/platform-express'))('express') as { json: (o: { limit: string }) => never }).json;
  const bigJson = expressJson({ limit: '30mb' }) as unknown as (a: unknown, b: unknown, c: unknown) => void;
  // A wrapper with another name: Nest skips its own body parsers when it finds a middleware called jsonParser.
  app.use('/webhooks/inbound-email', (req: unknown, res: unknown, next: unknown) => bigJson(req, res, next));
  // One request id per call (the caller's X-Request-Id when it is a plain token, else a new one), returned in the response and on every log line made while it runs; one line per request when it ends.
  app.use(requestObservability);
  app.enableShutdownHooks();
  return app;
}
