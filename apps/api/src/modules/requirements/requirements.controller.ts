import { Controller, Get, Param } from '@nestjs/common';
import { LEGACY_EDITION_NAME, LEGACY_RATE_NOTE, lookupTariffLine } from '@marsa/module-requirements';
import { Need } from '../../common/permission.guard.ts';
import { InModule } from '../../common/module.guard.ts';

@InModule('customs')
@Controller()
export class RequirementsController {
  // "not found" is an answer from the tariff, not an error: always 200.
  @Need('shipment.view')
  @Get('customs-lookup/:code')
  customsLookup(@Param('code') code: string) {
    // This lookup is the bundled tariff: one edition of unknown source. Per-country editions are read through customs/tariff/:country/:code.
    const r = lookupTariffLine(code);
    return { ...r, edition: LEGACY_EDITION_NAME, rate_note: r.status === 'found' ? LEGACY_RATE_NOTE : null };
  }
}
