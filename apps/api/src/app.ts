import 'reflect-metadata';
import { Module, type DynamicModule } from '@nestjs/common';
import { APP_GUARD, APP_INTERCEPTOR, NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { assertSafeAuthConfig } from '@marsa/access';
import type { Deps } from '@marsa/module-consistency';
import { AuthGuard, DEPS } from './auth.ts';
import { AuthController } from './auth-controller.ts';
import { PermissionGuard } from './permissions.ts';
import { LifecycleController } from './lifecycle.ts';
import { MailDropController } from './mail.ts';
import { ImapMailboxController } from './imap-mailbox.ts';
import { MailboxController } from './mailbox.ts';
import { PeopleController } from './people.ts';
import { SendController } from './send.ts';
import { TeamController } from './team.ts';
import { ViewerInterceptor } from './visibility.ts';
import { ConsistencyController, RequirementsController, SystemController } from './controllers.ts';

/** Every controller; apps/api/test/routes.unit.test.ts checks each route declares its permission. */
export const CONTROLLERS = [SystemController, AuthController, ConsistencyController, RequirementsController, TeamController, PeopleController, MailDropController, MailboxController, ImapMailboxController, SendController, LifecycleController];

@Module({})
class ApiModule {
  static with(deps: Deps): DynamicModule {
    return {
      module: ApiModule,
      controllers: CONTROLLERS,
      providers: [{ provide: DEPS, useValue: deps }, { provide: APP_GUARD, useClass: AuthGuard }, { provide: APP_GUARD, useClass: PermissionGuard }, { provide: APP_INTERCEPTOR, useClass: ViewerInterceptor }],
    };
  }
}

export async function createApp(deps: Deps) {
  assertSafeAuthConfig();
  const app = await NestFactory.create<NestExpressApplication>(ApiModule.with(deps), { logger: ['error', 'warn', 'log'] });
  // The web server proxies browser calls; trust its X-Forwarded-For only from loopback (rate limits per client).
  app.set('trust proxy', 'loopback');
  app.enableCors({ origin: process.env.WEB_ORIGIN ?? 'http://localhost:3000', credentials: true });
  app.enableShutdownHooks();
  return app;
}
