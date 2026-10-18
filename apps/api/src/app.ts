import 'reflect-metadata';
import { Module, type DynamicModule } from '@nestjs/common';
import { APP_GUARD, NestFactory } from '@nestjs/core';
import type { Deps } from '@marsa/module-consistency';
import { TokenGuard } from './auth.ts';
import { ConsistencyController, DEPS, RequirementsController, SystemController } from './controllers.ts';

@Module({})
class ApiModule {
  static with(deps: Deps): DynamicModule {
    return {
      module: ApiModule,
      controllers: [SystemController, ConsistencyController, RequirementsController],
      providers: [{ provide: DEPS, useValue: deps }, { provide: APP_GUARD, useClass: TokenGuard }],
    };
  }
}

export async function createApp(deps: Deps) {
  const app = await NestFactory.create(ApiModule.with(deps), { logger: ['error', 'warn', 'log'] });
  app.enableCors({ origin: process.env.WEB_ORIGIN ?? 'http://localhost:3000' });
  app.enableShutdownHooks();
  return app;
}
