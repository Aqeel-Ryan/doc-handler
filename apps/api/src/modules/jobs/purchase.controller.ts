import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, HttpCode, Inject, NotFoundException, Param, ParseIntPipe, ParseUUIDPipe, Post, Put, Query, Req, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { z } from 'zod';
import { withoutViewer, withTenant } from '@marsa/db';
import { ApprovalError, ApprovalGate, pgApprovalStore } from '@marsa/kernel';
import type { Deps } from '@marsa/module-consistency';
import { billLateCost, confirmSupplierBank, decideFinding, getSupplierBank, addSupplierContact, chooseRequestRecipients, confirmBankFromInvoice, listSuppliers, removeSupplierContact, invoicesFromDocuments, assignInvoice, checkInvoice, CATEGORIES, decideLine, getPurchaseInvoice, guessCategory, listPurchaseInvoices, parseCsv, parseInvoiceCsv, postInvoice, postingHash, recordPurchaseInvoice, SUPPLIER_KINDS, sanctions, WorkflowError } from '@marsa/module-workflow';
import { DEPS, type AuthedRequest } from '../../common/auth.guard.ts';
import { InModule } from '../../common/module.guard.ts';
import { messagesOnly, parse, workflowHttpError } from '../../common/http.ts';
import { Need, recordDenial } from '../../common/permission.guard.ts';

const Line = z.object({ description: z.string().trim().min(1).max(300), category: z.enum(CATEGORIES).optional(), amount: z.number().finite().min(-1e12).max(1e12), tax_amount: z.number().finite().min(0).max(1e12).optional(), qty: z.number().finite().min(0).max(1e9).nullish(), unit_price: z.number().finite().min(-1e12).max(1e12).nullish(), basis: z.string().trim().max(60).nullish(), vat_percent: z.number().finite().min(0).max(100).nullish(), government_fee: z.boolean().optional() }).strict();
const Body_ = z.object({
  supplier_kind: z.enum(SUPPLIER_KINDS), supplier_name: z.string().trim().min(2).max(200), partner_id: z.string().uuid().nullish(), invoice_no: z.string().trim().min(1).max(80), invoice_date: z.string().max(10).nullish(),
  currency: z.string().trim().length(3), lines: z.array(Line).min(1).max(200),
  seller_vat_no: z.string().trim().max(40).nullish(), seller_country: z.string().trim().length(2).nullish(), stated_total: z.number().finite().min(0).max(1e12).nullish(), stated_vat: z.number().finite().min(0).max(1e12).nullish(), qr_payload: z.string().max(4000).nullish(),
  bank: z.object({ holder: z.string().max(120).nullish(), iban: z.string().max(60).nullish(), account: z.string().max(60).nullish(), bank: z.string().max(120).nullish(), swift: z.string().max(20).nullish() }).strict().nullish(),
  refs: z.object({ declaration_no: z.string().max(60).nullish(), supplier_job_no: z.string().max(60).nullish(), job_reference: z.string().max(60).nullish(), bl_no: z.string().max(60).nullish(), booking_no: z.string().max(60).nullish(), container_no: z.string().max(20).nullish() }).strict().default({}),
}).strict();

/**
 * Purchase invoices (Phase 8): recorded, matched to the file by reference, compared line by line with what was agreed, differences made into tasks, and posted to the job's ledger
 * only by a person through the ApprovalGate. Accounts, Owners and Managers. Nothing is sent to anyone from here.
 */
@InModule('accounts')
@Controller()
export class PurchaseController {
  constructor(@Inject(DEPS) private readonly deps: Deps) {}
  private async accountsOnly(req: AuthedRequest) {
    const s = req.session;
    if (!s || !(s.functions.includes('accounts') || ['owner', 'manager', 'finance'].includes(s.role))) { await recordDenial(this.deps, req, 'job.view', { reason: 'not_accounts' }); throw new ForbiddenException('Accounts handles supplier invoices.'); }
  }
  private run<T>(req: AuthedRequest, fn: Parameters<typeof withTenant<T>>[2]) { return withoutViewer(() => withTenant(this.deps.db, req.tenantId, fn)).catch(workflowHttpError); }

