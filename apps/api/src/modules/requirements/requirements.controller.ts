import { Controller, Get, Param } from '@nestjs/common';
import { lookupTariffLine } from '@marsa/module-requirements';
import { Need } from '../../common/permission.guard.ts';
import { InModule } from '../../common/module.guard.ts';

@InModule('customs')
@Controller()
export class RequirementsController {
  // "not found" is an answer from the tariff, not an error: always 200.
  @Need('shipment.view')
  @Get('customs-lookup/:code')
  customsLookup(@Param('code') code: string) {
    return lookupTariffLine(code);
  }
}
