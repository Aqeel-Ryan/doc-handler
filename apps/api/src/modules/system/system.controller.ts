import { Controller, Get } from '@nestjs/common';
import { Public } from '../../common/permission.guard.ts';
import { openApiDocument } from '../../openapi.ts';
import { Core } from '../../common/module.guard.ts';

@Core()
@Controller()
export class SystemController {
  @Public()
  @Get('health') health() {
    return { ok: true };
  }
  @Public()
  @Get('openapi.json') async openapi() {
    // Imported here, not at the top: the module list imports this controller.
    const { CONTROLLERS } = await import('../../app.module.ts');
    return openApiDocument(CONTROLLERS);
  }
}
