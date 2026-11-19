import { Controller, Get } from '@nestjs/common';
import { Public } from '../../common/permission.guard.ts';
import { openApiDocument } from '../../openapi.ts';
import { Platform } from '../../common/module.guard.ts';

@Platform()
@Controller()
export class SystemController {
  @Public()
  @Get('health') health() {
    return { ok: true };
  }
  @Public()
  @Get('openapi.json') openapi() {
    return openApiDocument();
  }
}