  @Need('job.view')
  @Get('invoices/purchase')
  async list(@Req() req: AuthedRequest, @Query('status') status?: string, @Query('job') job?: string) {
    await this.accountsOnly(req);
    return this.run(req, (tx) => listPurchaseInvoices(tx, { status: ['received', 'checked', 'posted', 'rejected'].includes(status ?? '') ? status : undefined, jobId: job && /^[0-9a-f-]{36}$/i.test(job) ? job : undefined }));
  }

  @Need('job.view')
  @Get('invoices/purchase/:id')
  async one(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    await this.accountsOnly(req);
    const inv = await this.run(req, async (tx) => { const i = await getPurchaseInvoice(tx, id); return i ? { ...i, content_hash: await postingHash(tx, id) } : null; });
    if (!inv) throw new NotFoundException('Not found.');
    return inv;
  }

  /** Supplier invoices that came by email and could not be used (unreadable, lines that do not add up, a duplicate), each with the shipment it was filed on. */
  @Need('job.view')
  @Get('invoices/intake')
  async intake(@Req() req: AuthedRequest) {
    await this.accountsOnly(req);
    return this.run(req, async (tx) => (await tx.query(
      `SELECT i.id, i.outcome, i.note, i.created_at, i.invoice_id, d.shipment_id, s.reference AS shipment_reference,
              (SELECT filename FROM document_version WHERE document_id = d.id ORDER BY version_no DESC LIMIT 1) AS filename
         FROM invoice_intake i JOIN document d ON d.id = i.document_id LEFT JOIN shipment s ON s.id = d.shipment_id
        WHERE i.outcome <> 'recorded' ORDER BY i.created_at DESC LIMIT 50`)).rows);
  }

  /** Reads the supplier invoices that arrived by email now, instead of waiting for the worker's next pass. */
  @Need('job.work')
  @Post('invoices/purchase/from-email')
  @HttpCode(200)
  async fromEmail(@Req() req: AuthedRequest) {
    await this.accountsOnly(req);
    return invoicesFromDocuments(this.deps.db, req.tenantId).catch(workflowHttpError);
  }

  @Need('job.work')
  @Post('invoices/purchase')
  @HttpCode(200)
  async record(@Req() req: AuthedRequest, @Body() body: unknown) {
    await this.accountsOnly(req);
    const b = parse(Body_, body, messagesOnly);
    const id = await this.run(req, (tx) => recordPurchaseInvoice(tx, req.actor, { supplierKind: b.supplier_kind, supplierName: b.supplier_name, partnerId: b.partner_id, invoiceNo: b.invoice_no, invoiceDate: b.invoice_date, currency: b.currency, refs: b.refs, sellerVatNo: b.seller_vat_no, sellerCountry: b.seller_country, statedTotal: b.stated_total, statedVat: b.stated_vat, qrPayload: b.qr_payload, bank: b.bank, lines: b.lines.map((l) => ({ description: l.description, category: l.category ?? guessCategory(l.description), amount: l.amount, taxAmount: l.tax_amount, qty: l.qty, unitPrice: l.unit_price, basis: l.basis, vatPercent: l.vat_percent, governmentFee: l.government_fee })) }));
    return { id };
  }

