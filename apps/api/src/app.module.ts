import 'reflect-metadata';
import { Module } from '@nestjs/common';
import { APP_GUARD, NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AuthGuard } from './common/auth.guard.ts';
import { AccessGuard } from './common/access.guard.ts';
import { SampleGuard } from './common/sample.guard.ts';
import { OperatorController } from './modules/operator/operator.controller.ts';
import { RateLimitGuard } from './common/rate-limit.guard.ts';
import { DEPS, type Deps } from './common/deps.ts';
import { CodedErrorFilter } from './common/errors.ts';
import { AuthController } from './modules/auth/auth.controller.ts';
import { MailboxController } from './modules/mailbox/mailbox.controller.ts';
import { RfqsController } from './modules/rfqs/rfqs.controller.ts';
import { AssignmentRulesController, SettingsController } from './modules/settings/settings.controller.ts';
import { CustomersController } from './modules/customers/customers.controller.ts';
import { PlacesController, RfqPlacesController } from './modules/places/places.controller.ts';
import { LearningController, RfqSuggestionsController } from './modules/learning/learning.controller.ts';
import { PartnersController } from './modules/partners/partners.controller.ts';
import { SourcingController } from './modules/sourcing/sourcing.controller.ts';
import { CompareController, MarginRulesController } from './modules/compare/compare.controller.ts';
import { AlertsController } from './modules/alerts/alerts.controller.ts';
import { AuditController } from './modules/system/audit.controller.ts';
import { HealthController } from './modules/system/health.controller.ts';
import { TeamController } from './modules/team/team.controller.ts';
import { EmailTemplatesController, QuotationController } from './modules/quotation/quotation.controller.ts';
import { ReviewController } from './modules/review/review.controller.ts';
import { SendController } from './modules/send/send.controller.ts';
import { ReportsController } from './modules/reports/reports.controller.ts';
import { DatasetController } from './modules/dataset/dataset.controller.ts';
import { ApprovalsController } from './modules/approvals/approvals.controller.ts';
import { E2eOutboxController } from './modules/send/e2e-outbox.controller.ts';
import { fakeSendEnabled } from './modules/send/doors.ts';
import { SanctionsController } from './modules/sanctions/sanctions.controller.ts';
import { TariffController } from './modules/tariff/tariff.controller.ts';
import { RatesController } from './modules/rates/rates.controller.ts';
import { FxController } from './modules/fx/fx.controller.ts';
import { IMPORT_PATH, importBodyParser } from './modules/sanctions/import-body.ts';
import { RATES_UPLOAD_MOUNT, ratesUploadBodyParser } from './modules/rates/upload-body.ts';
import { READ_IMAGE_MOUNT, readImageBodyParser } from './modules/rfqs/read-image-body.ts';
import { AnswersController } from './modules/answers/answers.controller.ts';
import { OutcomeController } from './modules/outcome/outcome.controller.ts';
import { ArchiveController } from './modules/archive/archive.controller.ts';

import { AqeelController } from './modules/aqeel/aqeel.controller.ts';
import { InboxController } from './modules/inbox/inbox.controller.ts';
import { ComposeController } from './modules/inbox/compose.controller.ts';
import { ComposeHintsController, NoticesController } from './modules/inbox/notices.controller.ts';
import { FooterController } from './modules/footer/footer.controller.ts';
import { ChoicesController } from './modules/choices/choices.controller.ts';
import { BookingController } from './modules/booking/booking.controller.ts';
import { ProtectionDocumentController } from './modules/booking/protection-document.controller.ts';
import { DOCUMENT_PATH, protectionDocumentBodyParser } from './modules/booking/document-body.ts';
import { ColleagueController } from './modules/colleague/colleague.controller.ts';
import { CustomerMarginsController, DefaultMarginController } from './modules/quotation/margins.controller.ts';
import { LclDigestController } from './modules/choices/lcl-digest.controller.ts';
import { LOGO_PATH, footerLogoBodyParser } from './modules/footer/footer-body.ts';
import { ATTACH_PATH, composeAttachBodyParser } from './modules/inbox/compose-body.ts';
import { E2eInboxController, E2eMicrosoftController, fakeInboxEnabled } from './modules/inbox/fake-inbox.ts';
import { viaMiddleware } from '@spot/kernel';
import { ChatsController } from './modules/inbox/chats.controller.ts';
import { WhatsAppWebhookController } from './modules/whatsapp/webhook.controller.ts';
import { WA_WEBHOOK_PATH, waWebhookBodyParser } from './modules/whatsapp/webhook-body.ts';
import { WhatsAppLineController } from './modules/settings/whatsapp-line.controller.ts';
import { MeWhatsAppController } from './modules/staff-line/me-whatsapp.controller.ts';
import { StaffLineService } from './modules/staff-line/staff-line.service.ts';

