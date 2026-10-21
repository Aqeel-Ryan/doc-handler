import { BadRequestException, Controller, Get, Inject, Param, ParseUUIDPipe, Post, Req, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { withoutViewer, withTenant } from '@marsa/db';
import { ingestMail, parseMailFile } from '@marsa/mail';
import type { Deps } from '@marsa/module-consistency';
import { DEPS, type AuthedRequest } from './auth.ts';
import { Need } from './permissions.ts';
import { visibleShipment } from './visibility.ts';

/**
 * The manual route: drop an .eml or .msg on a shipment. Same rules as a connected mailbox: headers and
 * attachments only, the body is never stored; attachments go through the normal upload path; team
 * members whose verified address is on the mail are added to the shipment.
 */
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
    return withTenant(this.deps.db, req.tenantId, async (tx) => (await tx.query(
      `SELECT m.id, m.from_addr, m.to_addrs, m.cc_addrs, m.sent_at, m.subject, m.attachments, m.source, l.rule, l.matched_ref, l.linked_at
       FROM mail_link l JOIN mail_message m ON m.id = l.mail_id WHERE l.shipment_id = $1 ORDER BY coalesce(m.sent_at, l.linked_at) DESC`, [id])).rows);
  }
}
