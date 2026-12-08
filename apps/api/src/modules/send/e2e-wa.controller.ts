import { Controller, Get, HttpCode, Post } from '@nestjs/common';
import { fakeWhatsApp } from './wa-door.ts';

/** The browser-test stack only (E2E_FAKE_WHATSAPP=1, never in production): what the fake WhatsApp door was given. Signed-in like every other route; it reads memory and never sends. */
@Controller('__e2e/wa-outbox')
export class E2eWhatsAppController {
  @Get() outbox() {
    return { messages: fakeWhatsApp.sent.map((s) => ({ wamid: s.wamid, kind: s.message.kind, to: s.message.to, text: s.message.kind === 'template' ? null : s.message.text, template: s.message.kind === 'template' ? s.message.name : null, buttons: s.message.kind === 'buttons' ? s.message.buttons : [], document: s.message.kind !== 'text' && s.message.document ? s.message.document.filename : null })) };
  }
  @Post('clear') @HttpCode(200) clear() { fakeWhatsApp.sent.length = 0; return { ok: true }; }
}
