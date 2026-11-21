import { BadRequestException, ConflictException, Controller, Get, Inject, Param, ParseUUIDPipe, Post, Req, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { withoutViewer, withTenant } from '@marsa/db';
import { hashMessageId, ingestMail, linkedMail, messageKey, parseMailFile } from '@marsa/mail';
import { countRequest, QUOTA_HELD_MESSAGE } from '@marsa/module-workflow';
import type { Deps } from '@marsa/module-consistency';
import { DEPS, type AuthedRequest } from '../../common/auth.guard.ts';
import { Need } from '../../common/permission.guard.ts';
import { visibleShipment } from '../../common/visibility.ts';
import { InModule } from '../../common/module.guard.ts';

/**
 * The manual route: drop an .eml or .msg on a shipment. Same rules as a connected mailbox: headers and
 * attachments only, the body is never stored; attachments go through the normal upload path; team
 * members whose verified address is on the mail are added to the shipment.
 */
@InModule('inbox')
@Controller()
export class MailDropController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}

  @Need('document.upload')
  @Post('shipments/:id/mail')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 40 * 1024 * 1024 } }))
  async drop(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @UploadedFile() file: Express.Multer.File | undefined) {
    if (!file) throw new BadRequestException('Choose an .eml or .msg file.');
    if (!/\.(eml|msg)$/i.test(file.originalname)) throw new BadRequestException('Only .eml and .msg files can be dropped here.');
    await visibleShipment(this.deps, req, id);
    let mail;
    try {
      mail = await parseMailFile(file.originalname, new Uint8Array(file.buffer));
    } catch {
      throw new BadRequestException('MARSA could not read that email file.');
    }
    // The meter: a dropped email is one request, once. A held one (the trial or the plan's requests are used up) is not read.
    const v = await withTenant(this.deps.db, req.tenantId, (tx) => countRequest(tx, { kind: 'drop', dedupeKey: hashMessageId(messageKey(mail)), from: mail.from, subject: mail.subject }, this.deps.now()));
    if (!v.process) throw new ConflictException(QUOTA_HELD_MESSAGE);
    const r = await withoutViewer(() => ingestMail(this.deps, mail, {
      tenantId: req.tenantId, actor: req.actor, source: /\.msg$/i.test(file.originalname) ? 'msg' : 'eml', manualShipmentId: id,
    }));
    return {
      subject: mail.subject, already_linked: r.alreadyKnown && !r.attachments.length,
      attachments: r.attachments.map((a) => ({ filename: a.filename, outcome: a.outcome })),
      people_added: r.peopleAdded.length,
    };
  }

  /** Linked mails on a shipment: who, when, subject (never a body). */
  @Need('shipment.view')
  @Get('shipments/:id/mail')
  async list(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    await visibleShipment(this.deps, req, id);
    return withTenant(this.deps.db, req.tenantId, (tx) => linkedMail(tx, id));
  }
}