import { securityHeaders } from './common/security-headers.ts';

export const CONTROLLERS = [DefaultMarginController, CustomerMarginsController, BookingController, ProtectionDocumentController, ReviewController, InboxController, ComposeController, NoticesController, ComposeHintsController, FooterController, ChoicesController, LclDigestController, ColleagueController, AqeelController, HealthController, AuthController, TeamController, MailboxController, SettingsController, AssignmentRulesController, CustomersController, PlacesController, RfqPlacesController, LearningController, RfqSuggestionsController, RfqsController, PartnersController, SourcingController, CompareController, MarginRulesController, TariffController, RatesController, FxController, SanctionsController, QuotationController, EmailTemplatesController, ApprovalsController, SendController, ReportsController, DatasetController, AlertsController, OutcomeController, ArchiveController, ...(fakeSendEnabled() ? [E2eOutboxController] : []), ...(fakeInboxEnabled() ? [E2eInboxController, E2eMicrosoftController] : []), AuditController, AnswersController, ChatsController, WhatsAppWebhookController, WhatsAppLineController, MeWhatsAppController];

export async function createApp(deps: Deps, extraControllers: (new (...args: never[]) => object)[] = []): Promise<NestExpressApplication> {
  @Module({
    // the operator console's routes exist only when the operator's database connection does (round 7.1: apps/api/src/modules/operator); they are not in CONTROLLERS so the company walks stay what they were
    controllers: [...CONTROLLERS, ...(deps.operatorDb ? [OperatorController] : []), ...extraControllers] as never[],
    // AuthGuard first: the limits count the signed-in person (common/rate-limit.guard.ts)
    providers: [{ provide: DEPS, useValue: deps }, StaffLineService, { provide: APP_GUARD, useClass: AuthGuard }, { provide: APP_GUARD, useClass: AccessGuard }, { provide: APP_GUARD, useClass: SampleGuard }, { provide: APP_GUARD, useClass: RateLimitGuard }],   // StaffLineService: the staff line's answers (round 4.4), used by the WhatsApp webhook
  })
  class AppModule {}
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { logger: process.env.SPOT_API_LOG === '1' || process.env.NODE_ENV !== 'test' ? ['error', 'warn'] : false });
  app.set('trust proxy', 'loopback');
  app.disable('x-powered-by');   // S5 (round 5.4)
  app.getHttpAdapter().getInstance().use(securityHeaders);
  app.useGlobalFilters(new CodedErrorFilter());
  app.getHttpAdapter().getInstance().use(IMPORT_PATH, importBodyParser); // reads a body of up to 28 MB for the sanctions import only; every other route keeps the 1 MB limit
  app.getHttpAdapter().getInstance().use(RATES_UPLOAD_MOUNT, ratesUploadBodyParser); // up to 14.5 MB for the rate-sheet upload (an .xlsx as base64); every other route keeps the 1 MB limit
  app.getHttpAdapter().getInstance().use(READ_IMAGE_MOUNT, readImageBodyParser); // up to 35 MB for "Read an image" on the New RFQ page (images as base64); every other route keeps the 1 MB limit
  app.getHttpAdapter().getInstance().use(ATTACH_PATH, composeAttachBodyParser); // up to 28 MB for a file added to a draft (base64 inside JSON); every other route keeps the 1 MB limit
  app.getHttpAdapter().getInstance().use(LOGO_PATH, footerLogoBodyParser); // up to 7.2 MB for the footer's logo upload (5 MB as base64; shrunk on arrival); every other route keeps the 1 MB limit
  app.getHttpAdapter().getInstance().use(DOCUMENT_PATH, protectionDocumentBodyParser); // up to 14.5 MB for the Owner's partner protection document (a PDF of 10 MB as base64); every other route keeps the 1 MB limit
  app.getHttpAdapter().getInstance().use(WA_WEBHOOK_PATH, waWebhookBodyParser); // round 4.3: Meta's webhook keeps its RAW bytes for the signature check (up to 3 MB); every other route keeps the 1 MB limit
  app.useBodyParser('json', { limit: '1mb' });
  app.getHttpAdapter().getInstance().use(viaMiddleware);   // after the body parsers: the review log's `via` marker (packages/kernel/src/via.ts) covers everything the handler and the services do
  return app;
}