  /** A CSV with one row per invoice line; rows with the same supplier and invoice number are one invoice. Bad rows are reported and skipped. */
  @Need('job.work')
  @Post('invoices/purchase/import')
  @HttpCode(200)
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 4 * 1024 * 1024 } }))
  async import(@Req() req: AuthedRequest, @UploadedFile() file: { buffer: Buffer; originalname: string } | undefined) {
    await this.accountsOnly(req);
    if (!file) throw new BadRequestException('Choose a file.');
    const p = parseInvoiceCsv(parseCsv(new TextDecoder('utf-8').decode(file.buffer)));
    const out: Array<{ invoice_no: string; supplier: string; id: string | null; error: string | null }> = [];
    for (const inv of p.invoices) {
      try { const id = await this.run(req, (tx) => recordPurchaseInvoice(tx, req.actor, inv, 'csv')); out.push({ invoice_no: inv.invoiceNo, supplier: inv.supplierName, id, error: null }); }
      catch (e) { out.push({ invoice_no: inv.invoiceNo, supplier: inv.supplierName, id: null, error: (e as { message?: string }).message ?? 'failed' }); }
    }
    return { invoices: out, problems: p.problems };
  }

  @Need('job.work')
  @Post('invoices/purchase/:id/assign')
  @HttpCode(200)
  async assign(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    await this.accountsOnly(req);
    const b = parse(z.object({ job_id: z.string().uuid() }).strict(), body, messagesOnly);
    await this.run(req, (tx) => assignInvoice(tx, req.actor, id, b.job_id));
    return { ok: true };
  }

  @Need('job.work')
  @Post('invoices/purchase/:id/check')
  @HttpCode(200)
  async check(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    await this.accountsOnly(req);
    return this.run(req, (tx) => checkInvoice(tx, req.actor, id));
  }

  @Need('job.work')
  @Post('invoices/purchase/:id/lines/:no/decide')
  @HttpCode(200)
  async decide(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Param('no', ParseIntPipe) no: number, @Body() body: unknown) {
    await this.accountsOnly(req);
    if (!req.session) throw new ForbiddenException('Only a person decides.');
    const b = parse(z.object({ decision: z.enum(['accept', 'dispute']) }).strict(), body, messagesOnly);
    await this.run(req, (tx) => decideLine(tx, req.actor, id, no, b.decision));
    return { ok: true };
  }

  /** A person decides a finding of the invoice (accepts it, or overrides it with a reason); a critical one only an Owner or Finance. */
  @Need('job.view')
  @Post('invoices/purchase/:id/findings/:fid/decide')
  @HttpCode(200)
  async decideAFinding(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Param('fid', ParseUUIDPipe) fid: string, @Body() body: unknown) {
    await this.accountsOnly(req);
    if (!req.session) throw new ForbiddenException('Only a person decides.');
    const b = parse(z.object({ decision: z.enum(['accepted', 'overridden']), reason: z.string().max(500).default('') }).strict(), body, messagesOnly);
    await this.run(req, (tx) => decideFinding(tx, { label: req.actor, role: req.session!.role }, id, fid, b.decision, b.reason));
    return { ok: true };
  }

  /** Who the request to the supplier goes to: one or more of the supplier's SAVED contacts (never an address from a mail). Sending it is the Send route, with the approval. */
  @Need('job.work')
  @Post('invoices/purchase/:id/request/recipients')
  @HttpCode(200)
  async requestRecipients(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    await this.accountsOnly(req);
    if (!req.session) throw new ForbiddenException('Only a person addresses a request.');
    const b = parse(z.object({ emails: z.array(z.string().max(200)).min(1).max(10) }).strict(), body);
    await this.run(req, (tx) => chooseRequestRecipients(tx, req.actor, id, b.emails));
    return { ok: true };
  }

  /** The people saved at suppliers, and the suppliers with their confirmed bank details (an Owner or Finance confirms those). */
  @Need('job.view')
  @Get('suppliers')
  async suppliers(@Req() req: AuthedRequest) {
    await this.accountsOnly(req);
    return this.run(req, (tx) => listSuppliers(tx));
  }

  @Need('job.work')
  @Post('suppliers/contacts')
  @HttpCode(200)
  async addContact(@Req() req: AuthedRequest, @Body() body: unknown) {
    await this.accountsOnly(req);
    if (!req.session) throw new ForbiddenException('Only a person saves a contact.');
    const b = parse(z.object({ supplier_name: z.string().trim().min(2).max(200), name: z.string().max(120).nullish(), email: z.string().trim().max(200) }).strict(), body);
    await this.run(req, (tx) => addSupplierContact(tx, req.actor, b.supplier_name, { name: b.name, email: b.email }));
    return { ok: true };
  }

  @Need('job.work')
  @Post('suppliers/contacts/:id/remove')
  @HttpCode(200)
  async removeContact(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    await this.accountsOnly(req);
    if (!req.session) throw new ForbiddenException('Only a person removes a contact.');
    await this.run(req, (tx) => removeSupplierContact(tx, req.actor, id));
    return { ok: true };
  }

  /** "Confirm new details": the bank details printed on this invoice become the confirmed record. An Owner or Finance, with a reason; the audit log keeps the old and the new. */
  @Need('job.view')
  @Post('invoices/purchase/:id/bank/confirm')
  @HttpCode(200)
  async confirmBankOfInvoice(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    await this.accountsOnly(req);
    if (!req.session) throw new ForbiddenException('Only a person confirms bank details.');
    const b = parse(z.object({ reason: z.string().max(500) }).strict(), body);
    await this.run(req, (tx) => confirmBankFromInvoice(tx, { label: req.actor, role: req.session!.role }, id, b.reason));
    return { ok: true };
  }

  /** A cost that arrived after the customer was invoiced: a supplementary invoice is drafted (supplier invoices are Accounts-only). */
  @Need('job.work')
  @Post('invoices/purchase/:id/bill-late-cost')
  @HttpCode(200)
  async lateCost(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string) {
    await this.accountsOnly(req);
    if (!req.session) throw new ForbiddenException('Only a person bills a cost.');
    return this.run(req, (tx) => billLateCost(tx, { label: req.actor }, id, this.deps.now()));
  }

  /** The supplier's bank details, stored once: an Owner or Finance confirms them; an invoice never changes them. */
  @Need('job.view')
  @Get('suppliers/bank')
  async bankOf(@Req() req: AuthedRequest, @Query('name') name = '') {
    await this.accountsOnly(req);
    return this.run(req, (tx) => getSupplierBank(tx, name));
  }

  @Need('job.view')
  @Put('suppliers/bank')
  @HttpCode(200)
  async confirmBank(@Req() req: AuthedRequest, @Body() body: unknown) {
    await this.accountsOnly(req);
    if (!req.session) throw new ForbiddenException('Only a person confirms bank details.');
    const b = parse(z.object({ supplier_name: z.string().trim().min(2).max(200), holder: z.string().max(120).nullish(), iban: z.string().max(60).nullish(), account: z.string().max(60).nullish(), bank: z.string().max(120).nullish(), swift: z.string().max(20).nullish(), reason: z.string().max(500).nullish() }).strict(), body, messagesOnly);
    await this.run(req, (tx) => confirmSupplierBank(tx, { label: req.actor, role: req.session!.role }, b.supplier_name, b, b.reason));
    return { ok: true };
  }

  /** Posting is a person's approval of exactly the content they saw (its hash), through the ApprovalGate; the sanctions guard applies. */
  @Need('job.work')
  @Post('invoices/purchase/:id/post')
  @HttpCode(200)
  async post(@Req() req: AuthedRequest, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    await this.accountsOnly(req);
    if (!req.session) throw new ForbiddenException('Only a person can post an invoice.');
    const b = parse(z.object({ content_hash: z.string().length(64) }).strict(), body, messagesOnly);
    try {
      return await withoutViewer(() => withTenant(this.deps.db, req.tenantId, async (tx) => {
        const now = await postingHash(tx, id);
        if (now !== b.content_hash) throw new WorkflowError('conflict', 'The invoice changed after you opened it. Read it again before posting.');
        const grant = await new ApprovalGate(pgApprovalStore(tx), this.deps.now, undefined, sanctions.sanctionsGuard(tx)).approveAndConsume({ kind: 'purchase_invoice_post', subjectType: 'purchase_invoice', subjectId: id, contentHash: b.content_hash, actor: req.actor });
        return postInvoice(tx, { label: req.actor }, id, grant, b.content_hash);
      }));
    } catch (e) {
      if (e instanceof ApprovalError) throw new ConflictException(`Nothing was posted: ${e.message}.`);
      return workflowHttpError(e);
    }
  }
}
