import { createRequire } from 'node:module';
import 'reflect-metadata';
import { Module, type DynamicModule } from '@nestjs/common';
import { APP_GUARD, APP_INTERCEPTOR, NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { assertSafeAuthConfig } from '@marsa/access';
import type { Deps } from '@marsa/module-consistency';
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
import { SendController } from './modules/send/send.controller.ts';
import { SEND_JOB_MESSAGE, type SendJobMessage } from './modules/whatsapp/draft-approval.ts';
import { SettingsController } from './modules/settings/settings.controller.ts';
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

/** Every controller; apps/api/test/routes.unit.test.ts checks each route declares its permission. */
export const CONTROLLERS = [
  SystemController, AuthController, HomeController, ShipmentsController, DocumentsController, FindingsController, SettingsController, AuditController,
  RequirementsController, TeamController, CompanyDepartmentsController, CompanyAccountController, OperatorController, TriageController, LateController, TariffController, PeopleController, MailDropController, MailboxController, ImapMailboxController, SendController, LifecycleController,
  TrackingController, JobsController, SalesController, DepartmentController, TransportController, AccountsController, WhatsappController, TasksController, ModuleHomeController, InboxController, BookingsController, PortController, SanctionsController, RatesController, PurchaseController, InsightsController, AlexController, NoticesController, BillingController, OperatorBillingController, OnboardingController, DemoController, ExpectedDocumentsController,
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

export async function createApp(deps: Deps) {
  assertSafeAuthConfig();
  const app = await NestFactory.create<NestExpressApplication>(ApiModule.with(deps), { logger: ['error', 'warn', 'log'], rawBody: true });
  // The web server proxies browser calls; trust its X-Forwarded-For only from loopback (rate limits per client).
  app.set('trust proxy', 'loopback');
  app.enableCors({ origin: process.env.WEB_ORIGIN ?? 'http://localhost:3000', credentials: true });
  // A forwarded email arrives as JSON with the raw message in it: this one route takes a larger body than the default (everything else keeps the default limit).
  // (express is a dependency of @nestjs/platform-express, so it is found from there.)
  const expressJson = (createRequire(createRequire(import.meta.url).resolve('@nestjs/platform-express'))('express') as { json: (o: { limit: string }) => never }).json;
  const bigJson = expressJson({ limit: '30mb' }) as unknown as (a: unknown, b: unknown, c: unknown) => void;
  // A wrapper with another name: Nest skips its own body parsers when it finds a middleware called jsonParser.
  app.use('/webhooks/inbound-email', (req: unknown, res: unknown, next: unknown) => bigJson(req, res, next));
  app.enableShutdownHooks();
  return app;
}
