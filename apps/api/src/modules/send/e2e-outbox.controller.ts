import { Controller, Delete, Get, HttpCode } from '@nestjs/common';
import { Public } from '../../common/auth.guard.ts';
import { notFound } from '../../common/errors.ts';
import { fakeOutbox, fakeSendEnabled } from './doors.ts';

/** The mail the FAKE door kept, for the browser tests. Registered ONLY when E2E_FAKE_SEND=1 and NODE_ENV is not production (app.module.ts); it answers 404 otherwise as well. */
@Controller('__e2e')
export class E2eOutboxController {
  @Public() @Get('outbox') outbox() { if (!fakeSendEnabled()) throw notFound(); return { mails: fakeOutbox.mails }; }
  @Public() @Delete('outbox') @HttpCode(200) clear() { if (!fakeSendEnabled()) throw notFound(); fakeOutbox.mails.length = 0; return { ok: true }; }
}
