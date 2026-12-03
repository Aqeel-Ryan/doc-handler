import { Controller, Get } from '@nestjs/common';
import { Public } from '../../common/auth.guard.ts';

@Controller()
export class HealthController {
  @Public()
  @Get('health')
  health() { return { ok: true }; }
}
